import "server-only";

import { createHash } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/email/supabase-admin";
import {
  FAMILY_VOICE_SAMPLE_BUCKET,
  FAMILY_VOICE_TARGET_MODEL,
  normalizeFamilyVoiceContentType,
} from "@/lib/family-voice";

export class MimoFamilyVoiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "MimoFamilyVoiceError";
  }
}

export async function readMimoVoiceSample(blob: Blob) {
  const contentType = normalizeFamilyVoiceContentType(blob.type);
  if (contentType !== "audio/wav" && contentType !== "audio/mpeg") {
    throw new MimoFamilyVoiceError("MiMo 需要 WAV 或 MP3 录音，请重新录制。", 415);
  }
  const prefix = "data:" + contentType + ";base64,";
  if (!blob.size || prefix.length + 4 * Math.ceil(blob.size / 3) > 10_000_000) {
    throw new MimoFamilyVoiceError("录音编码后需在 10 MB 以内，请缩短录音后重试。", 413);
  }
  const bytes = Buffer.from(await blob.arrayBuffer());
  return { bytes, prefix, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function hasMimoVoiceConfig() {
  return Boolean(process.env.MIMO_API_KEY?.trim());
}

export async function synthesizeMimoVoiceFromInlineSample(
  text: string,
  reference: { contentType: "audio/wav" | "audio/mpeg"; base64: string },
) {
  const key = process.env.MIMO_API_KEY?.trim();
  if (!key) throw new MimoFamilyVoiceError("家庭 MiMo 旁白尚未配置。", 503);
  const voiceDataUrl = `data:${reference.contentType};base64,${reference.base64}`;

  try {
    const response = await fetch("https://api.xiaomimimo.com/v1/chat/completions", {
      method: "POST",
      headers: { "api-key": key, "Content-Type": "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: FAMILY_VOICE_TARGET_MODEL,
        messages: [
          { role: "user", content: "用温和清晰的语气读绘本，按原文顺序朗读每一句。切换语言时稍作停顿，英文自然、清晰。" },
          { role: "assistant", content: text },
        ],
        audio: { format: "mp3", voice: voiceDataUrl },
        stream: false,
      }),
    });
    if (!response.ok) {
      const limited = response.status === 429;
      throw new MimoFamilyVoiceError(
        limited ? "MiMo 旁白请求较多，请稍后重试。" : "MiMo 未能生成本页旁白，请重试。",
        limited ? 429 : 502,
      );
    }
    const payload = await response.json();
    const choice = payload?.choices?.[0];
    const encoded = choice?.message?.audio?.data;
    if (choice?.finish_reason !== "stop" || typeof encoded !== "string") {
      throw new MimoFamilyVoiceError("MiMo 未返回完整的本页旁白，请重试。", 502);
    }
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length < 4 || (bytes.toString("ascii", 0, 3) !== "ID3" &&
        !(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) {
      throw new MimoFamilyVoiceError("MiMo 返回的旁白音频格式无效。", 502);
    }
    return { bytes, contentType: "audio/mpeg" as const };
  } catch (error) {
    if (error instanceof MimoFamilyVoiceError) throw error;
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      throw new MimoFamilyVoiceError("MiMo 本页旁白生成超时，请重试。", 504);
    }
    throw new MimoFamilyVoiceError("MiMo 旁白服务暂时无法连接，请重试。", 502);
  }
}

export async function synthesizeMimoFamilyVoice(
  text: string,
  sample: { path: string; sha256: string },
) {
  if (!hasMimoVoiceConfig()) throw new MimoFamilyVoiceError("家庭 MiMo 旁白尚未配置。", 503);

  const { data, error } = await getSupabaseAdmin().storage
    .from(FAMILY_VOICE_SAMPLE_BUCKET)
    .download(sample.path);
  if (error || !data) throw new MimoFamilyVoiceError("无法读取已授权的家庭录音，请重试。", 502);
  const reference = await readMimoVoiceSample(data);
  if (reference.sha256 !== sample.sha256) {
    throw new MimoFamilyVoiceError("家庭录音已变化，请重新录制并授权。", 409);
  }
  const contentType = reference.prefix === "data:audio/mpeg;base64," ? "audio/mpeg" : "audio/wav";
  return synthesizeMimoVoiceFromInlineSample(text, {
    contentType,
    base64: reference.bytes.toString("base64"),
  });
}
