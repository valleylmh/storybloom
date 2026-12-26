"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useAuth } from "@/hooks/useAuth";
import {
  CaretDown,
  CheckCircle,
  Cube,
  ImageSquare,
  PawPrint,
  Plus,
  Sparkle,
  SpinnerGap,
  UploadSimple,
  User,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { preparePrivateImage } from "@/lib/client-images";
import {
  extractStoryEntitiesLocally,
  orderStoryCast,
  isChildRelation,
  normalizeCharacterName,
  type ExtractedStoryEntity,
  type StoryEntityKind,
} from "@/lib/story-input";
import { getDefaultFamilyCharacterAppearance } from "@/lib/family-character-identity";
import type { AgeGroup, IllustrationStyle, Language, PersonalizationAnchorConfirmation } from "@/types";
import styles from "./StoryCastDialog.module.css";

export type CastFamilyChoice = {
  id: string;
  display_name: string;
  relationship: string;
  kind?: "person" | "pet";
  description?: string | null;
  source_photo_path?: string | null;
  canonical_photo_path?: string | null;
  cartoonize?: boolean;
};

export type StoryReferencePayload = {
  id: string;
  name: string;
  relation: string;
  kind: StoryEntityKind;
  appearance?: string;
  storyReferenceToken?: string;
  isProtagonist?: boolean;
};

export type NewFamilySaveRequest = {
  slotId: string;
  name: string;
  relation: string;
  kind: "person" | "pet";
  file: File;
  isProtagonist: boolean;
};

type Appearance = Pick<PersonalizationAnchorConfirmation,
  "relationship" | "appearance" | "referenceType" | "storyReferenceToken"
>;

type Adaptation = {
  title: string;
  defaultIdea: string;
  savedLead?: string;
  previewSavedCharacter: (id: string, appearance: string, style: IllustrationStyle) =>
    Promise<Pick<Appearance, "referenceType" | "storyReferenceToken"> & { imageUrl: string }>;
};

export type StoryCastConfirmResult = {
  confirmedAppearance?: Appearance;
  retryCast: ExtractedStoryEntity[];
  protagonistName: string;
  protagonistFamilyCharacterId?: string;
  selectedFamilyCharacterIds: string[];
  storyReferences: StoryReferencePayload[];
  newFamilySaves: NewFamilySaveRequest[];
  guardianConsentConfirmed: boolean;
  presetReference?: {
    id: string;
    label: string;
    prompt: string;
  };
  favoriteToy?: string;
  style: IllustrationStyle;
  ageGroup: AgeGroup;
  language: Language;
  pageCount: number;
  growthEnabled: boolean;
};

export type StoryCastFirstPersonOptions = {
  style: IllustrationStyle;
  ageGroup: AgeGroup;
  language: Language;
  pageCount: number;
  storyReferences: StoryReferencePayload[];
  favoriteToy?: string;
};

type CastSlot = {
  id: string;
  name: string;
  relation: string;
  kind: StoryEntityKind;
  isProtagonist: boolean;
  familyCharacterId: string;
  presetId: string;
  uploadStatus: "idle" | "analyzing" | "ready" | "error";
  uploadError: string;
  previewUrl: string;
  file?: File;
  referenceToken: string;
  appearancePrompt: string;
  description?: string;
  appearanceSummary: string;
  saveToFamily: boolean;
};

const MAX_SLOTS = 5;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const PRESET_CHARACTERS = [
  {
    id: "boy-sunshine",
    label: { zh: "阳光男孩", en: "Sunshine Boy" },
    image: "/characters/boy-sunshine.png",
    prompt:
      "A cheerful preschool-age boy in premium 3D cartoon style, tousled warm brown hair, large brown eyes, bright open smile, yellow shirt and blue denim overalls, soft rounded face, polished clay-like animation render.",
  },
  {
    id: "boy-forest",
    label: { zh: "森林男孩", en: "Forest Boy" },
    image: "/characters/boy-forest.png",
    prompt:
      "A calm preschool-age boy in premium 3D cartoon style, short dark brown hair, gentle green-brown eyes, soft smile, green shirt and muted green overalls, rounded child proportions, polished clay-like animation render.",
  },
  {
    id: "boy-dreamer",
    label: { zh: "梦境男孩", en: "Dreamer Boy" },
    image: "/characters/boy-dreamer.png",
    prompt:
      "A dreamy preschool-age boy in premium 3D cartoon style, short blue-black hair, big curious dark eyes, lavender blue shirt and purple overalls, thoughtful upward gaze, polished clay-like animation render.",
  },
  {
    id: "girl-starlight",
    label: { zh: "星光女孩", en: "Starlight Girl" },
    image: "/characters/girl-starlight.png",
    prompt:
      "A bright preschool-age girl in premium 3D cartoon style, warm brown bob haircut with a small pink hair clip, big brown eyes, joyful smile, pink shirt and blue denim overalls, polished clay-like animation render.",
  },
  {
    id: "girl-sprout",
    label: { zh: "花园女孩", en: "Garden Girl" },
    image: "/characters/girl-sprout.png",
    prompt:
      "A fresh preschool-age girl in premium 3D cartoon style, chestnut wavy hair with a small yellow flower clip, gentle smile, yellow shirt and green overalls, warm friendly expression, polished clay-like animation render.",
  },
  {
    id: "girl-moon",
    label: { zh: "月光女孩", en: "Moonlight Girl" },
    image: "/characters/girl-moon.png",
    prompt:
      "A quiet preschool-age girl in premium 3D cartoon style, dark violet-black hair tied in a side bun with a yellow star clip, purple eyes, lavender shirt and blue-purple overalls, thoughtful pose, polished clay-like animation render.",
  },
] as const;

const ZH_PROTAGONIST_RELATIONS = ["孩子", "我", "爸爸", "妈妈", "其他家人", "宠物"];
const EN_PROTAGONIST_RELATIONS = ["Child", "Me", "Parent", "Family", "Pet"];

const ZH_EXTRA_RELATIONS = [
  "爸爸",
  "妈妈",
  "爷爷",
  "奶奶",
  "外公",
  "外婆",
  "孩子",
  "哥哥",
  "姐姐",
  "弟弟",
  "妹妹",
  "其他家人",
  "宠物",
  "玩具",
  "物件",
  "场景",
];

const EN_EXTRA_RELATIONS = ["Parent", "Family", "Child", "Friend", "Pet", "Toy", "Object", "Scene"];

function relationToKind(relation: string): StoryEntityKind {
  const lower = relation.trim().toLowerCase();
  if (lower === "宠物" || lower === "pet") return "pet";
  if (lower === "场景" || lower === "scene") return "scene";
  if (lower === "玩具" || lower === "物件" || lower === "toy" || lower === "object") {
    return "object";
  }
  return "person";
}

function isRelationCompatibleWithChoice(
  relation: string,
  kind: StoryEntityKind,
  choice: CastFamilyChoice,
): boolean {
  if (kind === "object" || kind === "scene") return false;
  const choiceIsPet = choice.kind === "pet" || choice.relationship === "宠物";
  if (kind === "pet") return choiceIsPet;
  if (choiceIsPet) return false;
  if (isChildRelation(relation)) return isChildRelation(choice.relationship);
  return normalizeCharacterName(choice.relationship) === normalizeCharacterName(relation);
}

function findAutoChoiceForRelation(
  relation: string,
  kind: StoryEntityKind,
  currentName: string,
  choices: CastFamilyChoice[],
  usedOtherIds: Set<string>,
): CastFamilyChoice | undefined {
  if (kind === "object" || kind === "scene" || choices.length === 0) return undefined;
  const candidates = choices.filter(
    (choice) =>
      !usedOtherIds.has(choice.id) &&
      isRelationCompatibleWithChoice(relation, kind, choice),
  );
  if (candidates.length === 0) return undefined;
  const normalizedCurrent = normalizeCharacterName(currentName);
  if (normalizedCurrent) {
    const byName = candidates.find(
      (choice) => normalizeCharacterName(choice.display_name) === normalizedCurrent,
    );
    if (byName) return byName;
  }
  if (candidates.length === 1) return candidates[0];
  return undefined;
}

function getChoicePhotoPath(choice: CastFamilyChoice) {
  if (choice.cartoonize !== false && choice.canonical_photo_path) {
    return choice.canonical_photo_path;
  }
  return choice.source_photo_path || choice.canonical_photo_path || null;
}

function matchFamilyChoice(
  entity: ExtractedStoryEntity,
  choices: CastFamilyChoice[],
  usedIds: Set<string>,
): CastFamilyChoice | undefined {
  if (entity.kind === "object" || entity.kind === "scene" || choices.length === 0) return undefined;
  const targetName = normalizeCharacterName(entity.name);
  const exactMatches = choices.filter(
    (choice) =>
      !usedIds.has(choice.id) &&
      normalizeCharacterName(choice.display_name) === targetName,
  );
  if (exactMatches.length === 1) return exactMatches[0];

  const targetRel = normalizeCharacterName(entity.relation);
  if (targetRel && targetRel !== "孩子" && targetRel !== "child" && targetRel !== "其他家人") {
    const relMatches = choices.filter(
      (choice) =>
        !usedIds.has(choice.id) &&
        normalizeCharacterName(choice.relationship) === targetRel,
    );
    if (relMatches.length === 1) return relMatches[0];
  }
  return undefined;
}

function buildSlotsFromEntities(
  entities: ExtractedStoryEntity[],
  choices: CastFamilyChoice[],
  locale: "zh" | "en",
  preferChild = false,
): CastSlot[] {
  const list = orderStoryCast(entities, locale, preferChild);

  const usedIds = new Set<string>();
  return list.slice(0, MAX_SLOTS).map((entity, index) => {
    const matched = matchFamilyChoice(entity, choices, usedIds);
    if (matched) usedIds.add(matched.id);
    const relation = matched?.relationship || entity.relation;
    return {
      id: `ref-${index + 1}`,
      name: matched?.display_name || entity.name,
      relation,
      kind: matched ? (matched.kind === "pet" ? "pet" : "person") : entity.kind,
      isProtagonist: index === 0,
      familyCharacterId: matched?.id || "",
      presetId: "",
      uploadStatus: "idle",
      uploadError: "",
      previewUrl: "",
      referenceToken: "",
      appearancePrompt: "",
      appearanceSummary: "",
      saveToFamily: false,
    };
  });
}

export default function StoryCastDialog({
  idea,
  retryCast,
  locale,
  isLoggedIn,
  familyChoices,
  familyUrls,
  showGrowthOption,
  initialGrowthEnabled,
  initialStyle,
  initialAgeGroup,
  initialLanguage,
  initialPageCount = 8,
  adaptation,
  submitting,
  externalError,
  turnstilePending = false,
  onClearExternalError,
  onRetryTurnstile,
  onClose,
  onLoginClick,
  onUseFirstPerson,
  onConfirm,
}: {
  idea: string;
  retryCast?: ExtractedStoryEntity[];
  locale: "zh" | "en";
  isLoggedIn: boolean;
  familyChoices: CastFamilyChoice[];
  familyUrls: Record<string, string>;
  showGrowthOption: boolean;
  initialGrowthEnabled: boolean;
  initialStyle: IllustrationStyle;
  initialAgeGroup: AgeGroup;
  initialLanguage: Language;
  initialPageCount?: number;
  adaptation?: Adaptation;
  submitting: boolean;
  externalError?: string;
  turnstilePending?: boolean;
  onClearExternalError?: () => void;
  onRetryTurnstile?: () => void;
  onClose: () => void;
  onLoginClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onUseFirstPerson: (options: StoryCastFirstPersonOptions) => void;
  onConfirm: (result: StoryCastConfirmResult) => Promise<void> | void;
}) {
  const en = locale === "en";
  const t = (zh: string, english: string) => (en ? english : zh);

  // A library preset describes the source, not the child's name or cast.
  const defaultAdaptation = idea === adaptation?.defaultIdea;
  const [slots, setSlots] = useState<CastSlot[]>(() => {
    // Recover only typed names and roles. Never auto-attach a photo on retry.
    if (retryCast?.length) return buildSlotsFromEntities(retryCast, [], locale);
    if (!defaultAdaptation) {
      return buildSlotsFromEntities(extractStoryEntitiesLocally(idea, locale), familyChoices, locale, Boolean(adaptation));
    }
    const lead = familyChoices.find(c => c.id === adaptation?.savedLead);
    return buildSlotsFromEntities(lead ? [{
      name: lead.display_name,
      relation: lead.relationship,
      kind: lead.kind ?? "person",
      isProtagonist: true,
    }] : [], familyChoices, locale);
  });
  const [review, setReview] = useState<{ result: StoryCastConfirmResult; image?: string; description: string }>();
  const [previewing, setPreviewing] = useState(false);
  const busy = submitting || previewing;
  const [extracting, setExtracting] = useState(true);
  const [presetOpen, setPresetOpen] = useState(false);
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [growthEnabled, setGrowthEnabled] = useState(initialGrowthEnabled);
  const [style, setStyle] = useState<IllustrationStyle>(initialStyle);
  const [ageGroup, setAgeGroup] = useState<AgeGroup>(initialAgeGroup);
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [pageCount, setPageCount] = useState<number>(initialPageCount);
  const [localError, setLocalError] = useState("");
  const userTouchedRef = useRef(false);
  const nextSlotSeqRef = useRef(10);
  const { loginModal } = useAuth();
  const backdrop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = backdrop.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    // Safari can pan the visual viewport above the keyboard without resizing 100dvh.
    const sync = () => {
      element.style.setProperty("--cast-top", viewport.offsetTop + "px");
      element.style.setProperty("--cast-height", viewport.height + "px");
      element.toggleAttribute("data-compact", viewport.height < 480);
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, []);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  // Run lightweight AI entity extraction when dialog opens; fall back seamlessly.
  useEffect(() => {
    if (defaultAdaptation || retryCast?.length) {
      setExtracting(false);
      return;
    }
    let active = true;
    const controller = new AbortController();
    setExtracting(true);
    void fetch("/api/story-entities", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        idea,
        locale,
        knownCharacters: familyChoices.slice(0, 20).map((c) => ({
          name: c.display_name,
          relation: c.relationship,
          kind: c.kind === "pet" ? "pet" : "person",
        })),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { entities?: ExtractedStoryEntity[] } | null) => {
        if (!active || userTouchedRef.current) return;
        if (Array.isArray(data?.entities) && data.entities.length > 0) {
          setSlots(buildSlotsFromEntities(data.entities, familyChoices, locale, Boolean(adaptation)));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setExtracting(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idea, locale, defaultAdaptation, retryCast]);

  // Close on Escape unless submitting.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !loginModal.open && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, busy, loginModal.open]);

  function updateSlot(id: string, updater: (slot: CastSlot) => CastSlot) {
    userTouchedRef.current = true;
    setLocalError("");
    onClearExternalError?.();
    setSlots((current) => current.map((slot) => (slot.id === id ? updater(slot) : slot)));
  }

  function applyRelationChange(slotId: string, nextRelation: string) {
    userTouchedRef.current = true;
    setLocalError("");
    onClearExternalError?.();
    setSlots((current) => {
      const usedOtherIds = new Set(
        current
          .filter((item) => item.id !== slotId && item.familyCharacterId)
          .map((item) => item.familyCharacterId),
      );
      return current.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextKind = relationToKind(nextRelation);
        const existingChoice = slot.familyCharacterId
          ? familyChoices.find((choice) => choice.id === slot.familyCharacterId)
          : undefined;
        const stillCompatible =
          existingChoice &&
          isRelationCompatibleWithChoice(nextRelation, nextKind, existingChoice);
        if (stillCompatible) {
          return {
            ...slot,
            relation: nextRelation,
            kind: nextKind,
          };
        }

        // Current linked character no longer matches the newly selected role:
        // auto-link a matching family character (updating name & left avatar),
        // or clear the stale link so the old character's photo disappears immediately.
        const autoMatch = findAutoChoiceForRelation(
          nextRelation,
          nextKind,
          slot.name,
          familyChoices,
          usedOtherIds,
        );
        const shouldReplaceName =
          Boolean(autoMatch) &&
          (!slot.name.trim() ||
            (existingChoice &&
              normalizeCharacterName(slot.name) ===
                normalizeCharacterName(existingChoice.display_name)) ||
            normalizeCharacterName(slot.name) === normalizeCharacterName(slot.relation));
        return {
          ...slot,
          relation: nextRelation,
          kind: nextKind,
          familyCharacterId: autoMatch?.id || "",
          name: shouldReplaceName && autoMatch ? autoMatch.display_name : slot.name,
          presetId: autoMatch ? "" : slot.presetId,
        };
      });
    });
  }

  function addSlot(kind: StoryEntityKind) {
    if (slots.length >= MAX_SLOTS) return;
    userTouchedRef.current = true;
    nextSlotSeqRef.current += 1;
    const relation =
      kind === "pet"
        ? t("宠物", "Pet")
        : kind === "scene"
          ? t("场景", "Scene")
          : kind === "object"
            ? t("玩具", "Toy")
            : t("爸爸", "Parent");
    setSlots((current) => [
      ...current,
      {
        id: `ref-${nextSlotSeqRef.current}`,
        name: "",
        relation,
        kind,
        isProtagonist: false,
        familyCharacterId: "",
        presetId: "",
        uploadStatus: "idle",
        uploadError: "",
        previewUrl: "",
        referenceToken: "",
        appearancePrompt: "",
        appearanceSummary: "",
        saveToFamily: false,
      },
    ]);
  }

  function removeSlot(id: string) {
    userTouchedRef.current = true;
    setSlots((current) => {
      const target = current.find((slot) => slot.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return current.filter((slot) => slot.id !== id);
    });
  }

  async function handleUpload(slotId: string, kind: StoryEntityKind, file: File | undefined) {
    if (!file) return;
    userTouchedRef.current = true;
    setLocalError("");
    if (!ACCEPTED_IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES) {
      updateSlot(slotId, (slot) => ({
        ...slot,
        uploadStatus: "error",
        uploadError: t("请上传 8MB 内的 JPG、PNG 或 WebP 图片。", "Use JPG, PNG, or WebP under 8MB."),
      }));
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    previewUrlsRef.current.add(previewUrl);
    updateSlot(slotId, (slot) => {
      if (slot.previewUrl) {
        URL.revokeObjectURL(slot.previewUrl);
        previewUrlsRef.current.delete(slot.previewUrl);
      }
      return {
        ...slot,
        familyCharacterId: "",
        presetId: "",
        file,
        previewUrl,
        uploadStatus: "analyzing",
        uploadError: "",
        referenceToken: "",
        appearancePrompt: "",
        appearanceSummary: "",
      };
    });

    try {
      const compressed = await preparePrivateImage(file, { maxDimension: 1200, quality: 0.86 });
      const uploadFile = new File([compressed], "reference.webp", {
        type: compressed.type || "image/webp",
      });
      const formData = new FormData();
      formData.append("image", uploadFile);
      formData.append("locale", locale);
      formData.append("kind", kind);

      const response = await fetch("/api/character-recognition", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => null)) as {
        summary?: string;
        prompt?: string;
        referenceToken?: string;
        error?: string;
      } | null;
      if (!response.ok || !data?.referenceToken || !data.prompt) {
        throw new Error(
          data?.error || t("参考图识别失败，请换一张主体更清晰的照片。", "Could not recognize this photo."),
        );
      }
      updateSlot(slotId, (slot) => ({
        ...slot,
        uploadStatus: "ready",
        uploadError: "",
        referenceToken: data.referenceToken!,
        appearancePrompt: data.prompt!,
        appearanceSummary: data.summary || "",
      }));
    } catch (error) {
      updateSlot(slotId, (slot) => ({
        ...slot,
        uploadStatus: "error",
        uploadError:
          error instanceof Error ? error.message : t("参考图识别失败，请重试。", "Recognition failed."),
      }));
    }
  }

  function clearSlotUpload(slotId: string) {
    updateSlot(slotId, (slot) => {
      if (slot.previewUrl) {
        URL.revokeObjectURL(slot.previewUrl);
        previewUrlsRef.current.delete(slot.previewUrl);
      }
      return {
        ...slot,
        file: undefined,
        previewUrl: "",
        uploadStatus: "idle",
        uploadError: "",
        referenceToken: "",
        appearancePrompt: "",
        appearanceSummary: "",
        saveToFamily: false,
      };
    });
  }

  const protagonist = slots[0];
  const protagonistNeedsChildForGrowth =
    showGrowthOption &&
    growthEnabled &&
    Boolean(protagonist) &&
    !isChildRelation(protagonist.relation);
  const namedCount = slots.filter(slot => slot.name.trim()).length;
  const anyAnalyzing = slots.some((slot) => slot.uploadStatus === "analyzing");
  const needsGuardianConsent =
    isLoggedIn &&
    slots.some(
      (slot) =>
        slot.saveToFamily &&
        slot.kind === "person" &&
        Boolean(slot.file) &&
        !slot.familyCharacterId,
    );

  function handleUseFirstPerson() {
    if (submitting || anyAnalyzing) return;
    const storyReferences: StoryReferencePayload[] = [];
    let favoriteToy: string | undefined;
    for (const slot of slots) {
      if (slot.isProtagonist) continue;
      const name = slot.name.trim();
      if (!name) continue;
      if (slot.kind === "object" && !favoriteToy) {
        favoriteToy = name;
      }
      if (slot.referenceToken || slot.appearancePrompt) {
        storyReferences.push({
          id: slot.id,
          name,
          relation: slot.relation,
          kind: slot.kind,
          appearance: slot.appearancePrompt || undefined,
          storyReferenceToken: slot.referenceToken || undefined,
          isProtagonist: false,
        });
      }
    }
    onUseFirstPerson({
      style,
      ageGroup,
      language,
      pageCount,
      storyReferences,
      favoriteToy,
    });
  }

  async function handleSubmit() {
    if (busy || anyAnalyzing) return;
    if (review) {
      await onConfirm(review.result);
      return;
    }
    if (adaptation && protagonist?.uploadStatus === "error") {
      setLocalError(t("请重新上传主角参考图，或移除图片后继续。", "Retry the character upload or remove the photo."));
      return;
    }
    const protagonistName = protagonist?.name.trim() || "";
    if (!protagonistName) {
      setLocalError(t("请先填写故事主角的名字。", "Please enter the main character's name."));
      return;
    }
    if (protagonistNeedsChildForGrowth) {
      setLocalError(
        t(
          "保存为成长记录时，主角身份需要是「孩子」；可直接切换为孩子，或关闭成长记录仅生成绘本。",
          "Moments require a Child protagonist. Switch the main role to Child, or turn off Moments to create a storybook only.",
        ),
      );
      return;
    }
    if (needsGuardianConsent && !guardianConsent) {
      setLocalError(
        t(
          "保存人物照片到家庭角色库前，请先勾选监护人 / 本人授权确认。",
          "Please confirm guardian/subject consent before saving a person's photo.",
        ),
      );
      return;
    }
    if (turnstilePending) {
      onRetryTurnstile?.();
      setLocalError(
        t(
          "安全验证正在自动刷新，请等待 1–2 秒后重试；若仍未通过可关闭弹窗完成验证。",
          "Refreshing security verification—please tap Confirm again in 1–2 seconds, or close this dialog to verify.",
        ),
      );
      return;
    }

    const selectedFamilyCharacterIds: string[] = [];
    const storyReferences: StoryReferencePayload[] = [];
    const newFamilySaves: NewFamilySaveRequest[] = [];
    let favoriteToy: string | undefined;

    for (const slot of slots) {
      const name = slot.name.trim();
      if (!name) continue;
      if (slot.familyCharacterId) {
        if (!selectedFamilyCharacterIds.includes(slot.familyCharacterId)) {
          selectedFamilyCharacterIds.push(slot.familyCharacterId);
        }
        continue;
      }
      if (isLoggedIn && slot.saveToFamily && slot.file && slot.kind !== "object" && slot.kind !== "scene") {
        newFamilySaves.push({
          slotId: slot.id,
          name,
          relation: slot.relation,
          kind: slot.kind,
          file: slot.file,
          isProtagonist: slot.isProtagonist,
        });
      }
      if (slot.kind === "object" && !favoriteToy) {
        favoriteToy = name;
      }
      // Pass temporary references (and named companions/pets/toys) to storyReferences.
      if (slot.referenceToken || !slot.isProtagonist || slot.appearancePrompt) {
        storyReferences.push({
          id: slot.id,
          name,
          relation: slot.relation,
          kind: slot.kind,
          appearance: slot.appearancePrompt || undefined,
          storyReferenceToken: slot.referenceToken || undefined,
          isProtagonist: slot.isProtagonist,
        });
      }
    }

    const preset =
      !protagonist.familyCharacterId && !protagonist.referenceToken && protagonist.presetId
        ? PRESET_CHARACTERS.find((item) => item.id === protagonist.presetId)
        : undefined;

    const result: StoryCastConfirmResult = {
      retryCast: slots.map(({ name, relation, kind, isProtagonist }) => ({
        name, relation, kind, isProtagonist,
      })),
      protagonistName,
      protagonistFamilyCharacterId: protagonist.familyCharacterId || undefined,
      selectedFamilyCharacterIds,
      storyReferences,
      newFamilySaves,
      guardianConsentConfirmed: guardianConsent,
      presetReference: preset
        ? { id: preset.id, label: preset.label[locale], prompt: preset.prompt }
        : undefined,
      favoriteToy,
      style,
      ageGroup,
      language,
      pageCount,
      growthEnabled,
    };
    if (!adaptation) {
      await onConfirm(result);
      return;
    }

    userTouchedRef.current = true;
    setLocalError("");
    const saved = familyChoices.find(c => c.id === protagonist.familyCharacterId);
    const relationship = saved?.relationship || protagonist.relation;
    const appearance = (preset?.prompt || protagonist.description?.trim() || protagonist.appearancePrompt ||
      saved?.description?.trim() ||
      getDefaultFamilyCharacterAppearance(protagonistName, relationship, ageGroup)).slice(0, 1200);
    try {
      setPreviewing(true);
      const preview = saved && getChoicePhotoPath(saved)
        ? await adaptation.previewSavedCharacter(saved.id, appearance, style)
        : undefined;
      result.confirmedAppearance = {
        relationship,
        appearance,
        referenceType: preview?.referenceType || (protagonist.referenceToken ? "source" : "text"),
        storyReferenceToken: preview?.storyReferenceToken,
      };
      setReview({
        result,
        image: preview?.imageUrl || protagonist.previewUrl || preset?.image,
        description: preset?.label[locale] || protagonist.description?.trim() ||
          protagonist.appearanceSummary || appearance,
      });
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : t("主角预览失败，请重试。", "Please retry the preview."));
    } finally {
      setPreviewing(false);
    }
  }

  const styleLabels: Record<IllustrationStyle, string> = {
    watercolor: t("水彩柔和", "Watercolor"),
    cartoon: t("卡通活泼", "Cartoon"),
    fairytale: t("童话梦境", "Fairytale"),
  };
  const languageLabels: Record<Language, string> = {
    "zh-en": t("中英双语", "ZH + EN"),
    "en-zh": t("英中双语", "EN + ZH"),
    zh: t("纯中文", "Chinese"),
    en: t("纯英文", "English"),
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={backdrop}
      className={styles.backdrop}
      aria-hidden={loginModal.open || undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="story-cast-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className={styles.dialog}>
        <header className={styles.header}>
          <div>
            <p className={styles.kicker}>{adaptation ? t(`《${adaptation.title}》新编`, adaptation.title) : "STORY CAST & REFERENCES"}</p>
            <h2 id="story-cast-title">
              {review ? t("确认孩子在这个故事里的形象", "Confirm the main character")
                : t("确认出场角色与参考图", "Confirm cast & references")}
            </h2>
            <p className={styles.subtitle}>
              {adaptation
                ? review ? t("核对主角和故事想法，确认后开始创作。", "Check the character and idea before creating.")
                : t(`沿用原书的 ${pageCount} 页故事结构，适合 ${ageGroup} 岁。可选画风和语言。`,
                    `Based on the original ${pageCount} pages for ages ${ageGroup}. Choose a style and language.`)
                : t(
                "已从一句话识别出场人物与物件；有参考图的可直接配图，没传图也会由 AI 自动绘制。",
                "We detected characters and props from your idea. Attach optional photos for visual consistency.",
              )}
            </p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            disabled={busy}
            onClick={onClose}
            aria-label={t("关闭", "Close")}
          >
            <X size={18} />
          </button>
        </header>

        {review ? (
          <div className={styles.body} aria-live="polite">
            {review.image && <img className={styles.reviewImage} src={review.image} alt={review.result.protagonistName} />}
            <strong>{review.result.protagonistName} · {styleLabels[style]} · {pageCount} {t("页", "pages")} · {languageLabels[language]}</strong>
            <p className={styles.subtitle}>{review.description}</p>
            <div className={styles.ideaQuote}>{idea}</div>
          </div>
        ) : (
        <div className={styles.body} inert={previewing} aria-busy={previewing}>
          <div className={styles.ideaQuote}>
            <span>“{idea}”</span>
            {extracting ? (
              <span className={styles.aiBadge}>
                <SpinnerGap className={styles.spin} size={14} />
                {t("识别角色中…", "Detecting…")}
              </span>
            ) : (
              <span className={styles.aiBadge}>
                <Sparkle weight="fill" size={13} />
                {namedCount ? t(`已识别 ${namedCount} 项`, `${namedCount} found`) : t("请填写主角", "Add a name")}
              </span>
            )}
          </div>

          <div className={styles.list}>
            {slots.map((slot) => {
              const linkedChoice = slot.familyCharacterId
                ? familyChoices.find((c) => c.id === slot.familyCharacterId)
                : undefined;
              const linkedPath = linkedChoice ? getChoicePhotoPath(linkedChoice) : null;
              const linkedImgUrl = linkedPath ? familyUrls[linkedPath] : "";
              const preset = slot.presetId
                ? PRESET_CHARACTERS.find((p) => p.id === slot.presetId)
                : undefined;
              const thumbUrl = slot.previewUrl || linkedImgUrl || preset?.image || "";
              const relationOptions = slot.isProtagonist
                ? en
                  ? EN_PROTAGONIST_RELATIONS
                  : ZH_PROTAGONIST_RELATIONS
                : en
                  ? EN_EXTRA_RELATIONS
                  : ZH_EXTRA_RELATIONS;
              const normalizedRelations = relationOptions.includes(slot.relation)
                ? relationOptions
                : [slot.relation, ...relationOptions];
              const compatibleChoices = familyChoices.filter((choice) =>
                slot.kind === "pet"
                  ? choice.kind === "pet" || choice.relationship === "宠物"
                  : choice.kind !== "pet",
              );

              return (
                <div
                  key={slot.id}
                  className={styles.card}
                  data-protagonist={slot.isProtagonist}
                >
                  <div className={styles.cardTop}>
                    <label
                      className={styles.thumb}
                      data-has-image={Boolean(thumbUrl)}
                      title={t("点击上传参考图", "Upload reference photo")}
                    >
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        style={{ display: "none" }}
                        disabled={submitting || slot.uploadStatus === "analyzing"}
                        onChange={(event) => {
                          const f = event.target.files?.[0];
                          event.target.value = "";
                          void handleUpload(slot.id, slot.kind, f);
                        }}
                      />
                      {slot.uploadStatus === "analyzing" ? (
                        <SpinnerGap className={styles.spin} size={20} />
                      ) : thumbUrl ? (
                        <img src={thumbUrl} alt={slot.name || ""} />
                      ) : slot.kind === "pet" ? (
                        <PawPrint size={20} />
                      ) : slot.kind === "scene" ? (
                        <ImageSquare size={20} />
                      ) : slot.kind === "object" ? (
                        <Cube size={20} />
                      ) : (
                        <User size={20} />
                      )}
                      {slot.isProtagonist ? (
                        <span className={styles.thumbTag}>{t("主角", "Main")}</span>
                      ) : null}
                    </label>

                    <input
                      type="text"
                      className={styles.input}
                      maxLength={slot.isProtagonist ? 20 : 24}
                      value={slot.name}
                      disabled={submitting}
                      placeholder={
                        slot.kind === "pet"
                          ? t("宠物名字，如：豆豆、小柴犬", "Pet name")
                          : slot.kind === "scene"
                            ? t("场景名称，如：家里客厅、小区公园", "Scene name, e.g. Living room")
                            : slot.kind === "object"
                              ? t("玩具/物件名，如：蓝色小恐龙", "Toy or object name")
                              : slot.isProtagonist
                                ? t("主角名字，如：童童", "Main character name")
                                : t("人物称呼，如：爸爸、妈妈", "Character name")
                      }
                      onChange={(event) => {
                        const nextName = event.target.value;
                        const normalizedNext = normalizeCharacterName(nextName);
                        updateSlot(slot.id, (current) => {
                          const existingChoice = current.familyCharacterId
                            ? familyChoices.find((c) => c.id === current.familyCharacterId)
                            : undefined;
                          const stillMatchesExisting =
                            existingChoice &&
                            normalizeCharacterName(existingChoice.display_name) === normalizedNext;
                          const exactMatch =
                            !stillMatchesExisting &&
                            normalizedNext &&
                            current.kind !== "object" &&
                            current.kind !== "scene"
                              ? familyChoices.find(
                                  (c) =>
                                    normalizeCharacterName(c.display_name) === normalizedNext &&
                                    ((current.kind === "pet") ===
                                      (c.kind === "pet" || c.relationship === "宠物")),
                                )
                              : undefined;
                          return {
                            ...current,
                            name: nextName,
                            familyCharacterId: stillMatchesExisting
                              ? current.familyCharacterId
                              : exactMatch?.id || "",
                            relation: exactMatch ? exactMatch.relationship : current.relation,
                          };
                        });
                      }}
                    />

                    <select
                      className={styles.select}
                      value={slot.relation}
                      disabled={submitting}
                      aria-label={t("角色类型", "Role")}
                      onChange={(event) =>
                        applyRelationChange(slot.id, event.target.value)
                      }
                    >
                      {normalizedRelations.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                    </select>

                    {!slot.isProtagonist ? (
                      <button
                        type="button"
                        className={styles.removeBtn}
                        disabled={submitting}
                        onClick={() => removeSlot(slot.id)}
                        aria-label={t("移除此项", "Remove")}
                      >
                        <X size={15} />
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>

                  <div className={styles.cardBottom}>
                    {isLoggedIn && slot.kind !== "object" && slot.kind !== "scene" && compatibleChoices.length > 0 && (
                      <select
                        className={`${styles.select} ${styles.familySelect}`}
                        value={slot.familyCharacterId}
                        disabled={submitting}
                        aria-label={t("选择家庭角色库", "Select saved family character")}
                        onChange={(event) => {
                          const nextId = event.target.value;
                          const picked = familyChoices.find((c) => c.id === nextId);
                          updateSlot(slot.id, (current) => ({
                            ...current,
                            familyCharacterId: nextId,
                            description: undefined,
                            name: picked ? picked.display_name : current.name,
                            relation: picked ? picked.relationship : current.relation,
                            presetId: nextId ? "" : current.presetId,
                            ...(nextId
                              ? {
                                  file: undefined,
                                  previewUrl: "",
                                  appearancePrompt: "",
                                  appearanceSummary: "",
                                  referenceToken: "",
                                  uploadStatus: "idle" as const,
                                  uploadError: "",
                                  saveToFamily: false,
                                }
                              : {}),
                          }));
                        }}
                      >
                        <option value="">
                          {t("不使用家庭库（临时/手动）", "No saved character")}
                        </option>
                        {compatibleChoices.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.display_name}（{choice.relationship}
                            {getChoicePhotoPath(choice) ? t(" · 有参考图", " · Photo") : ""}）
                          </option>
                        ))}
                      </select>
                    )}

                    <label className={styles.uploadBtn}>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={submitting || slot.uploadStatus === "analyzing"}
                        onChange={(event) => {
                          const f = event.target.files?.[0];
                          event.target.value = "";
                          void handleUpload(slot.id, slot.kind, f);
                        }}
                      />
                      {slot.uploadStatus === "analyzing" ? (
                        <><SpinnerGap className={styles.spin} size={13} />{t("识别外观中…", "Analyzing…")}</>
                      ) : (
                        <>
                          <UploadSimple size={13} />
                          {slot.previewUrl
                            ? t("换参考图", "Replace photo")
                            : t("上传参考图", "Upload photo")}
                        </>
                      )}
                    </label>

                    {slot.isProtagonist && !slot.familyCharacterId && !slot.previewUrl && (
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        aria-expanded={presetOpen}
                        onClick={() => setPresetOpen((v) => !v)}
                      >
                        {preset
                          ? `${t("预设", "Preset")}：${preset.label[locale]}`
                          : t("选预设形象", "Preset look")}
                        <CaretDown size={12} />
                      </button>
                    )}

                    {slot.uploadStatus === "ready" && (
                      <>
                        <span className={styles.statusPill}>
                          <CheckCircle weight="fill" size={14} />
                          {t("已就绪", "Ready")}
                        </span>
                        <button
                          type="button"
                          className={styles.clearPhotoBtn}
                          onClick={() => clearSlotUpload(slot.id)}
                        >
                          {t("移除图片", "Remove")}
                        </button>
                      </>
                    )}

                    {isLoggedIn &&
                      slot.uploadStatus === "ready" &&
                      slot.kind !== "object" &&
                      slot.kind !== "scene" &&
                      !slot.familyCharacterId && (
                        <label className={styles.saveInline}>
                          <input
                            type="checkbox"
                            checked={slot.saveToFamily}
                            onChange={(event) =>
                              updateSlot(slot.id, (current) => ({
                                ...current,
                                saveToFamily: event.target.checked,
                              }))
                            }
                          />
                          <span>{t("存到家庭角色库", "Save to Family")}</span>
                        </label>
                      )}
                  </div>

                  {adaptation && slot.isProtagonist && !slot.presetId && (
                    <input
                      className={styles.input}
                      aria-label={t("主角外观（选填）", "Character appearance (optional)")}
                      placeholder={t("外观选填，例如短发、圆眼镜、黄外套", "Optional details, e.g. short hair and round glasses")}
                      maxLength={1200}
                      value={slot.description ?? ""}
                      onChange={event => {
                        const description = event.target.value;
                        updateSlot(slot.id, current => ({ ...current, description }));
                      }}
                    />
                  )}
                  {slot.uploadError ? (
                    <p className={styles.slotError} role="alert">
                      {slot.uploadError}
                      {slot.uploadStatus === "error" && (
                        <button type="button" className={styles.clearPhotoBtn} onClick={() => clearSlotUpload(slot.id)}>
                          {t("移除图片", "Remove")}
                        </button>
                      )}
                    </p>
                  ) : null}

                  {slot.isProtagonist &&
                    presetOpen &&
                    !slot.familyCharacterId &&
                    !slot.previewUrl && (
                      <div className={styles.presetRow}>
                        {PRESET_CHARACTERS.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={styles.presetBtn}
                            aria-pressed={slot.presetId === item.id}
                            onClick={() => {
                              updateSlot(slot.id, (current) => ({
                                ...current,
                                presetId: current.presetId === item.id ? "" : item.id,
                              }));
                              setPresetOpen(false);
                            }}
                          >
                            <img src={item.image} alt={item.label[locale]} />
                            <span>{item.label[locale]}</span>
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              );
            })}
          </div>

          {slots.length < MAX_SLOTS && (
            <div className={styles.addBar}>
              <button type="button" className={styles.addBtn} onClick={() => addSlot("person")}>
                <Plus size={13} />{t("添加人物", "Add person")}
              </button>
              <button type="button" className={styles.addBtn} onClick={() => addSlot("pet")}>
                <PawPrint size={13} />{t("添加宠物", "Add pet")}
              </button>
              <button type="button" className={styles.addBtn} onClick={() => addSlot("object")}>
                <Cube size={13} />{t("添加玩具 / 物件", "Add toy / prop")}
              </button>
              <button type="button" className={styles.addBtn} onClick={() => addSlot("scene")}>
                <ImageSquare size={13} />{t("添加场景", "Add scene")}
              </button>
            </div>
          )}

          {needsGuardianConsent && (
            <label className={styles.consentBox}>
              <input
                type="checkbox"
                checked={guardianConsent}
                onChange={(event) => setGuardianConsent(event.target.checked)}
              />
              <span>
                {t(
                  "我确认自己是照片中的本人或其监护人，已获得明确授权，同意将照片保存到私密家庭角色库用于生成绘本。",
                  "I confirm I am the person shown or their guardian and consent to saving this photo privately for storybook generation.",
                )}
              </span>
            </label>
          )}

          {!isLoggedIn && (
            <div className={styles.loginTip}>
              <span>
                {t(
                  "未登录也可直接上传临时参考图（仅本次生图）；登录后可复用家庭角色库。",
                  "Upload temporary photos without signing in, or sign in to reuse saved family characters.",
                )}
              </span>
              <Link href="/login" onClick={onLoginClick}>
                {t("前往登录 →", "Sign in →")}
              </Link>
            </div>
          )}

          <details className={styles.moreSettings}>
            <summary>
              <span>{t("更多设定", "More settings")}</span>
              <span className={styles.moreSummaryMeta}>
                {styleLabels[style]} · {pageCount}{t(" 页", "p")} · {ageGroup}
                {t(" 岁", " yrs")} · {languageLabels[language]}
              </span>
              <CaretDown size={13} />
            </summary>
            <div className={styles.moreGrid}>
              <label className={styles.moreField}>
                <span>{t("插画风格", "Style")}</span>
                <select
                  className={styles.select}
                  value={style}
                  disabled={submitting}
                  onChange={(event) => setStyle(event.target.value as IllustrationStyle)}
                >
                  <option value="watercolor">{t("水彩柔和", "Soft Watercolor")}</option>
                  <option value="cartoon">{t("卡通活泼", "Playful Cartoon")}</option>
                  <option value="fairytale">{t("童话梦境", "Fairytale Dream")}</option>
                </select>
              </label>
              <label className={styles.moreField}>
                <span>{adaptation ? t("原书页数", "Original length") : t("故事页数（最多 20 页）", "Pages (max 20)")}</span>
                <select
                  className={styles.select}
                  value={pageCount}
                  disabled={submitting || Boolean(adaptation)}
                  onChange={(event) => setPageCount(Number(event.target.value))}
                >
                  {(adaptation ? [pageCount] : [4, 6, 8, 10, 12, 16, 20]).map((count) => (
                    <option key={count} value={count}>
                      {count === 8
                        ? t(`${count} 页（推荐）`, `${count} pages (Default)`)
                        : t(`${count} 页`, `${count} pages`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.moreField}>
                <span>{t("年龄段", "Age group")}</span>
                <select
                  className={styles.select}
                  value={ageGroup}
                  disabled={submitting || Boolean(adaptation)}
                  onChange={(event) => setAgeGroup(event.target.value as AgeGroup)}
                >
                  <option value="2-3">2–3 {t("岁", "yrs")}</option>
                  <option value="4-5">4–5 {t("岁", "yrs")}</option>
                  <option value="6-8">6–8 {t("岁", "yrs")}</option>
                </select>
              </label>
              <label className={styles.moreField}>
                <span>{t("语言模式", "Language")}</span>
                <select
                  className={styles.select}
                  value={language}
                  disabled={submitting}
                  onChange={(event) => setLanguage(event.target.value as Language)}
                >
                  <option value="zh-en">{t("中文为主 + 英文", "Chinese + English")}</option>
                  <option value="en-zh">{t("英文为主 + 中文", "English + Chinese")}</option>
                  <option value="zh">{t("纯中文", "Chinese only")}</option>
                  <option value="en">{t("纯英文", "English only")}</option>
                </select>
              </label>
            </div>
          </details>

          {showGrowthOption && (
            <div className={styles.growthRow}>
              <div>
                <strong>
                  {t(
                    "同时生成绘本并保存为成长记录（默认开启）",
                    "Create the book and save as a Moment (on by default)",
                  )}
                </strong>
                <span>
                  {growthEnabled
                    ? t(
                        "故事想法会作为家长确认的事实，登录后成长记录随账号同步。",
                        "Your idea becomes a parent-confirmed fact and syncs when signed in.",
                      )
                    : t(
                        "已关闭：仅生成纯绘本，不保存成长记录。",
                        "Off: create the storybook without saving a Moment.",
                      )}
                </span>
                <Link href="/child-family-data">{t("了解数据边界", "Data details")}</Link>
              </div>
              <button
                type="button"
                role="switch"
                className={styles.switch}
                aria-checked={growthEnabled}
                aria-label={t("同时生成绘本并保存为成长记录", "Save as a Moment")}
                onClick={() => {
                  setLocalError("");
                  onClearExternalError?.();
                  setGrowthEnabled((v) => !v);
                }}
              >
                <span aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        )}

        {localError || externalError ? (
          <div className={styles.errorDock} role="alert">
            <div className={styles.errorBanner}>
              <WarningCircle size={17} weight="fill" className={styles.errorIcon} aria-hidden="true" />
              <span>{localError || externalError}</span>
            </div>
            {protagonistNeedsChildForGrowth && protagonist ? (
              <div className={styles.errorQuickActions}>
                <button
                  type="button"
                  className={styles.errorQuickBtn}
                  onClick={() =>
                    applyRelationChange(protagonist.id, en ? "Child" : "孩子")
                  }
                >
                  {t("将主角设为孩子", "Set main role to Child")}
                </button>
                <button
                  type="button"
                  className={styles.errorQuickBtnGhost}
                  onClick={() => {
                    setGrowthEnabled(false);
                    setLocalError("");
                    onClearExternalError?.();
                  }}
                >
                  {t("仅生成绘本（不存成长）", "Storybook only")}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <footer className={styles.footer}>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={busy || anyAnalyzing}
            onClick={() => {
              if (review) {
                setReview(undefined);
                setLocalError("");
                onClearExternalError?.();
              } else if (adaptation) {
                onClose();
              } else handleUseFirstPerson();
            }}
          >
            {review ? t("返回调整", "Edit cast") : adaptation ? t("修改想法", "Edit idea") : t("改用“我”来讲", "Tell it as “I”")}
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={busy || anyAnalyzing || !protagonist?.name.trim()}
            onClick={() => void handleSubmit()}
          >
            {previewing ? (
              <><SpinnerGap className={styles.spin} size={16} />{t("正在准备形象…", "Preparing…")}</>
            ) : submitting ? (
              <><SpinnerGap className={styles.spin} size={16} />{t("正在生成…", "Creating…")}</>
            ) : anyAnalyzing ? (
              <><SpinnerGap className={styles.spin} size={16} />{t("参考图识别中…", "Analyzing photo…")}</>
            ) : (
              review ? t("确认并生成专属版", "Create my edition")
                : adaptation ? t("确认主角", "Review character")
                : t("确认并开始生成", "Confirm & create")
            )}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
