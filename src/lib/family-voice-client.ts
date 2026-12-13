"use client";

import type { Session, SupabaseClient } from "@supabase/supabase-js";
import {
  dedupeFamilyCharacters,
  findReusableFamilyCharacter,
} from "@/lib/family-character-dedupe";
import { DEFAULT_FAMILY_IMAGE_CROP } from "@/lib/family-image-crop";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_MAX_SAMPLE_SECONDS,
  FAMILY_VOICE_MIN_SAMPLE_SECONDS,
  FAMILY_VOICE_TARGET_MODEL,
  getFamilyVoiceCanonicalExtension,
  isFamilyVoiceCloningEnabled,
  normalizeFamilyVoiceContentType,
} from "@/lib/family-voice";
import {
  forgetPendingFamilyVoiceUpload,
  rememberPendingFamilyVoiceUpload,
} from "@/lib/family-voice-pending-upload";
import {
  ensureFamilyProfile,
  listFamilyCharacters,
  upsertFamilyCharacter,
} from "@/lib/repositories/family-character-repository";
import {
  listFamilyCharacterVoices,
  removeFamilyVoiceSamples,
  uploadFamilyVoiceSample,
  type FamilyCharacterVoiceSafeRow,
} from "@/lib/repositories/family-character-voice-repository";

export const FAMILY_VOICE_CHANGED_EVENT = "storybloom-family-voice-changed";

export const FAMILY_VOICE_RELATIONS = [
  "妈妈",
  "爸爸",
  "爷爷",
  "奶奶",
  "外公",
  "外婆",
  "孩子",
  "姐姐",
  "哥哥",
] as const;

type FamilyCharacterRow = {
  id: string;
  profile_id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description: string | null;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  source_crop: unknown;
  canonical_crop: unknown;
  cartoonize: boolean;
  status: string;
  sort_order: number;
};

export type FamilyVoiceOption = {
  characterId: string;
  displayName: string;
  relationship: string;
  revision: string;
  isProtagonist: boolean;
};

export type FamilyPersonOption = {
  id: string;
  displayName: string;
  relationship: string;
  hasReadyVoice: boolean;
  voiceRevision?: string;
};

export type FamilyVoiceSaveTarget =
  | {
      mode: "existing";
      characterId: string;
      displayName: string;
      relationship: string;
    }
  | {
      mode: "new";
      displayName: string;
      relationship: string;
    };

export function isReadyMimoFamilyVoice(
  voice: FamilyCharacterVoiceSafeRow | undefined,
): voice is FamilyCharacterVoiceSafeRow {
  return Boolean(
    voice &&
      voice.status === "ready" &&
      voice.target_model === FAMILY_VOICE_TARGET_MODEL &&
      voice.consent_version === FAMILY_VOICE_CONSENT_VERSION &&
      voice.consent_confirmed_at,
  );
}

export function notifyFamilyVoicesChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(FAMILY_VOICE_CHANGED_EVENT));
}

function getReconciliationStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export async function listUserFamilyVoices(
  supabase: SupabaseClient,
  userId: string,
  protagonistId?: string,
): Promise<{
  readyVoices: FamilyVoiceOption[];
  people: FamilyPersonOption[];
}> {
  const [characterRows, voiceRows] = await Promise.all([
    listFamilyCharacters<FamilyCharacterRow>(supabase, { userId }),
    listFamilyCharacterVoices(
      supabase,
      { userId },
      { missingRelation: "empty" },
    ),
  ]);

  const deduped = dedupeFamilyCharacters(characterRows).filter(
    (item) => item.kind === "person",
  );
  const voiceByCharacterId = new Map<string, FamilyCharacterVoiceSafeRow>();
  for (const voice of voiceRows) {
    if (!voiceByCharacterId.has(voice.family_character_id)) {
      voiceByCharacterId.set(voice.family_character_id, voice);
    }
  }

  const people: FamilyPersonOption[] = deduped.map((item) => {
    const voice = voiceByCharacterId.get(item.id);
    const ready = isReadyMimoFamilyVoice(voice);
    return {
      id: item.id,
      displayName: item.display_name,
      relationship: item.relationship,
      hasReadyVoice: ready,
      voiceRevision: ready ? voice.consent_confirmed_at : undefined,
    };
  });

  const readyVoices: FamilyVoiceOption[] = people
    .filter((person) => person.hasReadyVoice && person.voiceRevision)
    .map((person) => ({
      characterId: person.id,
      displayName: person.displayName,
      relationship: person.relationship,
      revision: person.voiceRevision!,
      isProtagonist: Boolean(protagonistId && person.id === protagonistId),
    }))
    .sort((a, b) => Number(b.isProtagonist) - Number(a.isProtagonist));

  return { readyVoices, people };
}

export async function saveRecordingToFamilyCharacter({
  supabase,
  session,
  blob,
  filename,
  durationSeconds,
  target,
}: {
  supabase: SupabaseClient;
  session: Session;
  blob: Blob;
  filename: string;
  durationSeconds: number;
  target: FamilyVoiceSaveTarget;
}): Promise<FamilyVoiceOption> {
  if (!isFamilyVoiceCloningEnabled()) {
    throw new Error("家庭真人声音功能暂未开放。");
  }
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds < FAMILY_VOICE_MIN_SAMPLE_SECONDS ||
    durationSeconds > FAMILY_VOICE_MAX_SAMPLE_SECONDS
  ) {
    throw new Error(
      `保存到家庭角色需要 ${FAMILY_VOICE_MIN_SAMPLE_SECONDS}~${FAMILY_VOICE_MAX_SAMPLE_SECONDS} 秒的清晰人声。`,
    );
  }

  const contentType =
    normalizeFamilyVoiceContentType(blob.type) ||
    (filename.toLowerCase().endsWith(".mp3") ? "audio/mpeg" : "audio/wav");
  const extension = getFamilyVoiceCanonicalExtension(contentType);

  let characterId: string;
  let displayName: string;
  let relationship: string;

  if (target.mode === "existing") {
    characterId = target.characterId;
    displayName = target.displayName;
    relationship = target.relationship;
  } else {
    const trimmedName = target.displayName.trim();
    const trimmedRelation = target.relationship.trim() || "妈妈";
    if (!trimmedName) {
      throw new Error("请填写家庭角色称呼（例如：爸爸、妈妈）。");
    }
    const profileId = await ensureFamilyProfile(supabase, session.user.id);
    const existingRows = await listFamilyCharacters<FamilyCharacterRow>(
      supabase,
      { profileId },
    );
    const reusable = findReusableFamilyCharacter(
      existingRows,
      trimmedName,
      trimmedRelation,
    );
    if (reusable && reusable.kind === "person") {
      characterId = reusable.id;
      displayName = reusable.display_name;
      relationship = reusable.relationship;
    } else {
      characterId = crypto.randomUUID();
      displayName = trimmedName;
      relationship = trimmedRelation;
      await upsertFamilyCharacter(supabase, {
        id: characterId,
        profile_id: profileId,
        user_id: session.user.id,
        display_name: displayName,
        relationship,
        kind: "person",
        description: "",
        source_photo_path: null,
        canonical_photo_path: null,
        source_crop: DEFAULT_FAMILY_IMAGE_CROP,
        canonical_crop: DEFAULT_FAMILY_IMAGE_CROP,
        cartoonize: true,
        status: "draft",
        sort_order: existingRows.length,
      });
    }
  }

  const sampleAudioPath = `${session.user.id}/${characterId}/${crypto.randomUUID()}.${extension}`;
  const reconciliationStorage = getReconciliationStorage();

  await uploadFamilyVoiceSample(supabase, sampleAudioPath, blob, {
    contentType,
  });
  if (reconciliationStorage) {
    rememberPendingFamilyVoiceUpload(
      reconciliationStorage,
      session.user.id,
      sampleAudioPath,
    );
  }

  let response: Response;
  try {
    response = await fetch(`/api/family/characters/${characterId}/voice`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sampleAudioPath,
        sampleDurationSeconds: Number(durationSeconds.toFixed(3)),
        consentVersion: FAMILY_VOICE_CONSENT_VERSION,
        reuseExisting: false,
        consentConfirmed: true,
      }),
    });
  } catch {
    throw new Error("网络响应中断，请稍后在「家庭角色」页确认声音状态。");
  }

  const body = (await response.json().catch(() => null)) as {
    error?: string;
    cleanupSample?: boolean;
  } | null;

  if (!response.ok) {
    if (body?.cleanupSample === true) {
      try {
        await removeFamilyVoiceSamples(supabase, [sampleAudioPath]);
        if (reconciliationStorage) {
          forgetPendingFamilyVoiceUpload(
            reconciliationStorage,
            session.user.id,
            sampleAudioPath,
          );
        }
      } catch {
        // Best-effort cleanup; keep the API error visible.
      }
    }
    throw new Error(body?.error || "保存到家庭角色失败，请稍后重试。");
  }

  if (reconciliationStorage) {
    forgetPendingFamilyVoiceUpload(
      reconciliationStorage,
      session.user.id,
      sampleAudioPath,
    );
  }

  let revision = new Date().toISOString();
  try {
    const rows = await listFamilyCharacterVoices(supabase, {
      userId: session.user.id,
      familyCharacterId: characterId,
    });
    const savedRow = rows.find(isReadyMimoFamilyVoice);
    if (savedRow?.consent_confirmed_at) {
      revision = savedRow.consent_confirmed_at;
    }
  } catch {
    // Fallback timestamp is sufficient for cache keying.
  }

  notifyFamilyVoicesChanged();

  return {
    characterId,
    displayName,
    relationship,
    revision,
    isProtagonist: false,
  };
}
