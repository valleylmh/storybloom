"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Crop,
  ImageSquare,
  MagicWand,
  Microphone,
  PencilSimple,
  Plus,
  SignOut,
  SpeakerSlash,
  SpinnerGap,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { preparePrivateImage } from "@/lib/client-images";
import { recordGuardianConsent } from "@/lib/auth/guardian-consent";
import CharacterImageCropDialog, {
  getFamilyImageCropStyle,
} from "@/components/family/CharacterImageCropDialog";
import FamilyVoiceDialog, {
  type FamilyVoiceRecording,
} from "@/components/family/FamilyVoiceDialog";
import {
  MAX_FAMILY_CHARACTER_GENERATIONS,
  getRemainingFamilyCharacterGenerations,
  normalizeFamilyCharacterGenerationCount,
} from "@/lib/family-character-generation";
import {
  DEFAULT_FAMILY_IMAGE_CROP,
  normalizeFamilyImageCrop,
  type FamilyImageCrop,
} from "@/lib/family-image-crop";
import {
  dedupeFamilyCharacters,
  findReusableFamilyCharacter,
} from "@/lib/family-character-dedupe";
import {
  createFamilyPhotoUrls,
  deleteFamilyCharacter,
  ensureFamilyProfile,
  listFamilyCharacters,
  removeFamilyPhotos,
  updateFamilyCharacter,
  uploadFamilyPhoto,
  upsertFamilyCharacter,
} from "@/lib/repositories/family-character-repository";
import {
  listFamilyCharacterVoices,
  removeFamilyVoiceSamples,
  uploadFamilyVoiceSample,
  type FamilyCharacterVoiceSafeRow,
} from "@/lib/repositories/family-character-voice-repository";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_TARGET_MODEL,
  isFamilyVoiceCloningEnabled,
  isFamilyVoiceProcessingStale,
} from "@/lib/family-voice";
import {
  forgetPendingFamilyVoiceUpload,
  reconcilePendingFamilyVoiceUploads,
  rememberPendingFamilyVoiceUpload,
} from "@/lib/family-voice-pending-upload";

type Character = {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description: string | null;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  source_crop: FamilyImageCrop | null;
  canonical_crop: FamilyImageCrop | null;
  cartoonize: boolean;
  canonical_generation_count: number;
  status: string;
  error_message: string | null;
  sort_order: number;
};

type CharacterForm = {
  name: string;
  relation: string;
  description: string;
  file?: File;
  cartoonize: boolean;
  guardianConsentConfirmed: boolean;
};

const FAMILY_LABELS: Record<string, string> = {
  孩子: "Child", 爸爸: "Dad", 妈妈: "Mom", 爷爷: "Paternal grandfather",
  奶奶: "Paternal grandmother", 外公: "Maternal grandfather", 外婆: "Maternal grandmother",
  哥哥: "Older brother", 姐姐: "Older sister", 弟弟: "Younger brother", 妹妹: "Younger sister", 宠物: "Pet",
  待上传照片: "Add photo", 参考照已保存: "Photo saved", 正在生成卡通形象: "Illustrating…",
  卡通形象已就绪: "Illustration ready", 生成失败: "Generation failed", 真实照片已保存: "Original photo saved",
};
function familyLabel(label: string, english: boolean) {
  return english ? FAMILY_LABELS[label] ?? label : label;
}

const RELATIONS = [
  "孩子",
  "爸爸",
  "妈妈",
  "爷爷",
  "奶奶",
  "外公",
  "外婆",
  "哥哥",
  "姐姐",
  "弟弟",
  "妹妹",
  "宠物",
];
const STATUS_LABELS: Record<string, string> = {
  draft: "待上传照片",
  source_uploaded: "参考照已保存",
  processing: "正在生成卡通形象",
  ready: "卡通形象已就绪",
  failed: "生成失败",
};

type CharacterImageSelection = {
  path: string;
  crop: unknown;
  field: "source_crop" | "canonical_crop";
  label: "真实照片" | "卡通形象";
};

function getCharacterImageSelection(character: Character): CharacterImageSelection | null {
  if (character.cartoonize !== false && character.canonical_photo_path) {
    return {
      path: character.canonical_photo_path,
      crop: character.canonical_crop,
      field: "canonical_crop",
      label: "卡通形象",
    };
  }
  if (character.source_photo_path) {
    return {
      path: character.source_photo_path,
      crop: character.source_crop,
      field: "source_crop",
      label: "真实照片",
    };
  }
  if (character.canonical_photo_path) {
    return {
      path: character.canonical_photo_path,
      crop: character.canonical_crop,
      field: "canonical_crop",
      label: "卡通形象",
    };
  }
  return null;
}

function getCharacterStatusLabel(character: Character) {
  if (character.source_photo_path && character.cartoonize === false) {
    return "真实照片已保存";
  }
  return STATUS_LABELS[character.status] || character.status;
}

function getFamilyVoiceReconciliationStorage() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function cleanPhoto(file: File): Promise<Blob> {
  try {
    return await preparePrivateImage(file, { maxDimension: 1600, quality: 0.88 });
  } catch (error) {
    if (error instanceof Error && error.message === "invalid-private-image") {
      throw new Error("请选择 8MB 内的 JPG、PNG 或 WebP 图片");
    }
    throw new Error("照片处理失败");
  }
}

function canAuthorizeSavedRecording(voice: FamilyCharacterVoiceSafeRow) {
  return voice.status === "ready" &&
    voice.target_model !== FAMILY_VOICE_TARGET_MODEL &&
    /\.(wav|mp3)$/i.test(voice.sample_audio_path);
}

export default function FamilyLibrary({ embedded = false }: { embedded?: boolean }) {
  const { t, isEn } = useLocale();
  const { supabase, session, signOut } = useAuth();
  const voiceCloningEnabled = isFamilyVoiceCloningEnabled();
  const [loading, setLoading] = useState(true);
  const [profileId, setProfileId] = useState<string>();
  const [items, setItems] = useState<Character[]>([]);
  const [voicesByCharacterId, setVoicesByCharacterId] = useState<
    Record<string, FamilyCharacterVoiceSafeRow>
  >({});
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Character | "new" | null>(null);
  const [cropping, setCropping] = useState<{
    character: Character;
    image: CharacterImageSelection;
  } | null>(null);
  const [voiceCharacter, setVoiceCharacter] = useState<Character | null>(null);
  const [busy, setBusy] = useState<string>();
  const [voiceBusy, setVoiceBusy] = useState<string>();
  const [notice, setNotice] = useState("");

  async function ensureProfile(userId: string) {
    if (!supabase) throw new Error(t("账户服务尚未准备好，请稍后再试", "Account services are still loading. Try again shortly."));
    const nextProfileId = await ensureFamilyProfile(supabase, userId);
    setProfileId(nextProfileId);
    return nextProfileId;
  }

  async function refresh(userId: string) {
    if (!supabase) throw new Error(t("账户服务尚未准备好，请稍后再试", "Account services are still loading. Try again shortly."));
    const nextProfileId = await ensureProfile(userId);
    const [characterRows, voiceRows] = await Promise.all([
      listFamilyCharacters<Character>(supabase, { profileId: nextProfileId }),
      listFamilyCharacterVoices(supabase, { profileId: nextProfileId }),
    ]);
    const rows = dedupeFamilyCharacters(characterRows);
    setItems(rows);
    setVoicesByCharacterId(
      Object.fromEntries(
        voiceRows.map((voice) => [voice.family_character_id, voice]),
      ),
    );
    const reconciliationStorage = getFamilyVoiceReconciliationStorage();
    if (reconciliationStorage) {
      void reconcilePendingFamilyVoiceUploads(
        supabase,
        reconciliationStorage,
        userId,
        voiceRows,
      );
    }
    const paths = rows
      .flatMap((item) => [item.canonical_photo_path, item.source_photo_path])
      .filter(Boolean) as string[];
    if (!paths.length) {
      setUrls({});
      return;
    }

    setUrls(await createFamilyPhotoUrls(supabase, paths));
  }

  useEffect(() => {
    if (!supabase || !session) return;
    let active = true;
    setLoading(true);
    setNotice("");
    void refresh(session.user.id)
      .catch((error) => {
        if (active) setNotice(error.message || t("家庭资料加载失败", "Could not load family profiles."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id, supabase]);

  const hasProcessingVoices = Object.values(voicesByCharacterId).some(
    (voice) => voice.status === "processing",
  );
  const voiceMaintenanceCharacterIds = voiceCloningEnabled
    ? Object.values(voicesByCharacterId)
        .filter((voice) => voice.status !== "deleting")
        .map((voice) => voice.family_character_id)
        .sort()
        .join(",")
    : "";

  useEffect(() => {
    if (!supabase || !session || !profileId || !voiceMaintenanceCharacterIds) {
      return;
    }
    let active = true;
    let polling = false;
    const controller = new AbortController();
    const pollVoices = async () => {
      if (polling) return;
      polling = true;
      try {
        const characterIds = voiceMaintenanceCharacterIds
          ? voiceMaintenanceCharacterIds.split(",")
          : [];
        await Promise.allSettled(
          characterIds.map(async (characterId) => {
            const response = await fetch(
              `/api/family/characters/${characterId}/voice`,
              {
                headers: {
                  Authorization: `Bearer ${session.access_token}`,
                },
                signal: controller.signal,
              },
            );
            if (!response.ok) {
              throw new Error("family-voice-status-refresh-failed");
            }
          }),
        );
        if (!active) return;

        const voiceRows = await listFamilyCharacterVoices(supabase, {
          userId: session.user.id,
          profileId,
        });
        if (!active) return;
        setVoicesByCharacterId(
          Object.fromEntries(
            voiceRows.map((voice) => [voice.family_character_id, voice]),
          ),
        );
      } finally {
        polling = false;
      }
    };
    const runPoll = () => {
      void pollVoices().catch(() => {
        // Polling is best effort; the main page notice remains reserved for user actions.
      });
    };
    runPoll();
    const timer = window.setInterval(
      runPoll,
      hasProcessingVoices ? 10_000 : 60_000,
    );
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [
    hasProcessingVoices,
    voiceMaintenanceCharacterIds,
    profileId,
    session?.access_token,
    session?.user.id,
    supabase,
  ]);

  useEffect(() => {
    if (!supabase || !session || !profileId) return;
    const timer = window.setInterval(() => {
      void listFamilyCharacterVoices(supabase, {
        userId: session.user.id,
        profileId,
      })
        .then((voiceRows) => {
          const reconciliationStorage =
            getFamilyVoiceReconciliationStorage();
          if (!reconciliationStorage) return;
          return reconcilePendingFamilyVoiceUploads(
            supabase,
            reconciliationStorage,
            session.user.id,
            voiceRows,
          );
        })
        .catch(() => {
          // A later refresh can retry private upload reconciliation.
        });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [profileId, session?.user.id, supabase]);

  async function save(form: CharacterForm) {
    if (!supabase || !session) throw new Error(t("登录状态已失效，请刷新页面后重新登录", "Your session expired. Refresh and sign in again."));
    setBusy("save");
    setNotice("");
    let autoGenerateId: string | undefined;
    try {
      const nextProfileId = profileId || (await ensureProfile(session.user.id));
      const current =
        editing === "new"
          ? findReusableFamilyCharacter(items, form.name, form.relation) || null
          : editing;
      const id = current?.id || crypto.randomUUID();
      const kind = form.relation === "宠物" ? "pet" : "person";
      if (
        current?.kind === "person" &&
        kind === "pet" &&
        voicesByCharacterId[current.id]
      ) {
        throw new Error(
          t("这个人物已绑定真人声音，不能直接改为宠物。请先删除真人声音后再保存。", "Remove the linked voice before changing this character to a pet."),
        );
      }
      const currentGenerationCount = normalizeFamilyCharacterGenerationCount(
        current?.canonical_generation_count,
      );
      const needsNewCanonical = Boolean(
        form.cartoonize &&
        (form.file || current?.source_photo_path) &&
        (form.file || !current?.canonical_photo_path),
      );
      if (
        needsNewCanonical &&
        currentGenerationCount >= MAX_FAMILY_CHARACTER_GENERATIONS
      ) {
        throw new Error(t("这个角色已经用完 5 次卡通形象生成机会，请关闭卡通化后保存真实照片。", "All five illustrations have been used. Turn off illustration to save the original photo."));
      }
      const uploadsPersonPhoto = Boolean(form.file) && kind === "person";
      if (uploadsPersonPhoto && !form.guardianConsentConfirmed) {
        throw new Error(t("上传人物照片前，请先确认你已获得本人或监护人的明确授权。", "Confirm permission from the person or guardian before uploading."));
      }

      let source = current?.source_photo_path || null;
      if (form.file) {
        const blob = await cleanPhoto(form.file);
        if (uploadsPersonPhoto) {
          await recordGuardianConsent(supabase, session.user.id);
        }
        source = `${session.user.id}/${id}/source.webp`;
        await uploadFamilyPhoto(supabase, source, blob);
      }

      const canonical = form.file ? null : current?.canonical_photo_path || null;
      const status = source
        ? form.cartoonize
          ? canonical
            ? "ready"
            : "source_uploaded"
          : "ready"
        : "draft";

      const payload = {
        id,
        profile_id: nextProfileId,
        user_id: session.user.id,
        display_name: form.name.trim(),
        relationship: form.relation,
        kind,
        description: form.description.trim(),
        source_photo_path: source,
        canonical_photo_path: canonical,
        source_crop: form.file
          ? DEFAULT_FAMILY_IMAGE_CROP
          : normalizeFamilyImageCrop(current?.source_crop),
        canonical_crop: form.file
          ? DEFAULT_FAMILY_IMAGE_CROP
          : normalizeFamilyImageCrop(current?.canonical_crop),
        cartoonize: form.cartoonize,
        status,
        sort_order: current?.sort_order ?? items.length,
      };
      await upsertFamilyCharacter(supabase, payload);
      if (form.file && current?.canonical_photo_path) {
        await removeFamilyPhotos(supabase, [current.canonical_photo_path]);
      }
      setEditing(null);
      await refresh(session.user.id);
      const newlyEnabledCartoonization =
        current?.cartoonize === false && form.cartoonize;
      if (
        form.cartoonize &&
        source &&
        !canonical &&
        currentGenerationCount < MAX_FAMILY_CHARACTER_GENERATIONS &&
        (Boolean(form.file) || newlyEnabledCartoonization)
      ) {
        autoGenerateId = id;
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t("保存失败", "Could not save.");
      setNotice(message);
      throw cause instanceof Error ? cause : new Error(message);
    } finally {
      setBusy(undefined);
    }
    if (autoGenerateId) {
      void generate(autoGenerateId);
    }
  }

  async function generate(id: string) {
    setBusy(id);
    setNotice("");
    try {
      const response = await fetch(`/api/family/characters/${id}/generate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session?.access_token || ""}` },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || t("生成失败", "Generation failed."));
      if (session) await refresh(session.user.id);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : t("生成失败", "Generation failed."));
      if (session) await refresh(session.user.id);
    } finally {
      setBusy(undefined);
    }
  }

  async function remove(item: Character) {
    if (!supabase || !session || !confirm(t(`删除「${item.display_name}」？`, `Delete ${item.display_name}?`))) return;
    setBusy(item.id);
    setNotice("");
    try {
      const paths = [item.source_photo_path, item.canonical_photo_path].filter(
        Boolean,
      ) as string[];
      const voiceSamplePath = voicesByCharacterId[item.id]?.sample_audio_path;
      if (voicesByCharacterId[item.id]) {
        await requestVoiceDeletion(item.id);
        if (voiceSamplePath) {
          const reconciliationStorage = getFamilyVoiceReconciliationStorage();
          if (reconciliationStorage) {
            forgetPendingFamilyVoiceUpload(
              reconciliationStorage,
              session.user.id,
              voiceSamplePath,
            );
          }
        }
      }
      await removeFamilyPhotos(supabase, paths);
      await deleteFamilyCharacter(supabase, session.user.id, item.id);
      await refresh(session.user.id);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : t("删除失败", "Could not delete."));
    } finally {
      setBusy(undefined);
    }
  }

  async function requestVoiceDeletion(characterId: string) {
    if (!session) throw new Error(t("登录状态已失效，请刷新页面后重新登录", "Your session expired. Refresh and sign in again."));
    const response = await fetch(`/api/family/characters/${characterId}/voice`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    const body = (await response.json().catch(() => null)) as
      | { error?: string; message?: string; pending?: boolean }
      | null;
    if (!response.ok) {
      throw new Error(body?.error || t("真人声音删除失败，请稍后重试。", "Could not delete the voice. Try again shortly."));
    }
    if (response.status === 202 || body?.pending) {
      throw new Error(
        body?.message || t("正在确认云端音色状态，请稍后继续删除。", "Checking voice status. Please finish deletion shortly."),
      );
    }
  }

  async function removeVoice(item: Character) {
    if (
      !supabase ||
      !session ||
      !confirm(
        t(`删除「${item.display_name}」的真人声音？这会撤回旁白授权并删除私有录音。已创建的旧百炼音色也会一并撤销。`, `Delete the voice for ${item.display_name}? This withdraws narration permission, deletes the private recording and revokes any legacy Bailian voice.`),
      )
    ) {
      return;
    }
    const voice = voicesByCharacterId[item.id];
    setVoiceBusy(item.id);
    setNotice("");
    try {
      await requestVoiceDeletion(item.id);
      if (voice?.sample_audio_path) {
        const reconciliationStorage = getFamilyVoiceReconciliationStorage();
        if (reconciliationStorage) {
          forgetPendingFamilyVoiceUpload(
            reconciliationStorage,
            session.user.id,
            voice.sample_audio_path,
          );
        }
      }
      await refresh(session.user.id);
      setNotice(t(`「${item.display_name}」的真人声音已删除。`, `Voice removed for ${item.display_name}.`));
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : t("真人声音删除失败", "Could not delete the voice."));
      try {
        await refresh(session.user.id);
      } catch {
        // Preserve the deletion error as the actionable notice.
      }
    } finally {
      setVoiceBusy(undefined);
    }
  }

  const selectedVoice = voiceCharacter ? voicesByCharacterId[voiceCharacter.id] : undefined;
  const canReuseSample = !!selectedVoice && canAuthorizeSavedRecording(selectedVoice);

  async function createVoice(recording: FamilyVoiceRecording | null) {
    if (!voiceCloningEnabled) {
      throw new Error(t("家庭真人声音功能暂未开放。", "Family voice is not available yet."));
    }
    if (!supabase || !session || !voiceCharacter) {
      throw new Error(t("登录状态已失效，请刷新页面后重新登录", "Your session expired. Refresh and sign in again."));
    }
    const character = voiceCharacter;
    const sampleAudioPath = recording
      ? `${session.user.id}/${character.id}/${crypto.randomUUID()}.wav`
      : canReuseSample ? selectedVoice.sample_audio_path : null;
    if (!sampleAudioPath) throw new Error(t("请先录制一段声音。", "Record a voice sample first."));

    setVoiceBusy(character.id);
    setNotice("");
    try {
      const reconciliationStorage = recording ? getFamilyVoiceReconciliationStorage() : null;
      if (recording) {
        await uploadFamilyVoiceSample(supabase, sampleAudioPath, recording.blob);
        if (reconciliationStorage) {
          rememberPendingFamilyVoiceUpload(reconciliationStorage, session.user.id, sampleAudioPath);
        }
      }
      let response: Response;
      try {
        response = await fetch(`/api/family/characters/${character.id}/voice`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sampleAudioPath,
            sampleDurationSeconds: recording ? Number(recording.durationSeconds.toFixed(3)) : selectedVoice?.sample_duration_seconds,
            consentVersion: FAMILY_VOICE_CONSENT_VERSION,
            reuseExisting: !recording,
            consentConfirmed: true,
          }),
        });
      } catch {
        throw new Error(
          t("网络响应中断，声音可能仍在创建。请先关闭窗口并等待状态刷新，避免重复提交。", "Connection interrupted. Your voice might still be processing. Close this window and wait for a status update before trying again."),
        );
      }
      const body = (await response.json().catch(() => null)) as
        | {
            error?: string;
            cleanupSample?: boolean;
            status?: "processing" | "ready";
          }
        | null;
      if (!response.ok) {
        if (recording && body?.cleanupSample === true) {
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
            // Cleanup is best effort; never mask the explicit API failure.
          }
        }
        try {
          await refresh(session.user.id);
        } catch {
          // The enrollment error below is the actionable result for this dialog.
        }
        throw new Error(body?.error || t("声音创建失败，请稍后重试。", "Could not create the voice. Please try again."));
      }

      if (reconciliationStorage) {
        forgetPendingFamilyVoiceUpload(
          reconciliationStorage,
          session.user.id,
          sampleAudioPath,
        );
      }

      let refreshFailed = false;
      try {
        await refresh(session.user.id);
      } catch {
        refreshFailed = true;
      }
      setVoiceCharacter(null);
      setNotice(
        refreshFailed
          ? t("录音已绑定，请刷新查看角色状态。", "Recording linked. Refresh to see the new status.")
          : t(`「${character.display_name}」的录音已绑定，生成绘本视频时将使用 MiMo 旁白。`, `Recording linked for ${character.display_name}. MiMo will narrate your story videos.`),
      );
    } finally {
      setVoiceBusy(undefined);
    }
  }

  async function saveCrop(crop: FamilyImageCrop) {
    if (!supabase || !session || !cropping) {
      throw new Error(t("裁剪状态已失效，请重新打开后再试", "Reopen the crop tool and try again."));
    }
    const characterId = cropping.character.id;
    setBusy(characterId);
    setNotice("");
    try {
      await updateFamilyCharacter(supabase, session.user.id, characterId, {
        [cropping.image.field]: normalizeFamilyImageCrop(crop),
      });
      setCropping(null);
      await refresh(session.user.id);
    } catch (cause) {
      throw cause instanceof Error ? cause : new Error(t("裁剪保存失败", "Could not save the crop."));
    } finally {
      setBusy(undefined);
    }
  }

  async function handleSignOut() {
    setNotice("");
    try {
      await signOut();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : t("退出失败", "Could not sign out."));
    }
  }

  if (loading) {
    return (
      <main className={embedded ? "family-inline-loading" : "family-page family-centered"}>
        <SpinnerGap className="spin" size={28} />
      </main>
    );
  }

  return (
    <main className={`family-page ${embedded ? "family-page-embedded" : ""}`}>
      {!embedded ? (
        <header className="family-header">
          <Link href={isEn ? "/en" : "/"} className="family-brand">
            StoryBloom <span>{t("家庭角色库", "Family library")}</span>
          </Link>
          <button className="family-text-btn" onClick={() => void handleSignOut()}>
            <SignOut />{t("退出", "Sign out")}
          </button>
        </header>
      ) : null}
      <section className="family-hero">
        <p className="family-kicker">YOUR STORY, YOUR FAMILY</p>
        <h1>{t("家庭角色", "Family characters")}</h1>
        <p>
          {voiceCloningEnabled
            ? t("为孩子、父母、长辈或宠物建立形象，也可在明确授权后为人物创建私密真人声音，让熟悉的家人走进新的绘本冒险。", "Create a character for a child, parent, grandparent or pet. With permission, you can also add a private voice for a family member.")
            : t("为孩子、父母、长辈或宠物建立形象，让熟悉的家人走进新的绘本冒险。", "Bring a child, parent, grandparent or pet into your next adventure.")}
        </p>
        <button className="family-primary" onClick={() => setEditing("new")}>
          <Plus /> {t("添加家庭成员", "Add family member")}
        </button>
      </section>
      {notice ? (
        <div className="family-notice">
          {notice}<button onClick={() => setNotice("")}><X /></button>
        </div>
      ) : null}
      <section className="family-grid">
        {items.map((item) => {
          const imageSelection = getCharacterImageSelection(item);
          const image = imageSelection?.path;
          const generationCount = normalizeFamilyCharacterGenerationCount(
            item.canonical_generation_count,
          );
          const remainingGenerations = getRemainingFamilyCharacterGenerations(
            generationCount,
          );
          const voice = voicesByCharacterId[item.id];
          const canAuthorizeSaved = !!voice && canAuthorizeSavedRecording(voice);
          const readyVoiceLabel = voice?.target_model === FAMILY_VOICE_TARGET_MODEL
            ? t("MiMo 真人旁白已就绪", "MiMo narration ready")
            : canAuthorizeSaved ? t("旧录音需确认 MiMo 授权", "Confirm MiMo permission for the saved recording") : t("请重新录制以使用 MiMo 旁白", "Record again to use MiMo narration");
          const voiceProcessingStale =
            voice?.status === "processing" &&
            isFamilyVoiceProcessingStale(voice.updated_at);
          const canGenerateCartoon =
            Boolean(item.source_photo_path) && item.cartoonize !== false;
          return (
            <article className="family-card" key={item.id}>
              <div className="family-photo">
                {image ? (
                  <img
                    src={urls[image]}
                    alt={item.display_name}
                    style={getFamilyImageCropStyle(imageSelection?.crop)}
                  />
                ) : <ImageSquare />}
                <span className={`family-status ${item.status}`}>
                  {familyLabel(getCharacterStatusLabel(item), isEn)}
                </span>
                <div className="family-photo-actions">
                  {imageSelection ? (
                    <button
                      type="button"
                      className="family-photo-action"
                      onClick={() => setCropping({ character: item, image: imageSelection })}
                      aria-label={t(`裁剪${item.display_name}的${imageSelection.label}`, `Crop image for ${item.display_name}`)}
                      title={t(`裁剪${imageSelection.label}`, `Crop image`)}
                      disabled={busy === item.id || !urls[imageSelection.path]}
                    >
                      <Crop size={17} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="family-photo-action"
                    onClick={() => setEditing(item)}
                    aria-label={t(`编辑${item.display_name}`, `Edit ${item.display_name}`)}
                    title={t("编辑角色", "Edit character")}
                    disabled={busy === item.id}
                  >
                    <PencilSimple size={17} />
                  </button>
                  <button
                    type="button"
                    className="family-photo-action family-photo-delete"
                    onClick={() => void remove(item)}
                    aria-label={t(`删除${item.display_name}`, `Delete ${item.display_name}`)}
                    title={t("删除角色", "Delete character")}
                    disabled={busy === item.id}
                  >
                    <Trash size={17} />
                  </button>
                </div>
              </div>
              <div className="family-card-body">
                <p>{familyLabel(item.relationship, isEn)}</p>
                <h2>{item.display_name}</h2>
                <div className="family-description">
                  {item.description || t("还没有补充角色特点", "No character details yet")}
                </div>
                {item.source_photo_path ? (
                  <small className="family-generation-meta">
                    {item.cartoonize === false
                      ? t("保留真实照片", "Original photo")
                      : t(`卡通化生成 ${generationCount}/${MAX_FAMILY_CHARACTER_GENERATIONS} 次`, `Illustrations used: ${generationCount}/${MAX_FAMILY_CHARACTER_GENERATIONS}`)}
                  </small>
                ) : null}
                {item.error_message ? (
                  <small className="family-error">{item.error_message}</small>
                ) : null}
                {voice ? (
                  <small className={`family-voice-meta ${voice.status}`}>
                    {voice.status === "processing" ? (
                      <SpinnerGap size={15} />
                    ) : (
                      <Microphone size={15} />
                    )}
                    {voice.status === "ready"
                      ? readyVoiceLabel
                      : voice.status === "deleting"
                        ? t("真人声音正在删除或等待重试", "Removing voice or awaiting retry")
                      : voice.status === "processing"
                        ? voiceProcessingStale
                          ? t("声音创建已超时，可重新录制", "Request timed out. You can record again.")
                          : t("真人声音审核中", "Voice under review")
                        : voice.error_message || t("真人声音创建失败", "Could not create voice")}
                  </small>
                ) : null}
                {canGenerateCartoon ||
                (voiceCloningEnabled && item.kind === "person") ||
                voice ? (
                  <div className="family-actions">
                    {canGenerateCartoon ? (
                      <button
                        className="magic"
                        disabled={
                          busy === item.id ||
                          item.status === "processing" ||
                          remainingGenerations === 0
                        }
                        onClick={() => void generate(item.id)}
                      >
                        {busy === item.id ? <SpinnerGap className="spin" /> : <MagicWand />}
                        {remainingGenerations === 0
                          ? t("已达 5 次上限", "All five attempts used")
                          : item.canonical_photo_path
                            ? t(`重新生成 · 剩 ${remainingGenerations} 次`, `Try again · ${remainingGenerations} left`)
                            : t(`生成卡通形象 · 剩 ${remainingGenerations} 次`, `Illustrate · ${remainingGenerations} left`)}
                      </button>
                    ) : null}
                    {voiceCloningEnabled && item.kind === "person" ? (
                      <button
                        type="button"
                        className="voice"
                        disabled={
                          busy === item.id ||
                          voiceBusy === item.id ||
                          voice?.status === "deleting" ||
                          (voice?.status === "processing" &&
                            !voiceProcessingStale)
                        }
                        onClick={() => setVoiceCharacter(item)}
                      >
                        {voiceBusy === item.id ||
                        (voice?.status === "processing" &&
                          !voiceProcessingStale) ? (
                          <SpinnerGap className="spin" />
                        ) : (
                          <Microphone />
                        )}
                        {voice?.status === "ready"
                          ? canAuthorizeSaved ? t("授权 MiMo 配音", "Allow MiMo narration") : t("重新录制声音", "Record again")
                          : voice?.status === "deleting"
                            ? t("声音正在删除", "Removing voice")
                          : voice?.status === "failed"
                            ? t("重新创建声音", "Recreate voice")
                            : voice?.status === "processing"
                              ? voiceProcessingStale
                                ? t("重新录制声音", "Record again")
                                : t("声音审核中", "Under review")
                              : t("创建声音", "Create voice")}
                      </button>
                    ) : null}
                    {voice ? (
                      <button
                        type="button"
                        className="voice family-voice-delete"
                        disabled={
                          busy === item.id || voiceBusy === item.id
                        }
                        onClick={() => void removeVoice(item)}
                      >
                        {voiceBusy === item.id ? (
                          <SpinnerGap className="spin" />
                        ) : (
                          <SpeakerSlash />
                        )}
                        {voice.status === "deleting"
                          ? t("继续删除声音", "Resume removal")
                          : t("删除真人声音", "Delete voice")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
        <button className="family-add-card" onClick={() => setEditing("new")}>
          <span><Plus /></span>
          <strong>{t("添加新角色", "Add a character")}</strong>
          <small>{t("孩子、父母、长辈或宠物", "Child, parent, grandparent or pet")}</small>
        </button>
      </section>
      {editing ? (
        <CharacterDialog
          character={editing}
          busy={busy === "save"}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      ) : null}
      {cropping && urls[cropping.image.path] ? (
        <CharacterImageCropDialog
          imageUrl={urls[cropping.image.path]}
          imageName={t(`${cropping.character.display_name}的${cropping.image.label}`, `Image of ${cropping.character.display_name}`)}
          initialCrop={cropping.image.crop}
          busy={busy === cropping.character.id}
          onClose={() => setCropping(null)}
          onSave={saveCrop}
        />
      ) : null}
      {voiceCloningEnabled && voiceCharacter ? (
        <FamilyVoiceDialog
          characterName={voiceCharacter.display_name}
          busy={voiceBusy === voiceCharacter.id}
          canReuseSample={canReuseSample}
          hasExistingVoice={
            voicesByCharacterId[voiceCharacter.id]?.status === "ready"
          }
          onClose={() => setVoiceCharacter(null)}
          onCreate={createVoice}
        />
      ) : null}
    </main>
  );
}

function CharacterDialog({
  character,
  busy,
  onClose,
  onSave,
}: {
  character: Character | "new";
  busy: boolean;
  onClose: () => void;
  onSave: (form: CharacterForm) => Promise<void>;
}) {
  const { t, isEn } = useLocale();
  const existing = character === "new" ? null : character;
  const [name, setName] = useState(existing?.display_name || "");
  const [relation, setRelation] = useState(existing?.relationship || "孩子");
  const [description, setDescription] = useState(existing?.description || "");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [cartoonize, setCartoonize] = useState(existing?.cartoonize ?? true);
  const [guardianConsentConfirmed, setGuardianConsentConfirmed] = useState(false);
  const [error, setError] = useState("");
  const needsGuardianConsent = Boolean(file) && relation !== "宠物";
  const hasPhoto = Boolean(file || existing?.source_photo_path);
  const remainingGenerations = getRemainingFamilyCharacterGenerations(
    existing?.canonical_generation_count,
  );
  const needsNewCanonical = Boolean(
    hasPhoto && cartoonize && (file || !existing?.canonical_photo_path),
  );
  const cartoonLimitReached = needsNewCanonical && remainingGenerations === 0;
  const willGenerateCartoon = Boolean(
    needsNewCanonical && remainingGenerations > 0,
  );

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (needsGuardianConsent && !guardianConsentConfirmed) {
      setError(t("上传人物照片前，请勾选并确认你已获得本人或监护人的明确授权。", "Check the box to confirm permission from the person or guardian before uploading."));
      return;
    }
    if (cartoonLimitReached) {
      setError(t("这个角色已经用完 5 次卡通形象生成机会，请关闭卡通化后保存真实照片。", "All five illustrations have been used. Turn off illustration to save the original photo."));
      return;
    }
    try {
      await onSave({
        name,
        relation,
        description,
        file,
        cartoonize,
        guardianConsentConfirmed,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("保存失败，请稍后重试", "Could not save. Try again."));
    }
  }

  return (
    <div
      className="family-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form className="family-dialog" onSubmit={submit}>
        <button type="button" className="family-close" disabled={busy} onClick={onClose}>
          <X />
        </button>
        <p className="family-kicker">FAMILY CHARACTER</p>
        <h2>{existing ? t("编辑角色", "Edit character") : t("添加一位家人", "Add a family member")}</h2>
        <label className="family-upload">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              setFile(event.target.files?.[0]);
              setGuardianConsentConfirmed(false);
            }}
          />
          {preview ? (
            <img src={preview} alt={t("照片预览", "Photo preview")} />
          ) : (
            <>
              <Camera size={30} />
              <strong>{t("上传清晰正面照", "Upload a clear front-facing photo")}</strong>
              <small>{t("可选 · JPG / PNG / WebP · 最大 8MB", "Optional · JPG / PNG / WebP · Up to 8 MB")}</small>
            </>
          )}
        </label>
        <div className="family-fields">
          <label>
            <span>{t("称呼", "Name")}</span>
            <input
              required
              maxLength={30}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("例如：小满", "For example, Alex")}
            />
          </label>
          <label>
            <span>{t("家庭关系", "Relationship")}</span>
            <select value={relation} onChange={(event) => setRelation(event.target.value)}>
              {RELATIONS.map((item) => <option key={item} value={item}>{familyLabel(item, isEn)}</option>)}
            </select>
          </label>
          <label className="wide">
            <span>{t("角色特点（可选）", "Character details (optional)")}</span>
            <textarea
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("卷卷的短发，喜欢黄色雨靴，勇敢又有一点害羞……", "Short curls, loves yellow boots, brave and a little shy…")}
            />
          </label>
        </div>
        {hasPhoto ? (
          <label className="family-cartoon-option">
            <input
              type="checkbox"
              checked={cartoonize}
              onChange={(event) => setCartoonize(event.target.checked)}
            />
            <span>
              <strong>
                {relation === "宠物"
                  ? t("生成卡通拟人形象", "Illustrate as a human-like character")
                  : t("生成卡通绘本形象", "Create a storybook illustration")}
              </strong>
              <small>
                {t("使用 CPA Nano Banana 图生图模型保留外貌特征；每个家庭角色最多生成 5 次。", "CPA Nano Banana uses your reference to preserve facial features. Up to five illustrations per character.")}
                {existing
                  ? t(` 已使用 ${normalizeFamilyCharacterGenerationCount(existing.canonical_generation_count)}/${MAX_FAMILY_CHARACTER_GENERATIONS} 次。`, ` Used ${normalizeFamilyCharacterGenerationCount(existing.canonical_generation_count)}/${MAX_FAMILY_CHARACTER_GENERATIONS}.`)
                  : ""}
              </small>
            </span>
          </label>
        ) : null}
        {cartoonLimitReached ? (
          <p className="family-dialog-error" role="status">
            {t("已用完 5 次生成机会。关闭卡通化后，仍可保存并使用真实照片。", "All five attempts used. Turn off illustration to keep using the original photo.")}
          </p>
        ) : null}
        {needsGuardianConsent ? (
          <label className="family-consent-check">
            <input
              type="checkbox"
              checked={guardianConsentConfirmed}
              onChange={(event) => setGuardianConsentConfirmed(event.target.checked)}
            />
            <span>
              {t("我确认自己是照片中的本人或其监护人，已获得明确授权，并同意将照片用于生成私密家庭绘本角色。", "I am the person pictured or their guardian. I have explicit permission and consent to using this photo to create a private family character.")}
            </span>
          </label>
        ) : (
          <p className="family-consent">{t("人物照片仅在明确授权后上传至家庭私有空间。", "Photos are uploaded to private family storage only with permission.")}</p>
        )}
        {error ? <p className="family-dialog-error" role="alert">{error}</p> : null}
        <button
          className="family-primary submit"
          disabled={
            busy ||
            cartoonLimitReached ||
            (needsGuardianConsent && !guardianConsentConfirmed)
          }
        >
          {busy ? (
            <><SpinnerGap className="spin" />{t("正在保存", "Saving")}</>
          ) : willGenerateCartoon ? (
            t("保存并生成卡通形象", "Save and illustrate")
          ) : (
            t("保存角色", "Save character")
          )}
        </button>
      </form>
    </div>
  );
}
