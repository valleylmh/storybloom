import { NextRequest, NextResponse } from "next/server";
import { hasMimoVoiceConfig } from "@/lib/mimo-family-voice-server";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  attachStoryAssetSessionCookie,
  resolveStoryAssetRequestPrincipal,
} from "@/lib/story-asset-principal";
import {
  TRIAL_VOICE_MAX_BYTES,
  TrialVoiceSampleError,
  cacheTrialVoiceSample,
  deleteCachedTrialVoiceSample,
  getCachedTrialVoiceSample,
  validateTrialVoiceUpload,
} from "@/lib/trial-voice-sample-server";

export const runtime = "nodejs";
export const maxDuration = 30;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(req: NextRequest) {
  const enabled = hasMimoVoiceConfig();
  const token = req.nextUrl.searchParams.get("token")?.trim();
  if (!enabled || !token) {
    return json({ enabled, valid: false });
  }
  try {
    const actor = await resolveStoryAssetRequestPrincipal(req);
    const sample = await getCachedTrialVoiceSample(token, actor);
    return attachStoryAssetSessionCookie(
      json({
        enabled,
        valid: Boolean(sample),
        ...(sample ? { expiresAt: sample.expiresAt } : {}),
      }),
      actor,
    );
  } catch {
    return json({ enabled, error: "暂时无法确认录音状态。" }, 503);
  }
}

export async function POST(req: NextRequest) {
  if (!hasMimoVoiceConfig()) {
    return json({ error: "小米 MiMo 声音克隆试用暂未配置。" }, 503);
  }

  if (
    !(await allowIpRequest(req, {
      prefix: "mimo-trial-voice-upload",
      limit: 20,
      window: "1 h",
      windowMs: 60 * 60 * 1000,
    }))
  ) {
    return json({ error: "上传声音样本过于频繁，请稍后再试。" }, 429);
  }

  try {
    const actor = await resolveStoryAssetRequestPrincipal(req);
    const formData = await req.formData();
    const audio = formData.get("audio");
    if (!(audio instanceof File)) {
      return json({ error: "请先录制或选择一个 WAV/MP3 音频文件。" }, 400);
    }
    if (audio.size > TRIAL_VOICE_MAX_BYTES) {
      return json(
        { error: "临时试听音频需压缩到 750 KB 以内（建议 10~20 秒），请缩短后重试。" },
        413,
      );
    }
    const bytes = Buffer.from(await audio.arrayBuffer());
    const { contentType } = validateTrialVoiceUpload(bytes, audio.type || "");
    const saved = await cacheTrialVoiceSample({ bytes, contentType, actor });
    return attachStoryAssetSessionCookie(
      json({ token: saved.token, expiresAt: saved.expiresAt }),
      actor,
    );
  } catch (error) {
    if (error instanceof TrialVoiceSampleError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: "暂时无法保存试听录音，请稍后重试。" }, 503);
  }
}

export async function DELETE(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")?.trim();
  if (!token) return json({ deleted: false });
  try {
    const actor = await resolveStoryAssetRequestPrincipal(req);
    const deleted = await deleteCachedTrialVoiceSample(token, actor);
    return attachStoryAssetSessionCookie(json({ deleted }), actor);
  } catch {
    return json({ deleted: false, error: "临时录音未删除，请重试。" }, 503);
  }
}
