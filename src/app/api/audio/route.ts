import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkAudioRateLimit } from "@/lib/audio-rate-limit";
import { allowIpRequest } from "@/lib/request-rate-limit";
import { MimoAudioFailure } from "@/lib/mimo-audio-transport";
import { TokenPlanTtsError } from "@/lib/token-plan-tts-server";
import { hasMimoVoiceConfig } from "@/lib/mimo-family-voice-server";
import {
  attachStoryAssetSessionCookie,
  resolveStoryAssetRequestPrincipal,
  type StoryAssetRequestPrincipal,
} from "@/lib/story-asset-principal";
import { getCachedTrialVoiceSample } from "@/lib/trial-voice-sample-server";
import {
  FamilyCharacterVoiceError,
  getFamilyCharacterVoiceForNarration,
} from "@/lib/family-character-voice-server";
import {
  ALLOWED_TTS_MODELS,
  ALLOWED_TTS_VOICES,
  NARRATION_FORMATS,
  NARRATION_MODES,
  NarrationAudioError,
  prepareNarrationAudio,
  resolveNarrationRequest,
  type NarrationAudioResult,
  type NarrationProgressStage,
} from "@/lib/narration-audio-server";
import {
  AuthenticationError,
  requireAuthenticatedUser,
} from "@/lib/supabase/server-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

const audioSchema = z
  .object({
    storyId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,160}$/)
      .optional(),
    text: z.string().trim().min(1).max(5000).optional(),
    mode: z.enum(NARRATION_MODES).optional(),
    model: z.enum(ALLOWED_TTS_MODELS).optional(),
    voice: z.enum(ALLOWED_TTS_VOICES).optional(),
    format: z.enum(NARRATION_FORMATS).optional(),
    sampleRate: z.literal(24_000).optional(),
    familyCharacterId: z.string().uuid().optional(),
    familyVoiceRevision: z.string().max(64).optional(),
    verifyVoiceOnly: z.literal(true).optional(),
    voiceSampleToken: z.string().regex(/^[A-Za-z0-9_-]{32,96}$/).optional(),
  })
  .superRefine((value, context) => {
    if (value.verifyVoiceOnly) {
      if (value.familyCharacterId ? !value.familyVoiceRevision || value.voiceSampleToken : !value.voiceSampleToken) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "请指定需要确认的声音版本。" });
      }
      return;
    }
    if (!value.storyId && !value.text) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "storyId 或 text 至少需要提供一项。",
        path: ["storyId"],
      });
    }
  });

function encodeSse(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

type AudioDiagnosticContext = {
  started: number;
  voice: "trial" | "family" | "standard";
  stage: "authorize" | "sample" | "resolve" | "synthesize";
  model?: string;
  stream: boolean;
};

function audioFailure(error: unknown, context: AudioDiagnosticContext) {
  const known = error instanceof NarrationAudioError ||
    error instanceof AuthenticationError || error instanceof FamilyCharacterVoiceError;
  const status = known ? error.status : 500;
  const cause = error instanceof NarrationAudioError ? error.cause : undefined;
  const diagnostic = cause instanceof MimoAudioFailure || cause instanceof TokenPlanTtsError
    ? cause : undefined;
  // Only controlled labels and numeric diagnostics. Never log messages, causes,
  // provider payloads, request bodies, voice identifiers or signed URLs.
  console.error("[audio] request failed", {
    stage: context.stage,
    voice: context.voice,
    model: context.model,
    stream: context.stream,
    status,
    provider: diagnostic instanceof TokenPlanTtsError ? "bailian" :
      diagnostic instanceof MimoAudioFailure ? "mimo" : undefined,
    phase: diagnostic instanceof TokenPlanTtsError ? diagnostic.phase : undefined,
    upstreamStatus: diagnostic?.upstreamStatus,
    reason: diagnostic?.reason ?? (known ? "request_failed" : "unexpected"),
    durationMs: Date.now() - context.started,
  });
  const message = known && (cause instanceof MimoAudioFailure || status < 500)
    ? error.message
    : "音频生成暂时不可用，请稍后重试。";
  return { status, message };
}

function createAudioStream(
  request: Awaited<ReturnType<typeof resolveNarrationRequest>>,
  context: AudioDiagnosticContext,
) {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(encodeSse(event, data)));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };

      send("progress", {
        stage: "connected",
        model: request.model,
        voice: request.publicVoice,
      });

      void prepareNarrationAudio(request, {
        onProgress(progress: {
          stage: NarrationProgressStage;
          model: string;
          voice: string;
        }) {
          send("progress", progress);
        },
      })
        .then((result: NarrationAudioResult) => {
          send("final", result);
          close();
        })
        .catch((error: unknown) => {
          const { message } = audioFailure(error, context);
          send("error", { error: message });
          close();
        });
    },
  });
}

export async function POST(req: NextRequest) {
  const clientIdentifier =
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  const rateLimit = await checkAudioRateLimit(clientIdentifier);
  if (!rateLimit.success) {
    return NextResponse.json(
      { error: "音频请求过于频繁，请稍后重试。" },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = audioSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "音频参数不完整，请检查后重试。", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const context: AudioDiagnosticContext = {
    started: Date.now(),
    voice: parsed.data.familyCharacterId ? "family" : parsed.data.voiceSampleToken ? "trial" : "standard",
    stage: "authorize",
    stream: req.nextUrl.searchParams.get("stream") === "1",
  };
  try {
    const familyVoice = parsed.data.familyCharacterId
      ? await getFamilyCharacterVoiceForNarration(
          (await requireAuthenticatedUser(req)).id,
          parsed.data.familyCharacterId,
        )
      : undefined;
    if (parsed.data.familyCharacterId && (!familyVoice ||
        (parsed.data.familyVoiceRevision && parsed.data.familyVoiceRevision !== familyVoice.revision))) {
      throw new FamilyCharacterVoiceError("家庭录音已变更或撤回，请重新打开视频面板。", 409);
    }
    let trialVoice:
      | { contentType: "audio/wav" | "audio/mpeg"; base64: string; sha256: string }
      | undefined;
    let trialActor: StoryAssetRequestPrincipal | undefined;
    if (!parsed.data.familyCharacterId && parsed.data.voiceSampleToken) {
      if (!hasMimoVoiceConfig()) {
        throw new NarrationAudioError("小米 MiMo 声音克隆试用暂未配置。", 503);
      }
      const configuredLimit = Number(process.env.MIMO_TRIAL_VOICE_RATE_LIMIT_PER_HOUR);
      const limit =
        Number.isSafeInteger(configuredLimit) && configuredLimit > 0
          ? configuredLimit
          : 24;
      const allowed = parsed.data.verifyVoiceOnly || await allowIpRequest(req, {
        prefix: "mimo-trial-voice",
        limit,
        window: "1 h",
        windowMs: 60 * 60 * 1000,
      });
      if (!allowed) {
        throw new NarrationAudioError(
          `本小时免费声音克隆试用次数已用完（${limit} 次/小时），可先切回标准旁白继续。`,
          429,
        );
      }
      trialActor = await resolveStoryAssetRequestPrincipal(req);
      context.stage = "sample";
      const cached = await getCachedTrialVoiceSample(
        parsed.data.voiceSampleToken,
        trialActor,
      );
      if (!cached) {
        throw new NarrationAudioError(
          "临时声音样本已过期，请重新录制或上传声音后再试。",
          410,
        );
      }
      trialVoice = {
        contentType: cached.contentType,
        base64: cached.base64,
        sha256: cached.sha256,
      };
    }

    if (parsed.data.verifyVoiceOnly) {
      return NextResponse.json({ valid: true }, { headers: { "Cache-Control": "private, no-store" } });
    }

    const {
      familyCharacterId: _familyCharacterId,
      familyVoiceRevision: _revision,
      voiceSampleToken: _voiceSampleToken,
      ...narrationInput
    } = parsed.data;
    // storyId always wins when its server-side story exists. text remains an
    // optional fallback for legacy, sample, and custom-book callers.
    context.stage = "resolve";
    const narrationRequest = await resolveNarrationRequest(narrationInput, {
      familyVoice: familyVoice || undefined,
      trialVoice,
    });

    context.model = narrationRequest.model;
    context.stage = "synthesize";
    if (context.stream) {
      return new Response(createAudioStream(narrationRequest, context), {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const result = await prepareNarrationAudio(narrationRequest);
    const response = NextResponse.json(result);
    return trialActor ? attachStoryAssetSessionCookie(response, trialActor) : response;
  } catch (error) {
    const { status, message } = audioFailure(error, context);
    return NextResponse.json({ error: message }, { status });
  }
}
