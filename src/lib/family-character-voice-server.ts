import "server-only";

import { getSupabaseAdmin } from "@/lib/email/supabase-admin";
import { FAMILY_VOICE_CONSENT_VERSION, FAMILY_VOICE_TARGET_MODEL, isFamilyVoiceCloningEnabled, parseOwnedFamilyVoiceSamplePath } from "@/lib/family-voice";
import type { TrustedFamilyVoice } from "@/lib/narration-audio-server";

type FamilyCharacterVoiceRow = {
  sample_audio_path: string;
  sample_sha256: string | null;
  consent_version: string;
  consent_confirmed_at: string;
  target_model: string;
  status: "processing" | "ready" | "failed" | "deleting";
};

type FamilyCharacterKindRow = {
  kind: "person" | "pet";
};

export class FamilyCharacterVoiceError extends Error {
  readonly status: number;

  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "FamilyCharacterVoiceError";
    this.status = status;
  }
}

function isMissingVoiceRelation(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  const code = typeof candidate.code === "string" ? candidate.code.toUpperCase() : "";
  const message = [candidate.message, candidate.details]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /family_character_voices.*(?:does not exist|schema cache)/i.test(message)
  );
}

export async function getFamilyCharacterVoiceForNarration(
  userId: string,
  familyCharacterId: string,
): Promise<TrustedFamilyVoice | null> {
  if (!isFamilyVoiceCloningEnabled()) {
    throw new FamilyCharacterVoiceError(
      "家庭真人声音功能暂未开放。",
      404,
    );
  }
  const { data, error } = await getSupabaseAdmin()
    .from("family_character_voices")
    .select("status,target_model,consent_version,consent_confirmed_at,sample_audio_path,sample_sha256")
    .eq("user_id", userId)
    .eq("family_character_id", familyCharacterId)
    .maybeSingle<FamilyCharacterVoiceRow>();

  if (error) {
    if (isMissingVoiceRelation(error)) {
      throw new FamilyCharacterVoiceError(
        "家庭声音功能尚未完成数据库部署，请稍后重试。",
        503,
        { cause: error },
      );
    }
    throw new FamilyCharacterVoiceError(
      "家庭声音暂时无法读取，请稍后重试。",
      502,
      { cause: error },
    );
  }
  if (!data) return null;
  if (data.status !== "ready") {
    throw new FamilyCharacterVoiceError("这个家庭角色的声音尚未就绪，请到家庭角色页查看。", 409);
  }
  if (data.target_model !== FAMILY_VOICE_TARGET_MODEL || data.consent_version !== FAMILY_VOICE_CONSENT_VERSION) {
    throw new FamilyCharacterVoiceError("请先在家庭角色页授权小米 MiMo 使用这段录音。", 409);
  }
  const owned = parseOwnedFamilyVoiceSamplePath(data.sample_audio_path, userId, familyCharacterId);
  if (!owned || !["wav", "mp3"].includes(owned.extension) ||
      !data.sample_sha256 || !/^[0-9a-f]{64}$/.test(data.sample_sha256)) {
    throw new FamilyCharacterVoiceError("家庭录音绑定无效，请重新录制。", 409);
  }

  const { data: character, error: characterError } = await getSupabaseAdmin()
    .from("family_characters")
    .select("kind")
    .eq("id", familyCharacterId)
    .eq("user_id", userId)
    .maybeSingle<FamilyCharacterKindRow>();
  if (characterError) {
    throw new FamilyCharacterVoiceError(
      "家庭角色暂时无法读取，请稍后重试。",
      502,
      { cause: characterError },
    );
  }
  if (!character || character.kind !== "person") {
    throw new FamilyCharacterVoiceError(
      "只有家庭人物角色可以使用真人声音。",
      409,
    );
  }

  return {
    familyCharacterId,
    sample: { path: data.sample_audio_path, sha256: data.sample_sha256 },
    revision: data.consent_confirmed_at,
  };
}
