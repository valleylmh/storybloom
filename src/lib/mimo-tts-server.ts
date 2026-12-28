import "server-only";
import { MimoAudioFailure, postMimoAudio } from "./mimo-audio-transport";

const DEFAULT_ENDPOINT = "https://api.xiaomimimo.com/v1/chat/completions";
export const MIMO_TTS_MODEL = "mimo-v2.5-tts";
export const DEFAULT_MIMO_TTS_VOICE_ZH = "茉莉";
export const DEFAULT_MIMO_TTS_VOICE_EN = "茉莉";
const DEFAULT_TIMEOUT_MS = 45_000;

export const MIMO_TTS_VOICES = [
  "茉莉",
  "冰糖",
  "苏打",
  "白桦",
  "Mia",
  "Chloe",
  "Milo",
  "Dean",
  "mimo_default",
] as const;

export type MimoTtsVoice = (typeof MIMO_TTS_VOICES)[number];

interface MimoTtsResponse {
  id?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      audio?: {
        data?: string;
      };
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    code?: string;
  };
}

export interface MimoTtsInput {
  text: string;
  voice: string;
  mode: "zh" | "en" | "zh-en";
  model?: string;
}

export interface MimoTtsResult {
  bytes: Buffer;
  contentType: "audio/mpeg";
  requestId?: string;
  usage: {
    characters: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export class MimoTtsError extends MimoAudioFailure {
  constructor(
    message: string,
    status = 502,
    options?: ErrorOptions & { reason?: MimoAudioFailure["reason"]; upstreamStatus?: number },
  ) {
    super(message, status, options?.reason ?? "config", options?.upstreamStatus);
    this.name = "MimoTtsError";
    if (options?.cause) this.cause = options.cause;
  }
}

function readPositiveInteger(name: string, fallback: number, maximum: number) {
  const parsed = Number.parseInt(process.env[name] || "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, maximum);
}

export function hasMimoTtsConfig() {
  return Boolean(process.env.MIMO_API_KEY?.trim());
}

function getMimoApiKey() {
  const apiKey = process.env.MIMO_API_KEY?.trim();
  if (!apiKey) {
    throw new MimoTtsError("小米 MiMo TTS 未配置 MIMO_API_KEY。", 503);
  }
  return apiKey;
}

function getEndpoint() {
  const configured = process.env.MIMO_TTS_ENDPOINT?.trim();
  const endpoint = configured || DEFAULT_ENDPOINT;
  const url = new URL(endpoint);
  if (url.protocol !== "https:") {
    throw new MimoTtsError("小米 MiMo TTS 接口必须使用 HTTPS。", 500);
  }
  return url.toString();
}

function isMp3(bytes: Buffer) {
  return (
    bytes.length >= 4 &&
    (bytes.toString("ascii", 0, 3) === "ID3" ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  );
}

export function buildMimoTtsStyleInstruction(mode: MimoTtsInput["mode"]) {
  if (mode === "en") {
    return "Read the following children's picture-book text in a warm, gentle, natural bedtime-story voice. Use a slightly slower pace and clear pauses. Read only the supplied text without adding any introduction or explanation.";
  }
  if (mode === "zh-en") {
    return "用温暖、自然、稍慢的儿童绘本旁白语气按原文朗读下面内容，中英文切换自然清晰、停顿恰当。只朗读正文，不要添加任何开场白或解释。";
  }
  return "用温暖、自然、稍慢的儿童绘本旁白语气朗读下面内容，停顿清晰。只朗读正文，不要添加任何开场白或解释。";
}

export async function synthesizeMimoTtsAudio(
  input: MimoTtsInput,
): Promise<MimoTtsResult> {
  const key = getMimoApiKey();
  const timeoutMs = readPositiveInteger(
    "MIMO_TTS_TIMEOUT_MS",
    DEFAULT_TIMEOUT_MS,
    120_000,
  );

  try {
    const response = await postMimoAudio(
      getEndpoint(), key,
      JSON.stringify({
        model: input.model || MIMO_TTS_MODEL,
        messages: [
          { role: "user", content: buildMimoTtsStyleInstruction(input.mode) },
          { role: "assistant", content: input.text },
        ],
        audio: {
          format: "mp3",
          voice: input.voice,
        },
        stream: false,
      }),
      timeoutMs,
    );

    if (!response.ok) {
      const limited = response.status === 429;
      throw new MimoTtsError(
        limited
          ? "小米 MiMo 语音请求较多，请稍后重试。"
          : `小米 MiMo 语音合成失败：HTTP ${response.status}`,
        limited ? 429 : 502,
        { reason: response.status >= 300 && response.status < 400 ? "redirect" : "upstream_http", upstreamStatus: response.status },
      );
    }

    const payload = (await response.json().catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error;
      throw new MimoTtsError("MiMo 返回的数据格式无效，请重试。", 502, { reason: "invalid_json", upstreamStatus: response.status });
    })) as MimoTtsResponse | null;
    const choice = payload?.choices?.[0];
    const encoded = choice?.message?.audio?.data;
    if (choice?.finish_reason !== "stop" || typeof encoded !== "string" || !encoded) {
      throw new MimoTtsError("小米 MiMo 未返回完整的语音音频，请重试。", 502, { reason: "incomplete", upstreamStatus: response.status });
    }

    const bytes = Buffer.from(encoded, "base64");
    if (!isMp3(bytes)) {
      throw new MimoTtsError("小米 MiMo 返回的音频格式无效。", 502, { reason: "invalid_audio", upstreamStatus: response.status });
    }

    return {
      bytes,
      contentType: "audio/mpeg",
      requestId: payload?.id,
      usage: {
        characters: input.text.length,
        inputTokens: payload?.usage?.prompt_tokens,
        outputTokens: payload?.usage?.completion_tokens,
        totalTokens: payload?.usage?.total_tokens,
      },
    };
  } catch (error) {
    if (error instanceof MimoTtsError) throw error;
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      throw new MimoTtsError("小米 MiMo 语音合成超时，请重试。", 504, { reason: "timeout" });
    }
    throw new MimoTtsError("小米 MiMo 语音服务暂时无法连接，请重试。", 502, {
      reason: "network",
    });
  }
}
