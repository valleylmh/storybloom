"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useId, useRef, useState } from "react";
import { Microphone, SpinnerGap, X } from "@phosphor-icons/react";
import {
  FAMILY_VOICE_CAPTURE_SAMPLE_RATE_HZ,
  FAMILY_VOICE_MAX_SAMPLE_SECONDS,
  FAMILY_VOICE_MIN_SAMPLE_RATE_HZ,
  FAMILY_VOICE_MIN_SAMPLE_SECONDS,
  encodeFamilyVoicePcm16Wav,
  isValidFamilyVoiceSampleSize,
} from "@/lib/family-voice";

export type FamilyVoiceRecording = {
  blob: Blob;
  durationSeconds: number;
  contentType: "audio/wav";
};

type AudioContextConstructor = new (
  contextOptions?: AudioContextOptions,
) => AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: AudioContextConstructor })
      .webkitAudioContext ||
    null
  );
}

function createCaptureAudioContext(
  AudioContextClass: AudioContextConstructor,
) {
  try {
    return new AudioContextClass({
      latencyHint: "interactive",
      sampleRate: FAMILY_VOICE_CAPTURE_SAMPLE_RATE_HZ,
    });
  } catch {
    return new AudioContextClass({ latencyHint: "interactive" });
  }
}

function formatSeconds(value: number) {
  return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export default function FamilyVoiceDialog({
  characterName,
  busy,
  hasExistingVoice,
  canReuseSample,
  onClose,
  onCreate,
}: {
  characterName: string;
  busy: boolean;
  hasExistingVoice: boolean;
  canReuseSample: boolean;
  onClose: () => void;
  onCreate: (recording: FamilyVoiceRecording | null) => Promise<void>;
}) {
  const { t } = useLocale();
  const [status, setStatus] = useState<
    "idle" | "requesting" | "recording" | "recorded"
  >("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recording, setRecording] = useState<FamilyVoiceRecording | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [error, setError] = useState("");
  const titleId = useId();
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const muteNodeRef = useRef<GainNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const capturedSamplesRef = useRef(0);
  const sampleRateRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const autoStopTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
  }

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  function releaseCaptureResources() {
    const processor = processorNodeRef.current;
    processorNodeRef.current = null;
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        // The graph may already be disconnected during browser teardown.
      }
    }

    const source = sourceNodeRef.current;
    sourceNodeRef.current = null;
    if (source) {
      try {
        source.disconnect();
      } catch {
        // The graph may already be disconnected during browser teardown.
      }
    }

    const mute = muteNodeRef.current;
    muteNodeRef.current = null;
    if (mute) {
      try {
        mute.disconnect();
      } catch {
        // The graph may already be disconnected during browser teardown.
      }
    }

    const audioContext = audioContextRef.current;
    audioContextRef.current = null;
    if (audioContext && audioContext.state !== "closed") {
      void audioContext.close().catch(() => undefined);
    }
    stopTracks();
  }

  function finishRecording(discard: boolean) {
    if (stoppingRef.current) return;
    if (!audioContextRef.current && !streamRef.current) return;
    stoppingRef.current = true;
    clearTimer();
    const chunks = pcmChunksRef.current;
    const capturedSamples = capturedSamplesRef.current;
    const sampleRate = sampleRateRef.current;
    pcmChunksRef.current = [];
    capturedSamplesRef.current = 0;
    sampleRateRef.current = 0;
    releaseCaptureResources();

    if (discard || !mountedRef.current) {
      return;
    }

    const durationSeconds =
      sampleRate > 0 ? capturedSamples / sampleRate : 0;
    if (durationSeconds < FAMILY_VOICE_MIN_SAMPLE_SECONDS) {
      setStatus("idle");
      setElapsedSeconds(0);
      setError(t(`请至少录制 ${FAMILY_VOICE_MIN_SAMPLE_SECONDS} 秒。`, `Record at least ${FAMILY_VOICE_MIN_SAMPLE_SECONDS} seconds.`));
      return;
    }
    if (durationSeconds > FAMILY_VOICE_MAX_SAMPLE_SECONDS) {
      setStatus("idle");
      setElapsedSeconds(0);
      setError(t(`录音超过 ${FAMILY_VOICE_MAX_SAMPLE_SECONDS} 秒，请重新录制。`, `This recording exceeds ${FAMILY_VOICE_MAX_SAMPLE_SECONDS} seconds. Record again.`));
      return;
    }

    try {
      const blob = encodeFamilyVoicePcm16Wav(chunks, sampleRate);
      if (!isValidFamilyVoiceSampleSize(blob.size)) {
        setStatus("idle");
        setElapsedSeconds(0);
        setError(t("录音文件超过 10MB，请缩短录音后重试。", "The file exceeds 10 MB. Try a shorter recording."));
        return;
      }
      setElapsedSeconds(durationSeconds);
      setRecording({ blob, durationSeconds, contentType: "audio/wav" });
      setStatus("recorded");
    } catch {
      setStatus("idle");
      setElapsedSeconds(0);
      setError(t("录音编码失败，请重新录制。", "Encoding failed. Please record again."));
    }
  }

  function stopRecording() {
    finishRecording(false);
  }

  function discardRecording() {
    finishRecording(true);
    setRecording(null);
    setStatus("idle");
    setElapsedSeconds(0);
    setConsentConfirmed(false);
  }

  useEffect(() => {
    if (!recording) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(recording.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recording]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startingRef.current = false;
      clearTimer();
      finishRecording(true);
    };
  }, []);

  async function startRecording() {
    if (startingRef.current) return;
    startingRef.current = true;
    setError("");
    setConsentConfirmed(false);
    setRecording(null);
    setElapsedSeconds(0);
    stoppingRef.current = false;
    setStatus("requesting");

    const AudioContextClass = getAudioContextConstructor();
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      !AudioContextClass
    ) {
      startingRef.current = false;
      setStatus("idle");
      setError(t("当前浏览器不支持麦克风录音，请使用最新版 Chrome、Edge 或 Safari。", "Microphone recording requires a recent version of Chrome, Edge or Safari."));
      return;
    }

    try {
      const audioContext = createCaptureAudioContext(AudioContextClass);
      audioContextRef.current = audioContext;
      if (audioContext.sampleRate < FAMILY_VOICE_MIN_SAMPLE_RATE_HZ) {
        throw new Error("family-voice-capture-sample-rate-too-low");
      }
      await audioContext.resume();

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: { ideal: FAMILY_VOICE_CAPTURE_SAMPLE_RATE_HZ },
        },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4_096, 1, 1);
      const mute = audioContext.createGain();
      sourceNodeRef.current = source;
      processorNodeRef.current = processor;
      muteNodeRef.current = mute;
      mute.gain.value = 0;
      pcmChunksRef.current = [];
      capturedSamplesRef.current = 0;
      sampleRateRef.current = audioContext.sampleRate;
      const maxSamples = Math.floor(
        audioContext.sampleRate * FAMILY_VOICE_MAX_SAMPLE_SECONDS,
      );

      processor.onaudioprocess = (event) => {
        const remainingSamples =
          maxSamples - capturedSamplesRef.current;
        if (remainingSamples <= 0) return;
        const input = event.inputBuffer.getChannelData(0);
        const chunkLength = Math.min(input.length, remainingSamples);
        const chunk = new Float32Array(chunkLength);
        chunk.set(input.subarray(0, chunkLength));
        pcmChunksRef.current.push(chunk);
        capturedSamplesRef.current += chunkLength;
      };

      source.connect(processor);
      processor.connect(mute);
      mute.connect(audioContext.destination);
      startingRef.current = false;
      setStatus("recording");
      autoStopTimerRef.current = window.setTimeout(
        stopRecording,
        (FAMILY_VOICE_MAX_SAMPLE_SECONDS + 2) * 1_000,
      );
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.min(
          FAMILY_VOICE_MAX_SAMPLE_SECONDS,
          sampleRateRef.current > 0
            ? capturedSamplesRef.current / sampleRateRef.current
            : 0,
        );
        setElapsedSeconds(elapsed);
        if (elapsed >= FAMILY_VOICE_MAX_SAMPLE_SECONDS) stopRecording();
      }, 200);
    } catch (cause) {
      startingRef.current = false;
      clearTimer();
      releaseCaptureResources();
      pcmChunksRef.current = [];
      capturedSamplesRef.current = 0;
      sampleRateRef.current = 0;
      if (!mountedRef.current) return;
      setStatus("idle");
      const permissionDenied =
        cause instanceof DOMException &&
        (cause.name === "NotAllowedError" || cause.name === "SecurityError");
      setError(
        permissionDenied
          ? t("麦克风权限未开启，请允许访问后重新录制。", "Allow microphone access and record again.")
          : cause instanceof Error &&
              cause.message === "family-voice-capture-sample-rate-too-low"
            ? t("当前设备录音采样率低于 16kHz，请更换设备后重试。", "This device records below 16 kHz. Try another device.")
          : t("无法启动麦克风，请检查设备后重试。", "Check your microphone and try again."),
      );
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!recording && !canReuseSample) {
      setError(t("请先完成一段 10–60 秒的录音。", "Record a 10–60 second sample first."));
      return;
    }
    if (!consentConfirmed) {
      setError(t("请先确认本人或监护人已明确同意声音复刻。", "Confirm voice cloning permission from the speaker or guardian."));
      return;
    }
    try {
      await onCreate(recording);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("声音创建失败，请稍后重试。", "Could not create voice. Try again."));
    }
  }

  const canSubmit = (recording || canReuseSample) && consentConfirmed && !busy && (status === "idle" || status === "recorded");
  const canStop = elapsedSeconds >= FAMILY_VOICE_MIN_SAMPLE_SECONDS;

  return (
    <div
      className="family-modal family-voice-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && status !== "recording") {
          onClose();
        }
      }}
    >
      <form
        className="family-dialog family-voice-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={submit}
      >
        <button
          type="button"
          className="family-close"
          disabled={busy}
          onClick={() => {
            discardRecording();
            onClose();
          }}
        >
          <X />
        </button>
        <p className="family-kicker">PRIVATE FAMILY VOICE</p>
        <h2 id={titleId}>{canReuseSample ? t(`为「${characterName}」授权 MiMo 旁白`, `Authorize MiMo narration for ${characterName}`) : hasExistingVoice ? t(`重新录制「${characterName}」的声音`, `Record again for ${characterName}`) : t(`为「${characterName}」创建声音`, `Create a voice for ${characterName}`)}</h2>
        <p className="family-voice-intro">
          {canReuseSample ? t("可以继续使用已保存的录音，也可以录制一段新的声音。", "Use the saved sample or make a new recording.") : t("请在安静环境中自然说话 10–60 秒。", "Speak naturally for 10–60 seconds in a quiet room.")}{t("录音保存在家庭私有空间。生成绘本视频时，StoryBloom 会逐页把这段录音和旁白文字发给小米 MiMo。", " Your recording stays in private storage. For story videos, StoryBloom sends this recording and each page’s text to Xiaomi MiMo.")}
        </p>

        <div className={`family-voice-recorder ${status}`}>
          <span className="family-voice-mic"><Microphone size={30} /></span>
          <strong aria-live="polite">
            {status === "recording"
              ? t("正在录音", "Recording")
              : status === "requesting"
                ? t("正在请求麦克风权限", "Requesting microphone access")
              : status === "recorded"
                ? t("录音已完成", "Recording complete")
                : t("准备录音", "Ready to record")}
          </strong>
          <span className="family-voice-timer">
            {formatSeconds(elapsedSeconds)} / 1:00
          </span>
          {status === "idle" ? (
            <button type="button" className="family-primary" onClick={() => void startRecording()}>
              {t("开始录音", "Start recording")}
            </button>
          ) : status === "requesting" ? (
            <button type="button" className="family-voice-stop" disabled>
              <SpinnerGap className="spin" />{t("正在打开麦克风", "Opening microphone")}
            </button>
          ) : status === "recording" ? (
            <button
              type="button"
              className="family-voice-stop"
              disabled={!canStop}
              onClick={stopRecording}
            >
              {canStop
                ? t("停止录音", "Stop recording")
                : t(`再录 ${Math.ceil(FAMILY_VOICE_MIN_SAMPLE_SECONDS - elapsedSeconds)} 秒`, `Keep going for ${Math.ceil(FAMILY_VOICE_MIN_SAMPLE_SECONDS - elapsedSeconds)} more seconds`)}
            </button>
          ) : (
            <button type="button" className="family-voice-rerecord" onClick={discardRecording}>
              {t("重新录制", "Record again")}
            </button>
          )}
        </div>

        <div className="family-voice-script">
          <strong>{t("建议朗读", "Suggested reading")}</strong>
          <p>{t("你好，很高兴和你一起读故事。今天的阳光很温暖，我们慢慢出发，去发现一个充满惊喜的新世界。", "Hello, I am glad we can share a story today. The sun feels warm. Let’s take our time and explore a new world full of surprises.")}</p>
        </div>

        {previewUrl ? (
          <audio className="family-voice-preview" src={previewUrl} controls preload="metadata" />
        ) : null}

        <label className="family-consent-check family-voice-consent">
          <input
            type="checkbox"
            checked={consentConfirmed}
            disabled={(!recording && !canReuseSample) || busy}
            onChange={(event) => setConsentConfirmed(event.target.checked)}
          />
          <span>
            {t("我确认这是本人声音，或已获得本人或其监护人的明确授权。我同意将这段录音与每页文字发送至小米 MiMo，用于生成家庭绘本视频旁白。", "This is my voice or I have explicit permission from the speaker or guardian. I agree to send this recording and each page’s text to Xiaomi MiMo for family story video narration.")}
          </span>
        </label>

        {error ? <p className="family-dialog-error" role="alert">{error}</p> : null}
        <button
          className="family-primary submit"
          disabled={!canSubmit}
        >
          {busy ? (
            <><SpinnerGap className="spin" />{t("正在创建声音", "Creating voice")}</>
          ) : canReuseSample && !recording ? (
            t("授权并使用现有录音", "Authorize and use saved recording")
          ) : hasExistingVoice ? (
            t("保存新的真人声音", "Save new voice")
          ) : (
            t("创建真人声音", "Create voice")
          )}
        </button>
        <p className="family-consent">{t("不会创建公开声音页，也不会把录音加入公开分享内容。", "Your recording will stay out of shared books. No public voice page will be created.")}</p>
      </form>
    </div>
  );
}
