"use client";

import { useCallback, useEffect, useState } from "react";
import {
  FAMILY_VOICE_MIN_SAMPLE_RATE_HZ,
  encodeFamilyVoicePcm16Wav,
  normalizeFamilyVoiceContentType,
} from "@/lib/family-voice";

export const TRIAL_VOICE_STORAGE_KEY = "storybloom.mimoTrialVoice.v1";
export const TRIAL_VOICE_CHANGED_EVENT = "storybloom-trial-voice-changed";
export const TRIAL_VOICE_MIN_SECONDS = 10;
export const TRIAL_VOICE_MAX_SECONDS = 20;
export const TRIAL_VOICE_MAX_UPLOAD_BYTES = 720_000;
export const TRIAL_VOICE_TARGET_SAMPLE_RATE = FAMILY_VOICE_MIN_SAMPLE_RATE_HZ; // 16 kHz mono -> ~640 KB for 20s WAV

export type StoredTrialVoice = {
  token: string;
  expiresAt: number;
  label: string;
};

let cachedEnabled: boolean | null = null;

export function readStoredTrialVoice(): StoredTrialVoice | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TRIAL_VOICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTrialVoice>;
    if (
      typeof parsed.token !== "string" ||
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= Date.now()
    ) {
      window.localStorage.removeItem(TRIAL_VOICE_STORAGE_KEY);
      return null;
    }
    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt,
      label: typeof parsed.label === "string" && parsed.label.trim() ? parsed.label.trim() : "我的克隆声音",
    };
  } catch {
    return null;
  }
}

export function writeStoredTrialVoice(sample: StoredTrialVoice | null) {
  if (typeof window === "undefined") return;
  try {
    if (!sample) {
      window.localStorage.removeItem(TRIAL_VOICE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TRIAL_VOICE_STORAGE_KEY, JSON.stringify(sample));
    }
  } catch {
    // Ignore storage quota issues.
  }
  window.dispatchEvent(new CustomEvent(TRIAL_VOICE_CHANGED_EVENT));
}

export function formatTrialVoiceRemainingMinutes(expiresAt: number) {
  const remainingMs = Math.max(0, expiresAt - Date.now());
  return Math.max(1, Math.ceil(remainingMs / 60_000));
}

export function downsampleMonoPcm(
  chunks: readonly Float32Array[],
  inputSampleRate: number,
  targetSampleRate = TRIAL_VOICE_TARGET_SAMPLE_RATE,
): Float32Array {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  if (inputSampleRate <= targetSampleRate) {
    return merged;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(totalLength / ratio));
  const result = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(totalLength, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
    }
    result[i] = end > start ? sum / (end - start) : merged[start] ?? 0;
  }
  return result;
}

export function encodeTrialVoiceWav(
  chunks: readonly Float32Array[],
  inputSampleRate: number,
  maxSeconds = TRIAL_VOICE_MAX_SECONDS,
) {
  const resampled = downsampleMonoPcm(chunks, inputSampleRate, TRIAL_VOICE_TARGET_SAMPLE_RATE);
  const maxSamples = TRIAL_VOICE_TARGET_SAMPLE_RATE * maxSeconds;
  const trimmed = resampled.length > maxSamples ? resampled.subarray(0, maxSamples) : resampled;
  const wav = encodeFamilyVoicePcm16Wav([trimmed], TRIAL_VOICE_TARGET_SAMPLE_RATE);
  return {
    blob: wav,
    durationSeconds: trimmed.length / TRIAL_VOICE_TARGET_SAMPLE_RATE,
  };
}

async function probeAudioDurationSeconds(blob: Blob): Promise<number | undefined> {
  if (typeof window === "undefined" || typeof Audio === "undefined") return undefined;
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<number | undefined>((resolve) => {
      const audio = new Audio();
      let settled = false;
      const done = (value?: number) => {
        if (settled) return;
        settled = true;
        audio.onloadedmetadata = null;
        audio.onerror = null;
        audio.removeAttribute("src");
        resolve(value);
      };
      const timeout = window.setTimeout(() => done(undefined), 3_000);
      audio.preload = "metadata";
      audio.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        done(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined);
      };
      audio.onerror = () => {
        window.clearTimeout(timeout);
        done(undefined);
      };
      audio.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareUploadedTrialVoiceFile(file: File): Promise<{
  blob: Blob;
  filename: string;
  durationSeconds?: number;
}> {
  const contentType = normalizeFamilyVoiceContentType(file.type);
  const lowerName = file.name.toLowerCase();
  const isMp3 = contentType === "audio/mpeg" || lowerName.endsWith(".mp3");
  const isWav = contentType === "audio/wav" || lowerName.endsWith(".wav");
  if (!isMp3 && !isWav) {
    throw new Error("请上传 WAV 或 MP3 格式的录音文件。");
  }

  // Compact MP3 can be uploaded directly without re-encoding.
  if (isMp3 && file.size > 0 && file.size <= TRIAL_VOICE_MAX_UPLOAD_BYTES) {
    const durationSeconds = await probeAudioDurationSeconds(file);
    if (typeof durationSeconds === "number" && durationSeconds < 5) {
      throw new Error("录音时长太短（需至少 5 秒，建议 10~20 秒），请换一段清晰人声。");
    }
    return { blob: file, filename: "trial-voice.mp3", durationSeconds };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    if (file.size <= TRIAL_VOICE_MAX_UPLOAD_BYTES) {
      return { blob: file, filename: isMp3 ? "trial-voice.mp3" : "trial-voice.wav" };
    }
    throw new Error("当前浏览器无法压缩大音频文件，请直接用麦克风录制或上传小于 700 KB 的 MP3。");
  }

  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    if (decoded.duration < 5) {
      throw new Error("录音时长太短（需至少 5 秒，建议 10~20 秒），请换一段清晰人声。");
    }
    const duration = Math.min(decoded.duration, TRIAL_VOICE_MAX_SECONDS);
    const sampleCount = Math.floor(duration * decoded.sampleRate);
    const mono = new Float32Array(sampleCount);
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const channel = decoded.getChannelData(ch);
      for (let i = 0; i < sampleCount; i++) {
        mono[i] += (channel[i] ?? 0) / decoded.numberOfChannels;
      }
    }
    const { blob, durationSeconds } = encodeTrialVoiceWav([mono], decoded.sampleRate);
    if (blob.size > TRIAL_VOICE_MAX_UPLOAD_BYTES) {
      throw new Error("音频压缩后仍超出大小限制，请缩短到 20 秒以内后重试。");
    }
    return { blob, filename: "trial-voice.wav", durationSeconds };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export async function checkTrialVoiceStatus(token?: string) {
  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  const response = await fetch(`/api/audio/voice-sample${query}`, {
    method: "GET",
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as {
    enabled?: boolean;
    valid?: boolean;
    expiresAt?: number;
  } | null;
  if (!response.ok || !data) {
    throw new Error("暂时无法确认录音状态。");
  }
  cachedEnabled = Boolean(data.enabled);
  return {
    enabled: Boolean(data.enabled),
    valid: Boolean(data.valid),
    expiresAt: data.expiresAt,
  };
}

export async function uploadTrialVoiceSample(
  blob: Blob,
  filename: string,
  label = "我的克隆声音",
): Promise<StoredTrialVoice> {
  const body = new FormData();
  body.set("audio", blob, filename);
  const response = await fetch("/api/audio/voice-sample", {
    method: "POST",
    body,
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as {
    token?: string;
    expiresAt?: number;
    error?: string;
  } | null;
  if (!response.ok || !data?.token || !data.expiresAt) {
    throw new Error(data?.error || "暂时无法上传试听录音，请稍后重试。");
  }
  const saved: StoredTrialVoice = {
    token: data.token,
    expiresAt: data.expiresAt,
    label,
  };
  writeStoredTrialVoice(saved);
  return saved;
}

export async function clearTrialVoiceSample(token?: string) {
  const target = token || readStoredTrialVoice()?.token;
  if (!target) return;
  const response = await fetch(`/api/audio/voice-sample?token=${encodeURIComponent(target)}`, {
    method: "DELETE",
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.deleted !== true) throw new Error("临时录音未删除，请重试。");
  if (readStoredTrialVoice()?.token === target) writeStoredTrialVoice(null);
}

export function useTrialVoice(active = true) {
  const [enabled, setEnabled] = useState<boolean>(cachedEnabled ?? false);
  const [sample, setSample] = useState<StoredTrialVoice | null>(() => readStoredTrialVoice());

  const refresh = useCallback(async () => {
    const local = readStoredTrialVoice();
    setSample(local);
    try {
      const status = await checkTrialVoiceStatus(local?.token);
      setEnabled(status.enabled);
      if (local?.token !== readStoredTrialVoice()?.token) return;
      if (local && !status.valid) {
        writeStoredTrialVoice(null);
        setSample(null);
      } else if (local && status.expiresAt && status.expiresAt !== local.expiresAt) {
        const updated = { ...local, expiresAt: status.expiresAt };
        writeStoredTrialVoice(updated);
        setSample(updated);
      }
    } catch {
      // Keep last known capability state on transient network failure.
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  useEffect(() => {
    const sync = () => setSample(readStoredTrialVoice());
    window.addEventListener(TRIAL_VOICE_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(TRIAL_VOICE_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    if (!sample) return;
    const timer = window.setTimeout(() => setSample(readStoredTrialVoice()),
      Math.max(0, sample.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [sample]);

  const clear = useCallback(async () => {
    await clearTrialVoiceSample(sample?.token);
    setSample(readStoredTrialVoice());
  }, [sample?.token]);

  const markExpired = useCallback(() => {
    writeStoredTrialVoice(null);
    setSample(null);
  }, []);

  return {
    enabled,
    sample,
    remainingMinutes: sample ? formatTrialVoiceRemainingMinutes(sample.expiresAt) : 0,
    refresh,
    clear,
    markExpired,
  };
}
