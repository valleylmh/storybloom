"use client";

import { startGenerationClick } from "@/lib/story-generation-analytics";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DeviceMobile,
  Gift,
  MagicWand,
  ShieldCheck,
} from "@phosphor-icons/react";
import {
  analyzeStoryProtagonist,
  matchStoryProtagonist,
  normalizeCharacterName,
} from "@/lib/story-input";
import {
  blobToDataUrl,
  imageUrlToDataUrl,
  isSupportedPrivateImage,
  preparePrivateImage,
} from "@/lib/client-images";
import {
  getGrowthAssetMetadataFromBlob,
  normalizeAndDedupeGrowthAssets,
  sumGrowthAssetDataUrlBytes,
} from "@/lib/growth-asset-metadata";
import {
  assessGrowthStorageCapacity,
  estimateGrowthPhotoWriteBytes,
  estimateGrowthStorageCapacity,
  formatGrowthStorageBytes,
  type GrowthStorageCapacitySnapshot,
} from "@/lib/growth-storage-capacity";
import {
  isValidGrowthDate,
  MAX_GROWTH_CONFIRMATION_LENGTH,
  type GrowthRecordDraft,
  type GrowthRecordPhoto,
} from "@/lib/growth-records";
import type {
  AgeGroup,
  GrowthStoryTreatment,
  IllustrationStyle,
  LibraryStorySpec,
  PersonalizationAnchorConfirmation,
  PersonalizationDraft,
} from "@/types";
import type { GrowthVersionCreationPreset } from "@/lib/growth-version-creation";
import { openLoginModalFromLink } from "@/components/auth/AuthProvider";
import { useAuth } from "@/hooks/useAuth";
import { isFamilyVoiceCloningEnabled } from "@/lib/family-voice";
import HomeStoryStarters from "@/components/home/HomeStoryStarters";
import StoryCastDialog, {
  type StoryCastConfirmResult,
} from "@/components/book/StoryCastDialog";
import { HOME_STORY_STARTER_GROUPS } from "@/lib/home-story-starters";
import { recordGuardianConsent } from "@/lib/auth/guardian-consent";
import {
  dedupeFamilyCharacters,
  findReusableFamilyCharacter,
} from "@/lib/family-character-dedupe";
import {
  createFamilyPhotoUrls,
  ensureFamilyProfile,
  listFamilyCharacters,
  uploadFamilyPhoto,
  upsertFamilyCharacter,
} from "@/lib/repositories/family-character-repository";
import {
  createPersonalizationDraft,
  getLatestPersonalizationDraft,
  updatePersonalizationDraft,
} from "@/lib/personalization-drafts";
import { getStoryContinuationDraft } from "@/lib/story-continuation-drafts";
import { readStoryCreationParameters } from "@/lib/story-creation-url";
import {
  normalizeFamilyCharacterAppearance,
} from "@/lib/family-character-identity";

type AppLocale = "zh" | "en";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          size?: "flexible" | "compact";
          appearance?: "interaction-only" | "always";
          language?: string;
          callback: (token: string) => void;
          "expired-callback": () => void;
          "error-callback": () => void;
        }
      ) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId: string) => void;
    };
  }
}

// Kept in React state for one return to the form, separate from the request.
export type StoryRetryDraft = {
  idea: string;
  growthEnabled: boolean;
  settings?: Pick<StoryCastConfirmResult, "retryCast" | "style" | "ageGroup" | "language" | "pageCount">;
  reselectImages?: boolean;
};

interface Props {
  locale: AppLocale;
  initialRetryDraft?: StoryRetryDraft;
  freeGenerationLimit: number;
  remainingFreeGenerations: number;
  initialGrowthEnabled?: boolean;
  initialGrowthVersion?: GrowthVersionCreationPreset;
  homeHero?: boolean;
  sourceBookId?: string;
  onSubmit: (data: Record<string, unknown>, generationId?: string, retry?: StoryRetryDraft) => Promise<void> | void;
}

type FamilyChoice = {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description: string | null;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  cartoonize: boolean;
  canonical_generation_count: number;
  status: string;
  sort_order: number;
};

type LibraryPersonalizationContext = {
  storySpec: LibraryStorySpec;
  suggestedPrompt: string;
  coverUrl?: string;
};

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const DAILY_IDEA_QUERY_KEY = "idea";
const CONTINUATION_QUERY_KEY = "continue";
const PENDING_IDENTITY_KEY = "storybloom:minimal-identity-draft";
const GROWTH_PREFERENCES_KEY = "storybloom.growthStoryPreferences";

type GrowthPreferences = {
  readingStage: AgeGroup;
  storyTreatment: GrowthStoryTreatment;
  illustrationStyle?: IllustrationStyle;
};

function getDefaultGrowthPreferences(): GrowthPreferences {
  return {
    readingStage: "4-5",
    storyTreatment: "documentary",
    illustrationStyle: "watercolor",
  };
}

function isGrowthPreferences(value: unknown): value is GrowthPreferences {
  if (!value || typeof value !== "object") return false;
  const preferences = value as Partial<GrowthPreferences>;
  return (
    (preferences.readingStage === "2-3" ||
      preferences.readingStage === "4-5" ||
      preferences.readingStage === "6-8") &&
    (preferences.storyTreatment === "documentary" ||
      preferences.storyTreatment === "warm-imagination" ||
      preferences.storyTreatment === "fairytale") &&
    (preferences.illustrationStyle === undefined ||
      preferences.illustrationStyle === "watercolor" ||
      preferences.illustrationStyle === "cartoon" ||
      preferences.illustrationStyle === "fairytale")
  );
}

function getLocalDateValue() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function isChildRelationship(relationship: string) {
  return relationship === "孩子" || relationship === "Child";
}

function getFamilyChoicePhotoPath(choice: FamilyChoice) {
  return choice.cartoonize === false
    ? choice.source_photo_path || choice.canonical_photo_path
    : choice.canonical_photo_path || choice.source_photo_path;
}

async function fetchFamilyChoices(
  client: SupabaseClient,
  userId: string,
) {
  const choices = dedupeFamilyCharacters(
    await listFamilyCharacters<FamilyChoice>(client, { userId }),
  ).map((choice) => ({
    ...choice,
    description: choice.description ? normalizeFamilyCharacterAppearance({
      name: choice.display_name, relation: choice.relationship, appearance: choice.description,
    }) : choice.description,
  }));
  const paths = choices
    .map(getFamilyChoicePhotoPath)
    .filter(Boolean) as string[];
  const urls = await createFamilyPhotoUrls(client, paths);
  return { choices, urls };
}

const COPY = {
  zh: {
    prompts: [
      "一句话，一个绘本",
      "一天，一个绘本",
      "一个场景，一个绘本",
      "一个名字，一场冒险",
      "一件小事，一份童年纪念",
    ],
    title: "今天，想讲什么故事？",
    placeholder: "例如：小满第一次独自睡觉，月亮悄悄来陪她",
    growthPlaceholder: "例如：周六，小满第一次自己骑车，爸爸在旁边陪着她",
    action: "生成绘本",
    generating: "正在种下故事…",
    hint: (remaining: number, limit: number) => `今日剩余 ${remaining} / ${limit} 本`,
    empty: "先写下一句话",
    verify: "完成人机验证后即可生成",
    emailPlaceholder: "你的邮箱",
    subscribe: "订阅每日绘本灵感",
    subscribeShort: "每日灵感",
    subscribing: "正在发送确认邮件…",
    subscribed: "确认邮件已发送，请到邮箱完成订阅。",
    alreadySubscribed: "这个邮箱已经订阅。",
    subscribeError: "暂时无法订阅，请稍后再试。",
    privacy: "仅发送绘本灵感与重要更新，可随时退订。",
    familyTitle: "这次谁来当主角？",
    familyTool: "故事主角",
    familyEmpty: "添加孩子和家人的形象，让故事真正属于你们",
    familyManage: "管理家庭角色",
    familySelected: (count: number) => `已选择 ${count} 位角色`,
    growthTool: "成长记录",
    growthPageTitle: "把今天的小成长，写进故事里",
    growthTitle: "把这件小事放进孩子的成长书架",
    growthHint: "文字、现场照片和生成后的绘本场景会一起保存在本机。",
    growthEnable: "同时生成绘本并保存为成长记录（默认开启）",
    growthChild: "记录主角",
    growthChildPending: "生成时确认孩子姓名",
    growthPhotos: "成长现场照片",
    growthPhotoHint: "可选，最多 4 张。照片只用于记录，不会发送给模型。",
    growthPhotoAction: "添加照片",
    growthPhotoProcessing: "正在处理照片…",
    growthPhotoInvalid: "请选择 8MB 内的 JPG、PNG 或 WebP 图片，最多 4 张。",
    growthPhotoDuplicate: (count: number) => `已跳过 ${count} 张内容相同的重复照片。`,
    growthPhotoQuota: "当前浏览器为本站保留的空间不足，无法再加入这些照片。请先到成长时间轴删除部分现场照片或时刻。",
    growthCapacityUnavailable: "浏览器未提供容量估算；保存时仍会进行实际检查。",
    growthCapacity: (usage: string, quota: string, planned: string) =>
      `本站本机空间已用 ${usage} / ${quota}；本次照片预计新增 ${planned}。`,
    growthCapacityWarning: "本机空间接近上限，建议先删除不再需要的现场照片或成长时刻。",
    growthDate: "发生时间",
    growthNote: "家长备注（选填）",
    growthNotePlaceholder: "例如：他收好以后特别骄傲",
    growthReadingStage: "阅读阶段",
    growthReadingOptions: {
      "2-3": "2–3 岁 · 简短重复",
      "4-5": "4–5 岁 · 清楚连贯",
      "6-8": "6–8 岁 · 更丰富表达",
    },
    growthStyle: "本版本插画风格",
    growthStyleOptions: {
      watercolor: "柔和水彩",
      cartoon: "明快卡通",
      fairytale: "童话绘本",
    },
    growthVersionTitle: (count: number) =>
      count > 0 ? `为这个成长时刻创作第 ${count + 1} 个版本` : "为这个成长时刻创作第一本绘本",
    growthVersionHint: "真实日期、事实、备注和现场照片保持不变；这里只调整新绘本版本。",
    growthMomentLocked: "真实时刻内容已锁定，如需修改请先返回时间轴编辑。",
    growthTreatment: "故事处理方式",
    growthTreatments: {
      documentary: {
        label: "温暖纪实",
        hint: "保留真实日常，不强加困难或寓意",
      },
      "warm-imagination": {
        label: "温暖想象",
        hint: "事实不变，只加入家长允许的轻柔想象",
      },
      fairytale: {
        label: "童话延展",
        hint: "从真实时刻展开冒险，结尾回到真实记忆",
      },
    },
    growthFacts: "家长确认的事实",
    growthFactsPlaceholder: "例如：周六和爸爸去公园；第一次自己骑车；妈妈在终点等候",
    growthFactsHint: "人物关系、地点和结果会以这里为准。",
    growthImaginations: "允许进行的想象（选填）",
    growthImaginationsPlaceholder: "例如：树叶像在鼓掌，小鸟在旁边加油",
    growthImaginationsHint: "留空时，纪实模式不会主动加入魔法事件或新角色。",
    growthConfirmTitle: "生成前确认",
    growthConfirmHint: "AI 只会使用文字事实和允许的想象；现场照片仍只保存在成长记录中。",
    growthConfirmCheck: "我已确认故事想法和上述事实准确，并决定了允许的想象范围。",
    growthConfirmRequired: "请先由家长确认真实事实和允许的想象范围。",
    growthPrivacy: "未登录时保存在本机。登录后记录随账号同步，现场照片需要监护人授权。",
    growthLibrary: "查看成长书架",
    growthNameRequired: "保存成长记录前，请确认孩子的姓名。",
    growthChildRequired: "成长记录的主角需要选择为孩子。",
    growthDateRequired: "请选择这件事发生的日期。",
    growthAction: "生成并记录",
  },
  en: {
    prompts: [
      "One sentence, one storybook",
      "One day, one storybook",
      "One moment, one storybook",
      "One name, one adventure",
      "One little memory, kept forever",
    ],
    title: "What story shall we tell today?",
    placeholder: "Example: Emma sleeps alone for the first time, and the moon stays nearby",
    growthPlaceholder: "Example: On Saturday, Emma rode her bike alone while Dad stayed nearby",
    action: "Create storybook",
    generating: "Growing your story…",
    hint: (remaining: number, limit: number) => `${remaining} / ${limit} books left today`,
    empty: "Write one sentence first",
    verify: "Complete verification to generate",
    emailPlaceholder: "Your email",
    subscribe: "Get a daily story idea",
    subscribeShort: "Daily ideas",
    subscribing: "Sending confirmation…",
    subscribed: "Confirmation sent. Check your inbox to finish subscribing.",
    alreadySubscribed: "This email is already subscribed.",
    subscribeError: "Subscription is temporarily unavailable.",
    privacy: "Only thoughtful story ideas and important updates. Unsubscribe anytime.",
    familyTitle: "Who is in this story?",
    familyTool: "Story characters",
    familyEmpty: "Add family characters to make every story truly yours",
    familyManage: "Manage family characters",
    familySelected: (count: number) => `${count} characters selected`,
    growthTool: "Growth record",
    growthPageTitle: "Turn today's little milestone into a story",
    growthTitle: "Keep this moment in the child's growth shelf",
    growthHint: "The note, photos, and generated storybook scene stay together on this device.",
    growthEnable: "Create the book and save it as a growth record (on by default)",
    growthChild: "Child",
    growthChildPending: "Confirm the child's name before generation",
    growthPhotos: "Moment photos",
    growthPhotoHint: "Optional, up to 4. Photos are saved as records and are not sent to the model.",
    growthPhotoAction: "Add photos",
    growthPhotoProcessing: "Processing photos…",
    growthPhotoInvalid: "Choose up to 4 JPG, PNG, or WebP images under 8 MB each.",
    growthPhotoDuplicate: (count: number) => `Skipped ${count} duplicate photo${count === 1 ? "" : "s"} with identical content.`,
    growthPhotoQuota: "This browser does not have enough site storage for these photos. Remove unneeded Moment photos or Moments from the timeline first.",
    growthCapacityUnavailable: "This browser does not expose a storage estimate. The actual save will still be checked.",
    growthCapacity: (usage: string, quota: string, planned: string) =>
      `Site storage: ${usage} used of ${quota}; these photos are expected to add ${planned}.`,
    growthCapacityWarning: "Local site storage is close to its limit. Consider removing unneeded Moment photos or Moments.",
    growthDate: "Date",
    growthNote: "Parent note (optional)",
    growthNotePlaceholder: "Example: He was very proud after finishing it",
    growthReadingStage: "Reading stage",
    growthReadingOptions: {
      "2-3": "Ages 2–3 · short and repetitive",
      "4-5": "Ages 4–5 · clear and connected",
      "6-8": "Ages 6–8 · richer language",
    },
    growthStyle: "Illustration style for this version",
    growthStyleOptions: {
      watercolor: "Soft watercolor",
      cartoon: "Bright cartoon",
      fairytale: "Fairytale picture book",
    },
    growthVersionTitle: (count: number) =>
      count > 0
        ? `Create version ${count + 1} for this moment`
        : "Create the first storybook for this moment",
    growthVersionHint: "The real date, facts, note, and photos stay unchanged. Only this storybook version is adjusted here.",
    growthMomentLocked: "The real Moment is locked here. Return to the timeline to edit it.",
    growthTreatment: "Story treatment",
    growthTreatments: {
      documentary: {
        label: "Warm documentary",
        hint: "Keep the real moment without forcing a problem or lesson",
      },
      "warm-imagination": {
        label: "Warm imagination",
        hint: "Preserve facts and add only parent-approved imagination",
      },
      fairytale: {
        label: "Fairytale extension",
        hint: "Grow an adventure from the moment, then return to the memory",
      },
    },
    growthFacts: "Parent-confirmed facts",
    growthFactsPlaceholder: "Example: Saturday at the park with Dad; first solo bike ride; Mom waited at the finish",
    growthFactsHint: "People, place, and outcome will follow these facts.",
    growthImaginations: "Allowed imagination (optional)",
    growthImaginationsPlaceholder: "Example: leaves clap and a bird quietly cheers",
    growthImaginationsHint: "Leave blank to avoid adding magical events or new characters in documentary mode.",
    growthConfirmTitle: "Confirm before generating",
    growthConfirmHint: "AI receives only the written facts and approved imagination. Moment photos stay in the record.",
    growthConfirmCheck: "I confirm the story idea and facts are accurate, and I chose the allowed imagination boundary.",
    growthConfirmRequired: "Ask a parent or guardian to confirm the facts and imagination boundary first.",
    growthPrivacy: "Guest records stay on this device. Sign in to sync records. Photos need guardian consent.",
    growthLibrary: "Open growth shelf",
    growthNameRequired: "Confirm the child's name before saving a growth record.",
    growthChildRequired: "Choose a child as the main character for a growth record.",
    growthDateRequired: "Choose the date when this moment happened.",
    growthAction: "Create and save",
  },
} as const;

export default function MinimalStoryEntry({
  locale,
  freeGenerationLimit,
  remainingFreeGenerations,
  initialGrowthEnabled = false,
  initialRetryDraft,
  initialGrowthVersion,
  homeHero = false,
  sourceBookId,
  onSubmit: submitGeneration,
}: Props) {
  // One form activation can open a cast dialog before the actual request.
  const clickId = useRef<string | undefined>(undefined);
  const sending = useRef(false);
  async function onSubmit(data: Record<string, unknown>, retry?: StoryRetryDraft) {
    if (sending.current) return;
    sending.current = true;
    try {
      // A restored dialog can be confirmed without a new form activation.
      await submitGeneration(data, startGenerationClick(clickId), retry);
    } finally {
      clickId.current = undefined;
      sending.current = false;
    }
  }

  const text = COPY[locale];
  const initialGrowthDraft = initialGrowthVersion?.draft;
  const creatingGrowthVersion = Boolean(initialGrowthVersion);
  const { supabase, session, openLoginModal } = useAuth();
  const familyAccessToken = session?.access_token || "";
  const familyUserId = session?.user.id || "";
  const [promptIndex, setPromptIndex] = useState(0);
  const [homePrompt, setHomePrompt] = useState({ group: 0, hint: 0 });
  const [retry] = useState(initialRetryDraft);
  const [idea, setIdea] = useState(initialGrowthDraft?.idea || retry?.idea || "");
  const ideaInputRef = useRef<HTMLTextAreaElement>(null);
  const [ideaFocused, setIdeaFocused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const [verificationFailed, setVerificationFailed] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileEnabled, setTurnstileEnabled] = useState(false);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const growthDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [email, setEmail] = useState("");
  const [subscriptionStatus, setSubscriptionStatus] = useState<
    "idle" | "loading" | "sent" | "confirmed" | "error"
  >("idle");
  const [familyChoices, setFamilyChoices] = useState<FamilyChoice[]>([]);
  const [familyUrls, setFamilyUrls] = useState<Record<string, string>>({});
  const [selectedFamilyIds, setSelectedFamilyIds] = useState<string[]>(
    initialGrowthDraft?.childCharacterId
      ? [initialGrowthDraft.childCharacterId]
      : [],
  );
  const [growthEnabled, setGrowthEnabled] = useState(
    creatingGrowthVersion || (retry?.growthEnabled ?? initialGrowthEnabled),
  );
  const [growthOccurredOn, setGrowthOccurredOn] = useState(
    initialGrowthDraft?.occurredOn || getLocalDateValue(),
  );
  const [growthNote, setGrowthNote] = useState(initialGrowthDraft?.note || "");
  const [growthReadingStage, setGrowthReadingStage] =
    useState<AgeGroup>(initialGrowthDraft?.readingStage || "4-5");
  const [growthStoryTreatment, setGrowthStoryTreatment] =
    useState<GrowthStoryTreatment>(
      initialGrowthDraft?.storyTreatment || "documentary",
    );
  const [growthIllustrationStyle, setGrowthIllustrationStyle] =
    useState<IllustrationStyle>(
      initialGrowthVersion?.illustrationStyle || "watercolor",
    );
  const [growthPreferencesLoaded, setGrowthPreferencesLoaded] = useState(false);
  const [growthParentFacts, setGrowthParentFacts] = useState(
    initialGrowthDraft?.parentFacts || "",
  );
  const [growthAllowedImaginations, setGrowthAllowedImaginations] =
    useState(initialGrowthDraft?.allowedImaginations || "");
  const [growthFactsConfirmed, setGrowthFactsConfirmed] = useState(false);
  const [growthPhotos, setGrowthPhotos] = useState<GrowthRecordPhoto[]>(
    initialGrowthDraft?.photos.map((photo) => ({ ...photo })) || [],
  );
  const [growthPhotoBusy, setGrowthPhotoBusy] = useState(false);
  const [growthPhotoNotice, setGrowthPhotoNotice] = useState("");
  const [growthStorageCapacity, setGrowthStorageCapacity] =
    useState<GrowthStorageCapacitySnapshot | null>(null);
  const [growthError, setGrowthError] = useState("");
  const growthPhotoWriteBytes = estimateGrowthPhotoWriteBytes(
    sumGrowthAssetDataUrlBytes(growthPhotos),
  );
  const growthCapacityAssessment = growthStorageCapacity
    ? assessGrowthStorageCapacity(growthStorageCapacity, growthPhotoWriteBytes)
    : null;
  const [identityOpen, setIdentityOpen] = useState(false);
  const [pendingIdea, setPendingIdea] = useState("");
  const [identityError, setIdentityError] = useState("");
  const retrySettings = retry && retry.idea.trim() === pendingIdea ? retry.settings : undefined;
  const [personalizationContext, setPersonalizationContext] =
    useState<LibraryPersonalizationContext | null>(null);
  const [personalizationDraft, setPersonalizationDraft] =
    useState<PersonalizationDraft | null>(null);
  const [sourceRetry, setSourceRetry] = useState(0);
  const [personalizationError, setPersonalizationError] = useState(false);
  const [continuationStyle, setContinuationStyle] =
    useState<IllustrationStyle>();
  const activePersonalizationDraftId = personalizationDraft?.id || "";
  const sourceSpec = personalizationContext?.storySpec;
  const continuationLoadedRef = useRef("");

  const homeHint = HOME_STORY_STARTER_GROUPS[homePrompt.group][homePrompt.hint][locale].hint;
  useEffect(() => {
    if (homeHero) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const interval = window.setInterval(() => {
      if (!document.hidden && !reducedMotion.matches) {
        setPromptIndex((current) => (current + 1) % text.prompts.length);
      }
    }, 2600);
    return () => window.clearInterval(interval);
  }, [homeHero, text.prompts.length]);

  useEffect(() => {
    setPromptIndex(0);
  }, [locale]);

  useEffect(() => {
    if (
      (creatingGrowthVersion || (initialGrowthEnabled && !homeHero)) &&
      growthDetailsRef.current
    ) {
      growthDetailsRef.current.open = true;
    }
  }, [creatingGrowthVersion, homeHero, initialGrowthEnabled]);

  useEffect(() => {
    if (!growthEnabled || creatingGrowthVersion) return;
    let active = true;
    void estimateGrowthStorageCapacity().then((snapshot) => {
      if (active) setGrowthStorageCapacity(snapshot);
    });
    return () => {
      active = false;
    };
  }, [creatingGrowthVersion, growthEnabled]);

  useEffect(() => {
    if (initialGrowthVersion) {
      setGrowthReadingStage(initialGrowthVersion.draft.readingStage || "4-5");
      setGrowthStoryTreatment(
        initialGrowthVersion.draft.storyTreatment || "documentary",
      );
      setGrowthIllustrationStyle(initialGrowthVersion.illustrationStyle);
      setGrowthPreferencesLoaded(true);
      return;
    }
    try {
      const preferences = JSON.parse(
        window.localStorage.getItem(GROWTH_PREFERENCES_KEY) || "null",
      ) as unknown;
      const nextPreferences = isGrowthPreferences(preferences)
        ? preferences
        : getDefaultGrowthPreferences();
      setGrowthReadingStage(nextPreferences.readingStage);
      setGrowthStoryTreatment(nextPreferences.storyTreatment);
      setGrowthIllustrationStyle(
        nextPreferences.illustrationStyle || "watercolor",
      );
    } catch {
      const defaults = getDefaultGrowthPreferences();
      setGrowthReadingStage(defaults.readingStage);
      setGrowthStoryTreatment(defaults.storyTreatment);
      setGrowthIllustrationStyle(defaults.illustrationStyle || "watercolor");
    }
    setGrowthPreferencesLoaded(true);
  }, [initialGrowthVersion]);

  useEffect(() => {
    if (!growthPreferencesLoaded || initialGrowthVersion) return;
    window.localStorage.setItem(
      GROWTH_PREFERENCES_KEY,
      JSON.stringify({
        readingStage: growthReadingStage,
        storyTreatment: growthStoryTreatment,
        illustrationStyle: growthIllustrationStyle,
      } satisfies GrowthPreferences),
    );
  }, [
    growthIllustrationStyle,
    growthPreferencesLoaded,
    growthReadingStage,
    growthStoryTreatment,
    initialGrowthVersion,
  ]);

  useEffect(() => {
    const field = ideaInputRef.current;
    if (homeHero && field) {
      if (document.activeElement === field) setIdeaFocused(true);
      // Keep a draft typed into the server-rendered field before React attaches.
      if (field.value) {
        setIdea(field.value);
        return;
      }
    }
    if (homeHero && field && !initialGrowthVersion) {
      try {
        const key = "storybloom.locale-draft";
        const draft = JSON.parse(sessionStorage.getItem(key) || "null");
        sessionStorage.removeItem(key);
        if (draft?.next === locale && typeof draft.value === "string" && Date.now() - draft.time < 120000) {
          setIdea(draft.value.slice(0, 100));
          requestAnimationFrame(() => field.setSelectionRange(draft.cursor, draft.cursor));
          return;
        }
      } catch { /* Storage may be unavailable. */ }
    }
    const sharedIdea = readStoryCreationParameters(new URL(window.location.href))
      .get(DAILY_IDEA_QUERY_KEY)
      ?.trim();
    if (sharedIdea && !initialGrowthVersion) {
      setIdea(sharedIdea.slice(0, 100));
    }
  }, [homeHero, initialGrowthVersion, locale]);

  useEffect(() => {
    if (!sourceBookId) return;
    const controller = new AbortController();
    setPersonalizationError(false);
    setPersonalizationContext(null);
    setPersonalizationDraft(null);
    setIdentityOpen(false);
    void fetch(
      `/api/library/personalization?book=${encodeURIComponent(sourceBookId)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as
          | LibraryPersonalizationContext
          | { error?: string };
        if (!response.ok || !("storySpec" in body)) {
          throw new Error(
            "error" in body && body.error
              ? body.error
              : "来源绘本暂时无法读取。",
          );
        }
        return body;
      })
      .then((context) => {
        if (controller.signal.aborted) return;
        setPersonalizationContext(context);
        const existing = getLatestPersonalizationDraft(
          context.storySpec.sourceLibraryBookId,
        );
        const draft =
          existing && !existing.generatedStoryId && existing.userId === (familyUserId || undefined)
            ? existing
            : createPersonalizationDraft({
                sourceLibraryBookId:
                  context.storySpec.sourceLibraryBookId,
                sourceTitle: context.storySpec.sourceTitle,
                prompt: context.suggestedPrompt,
                ageGroup: context.storySpec.ageGroup,
                userId: familyUserId || undefined,
              });
        setIdea(current => current.trim() || draft.storySettings.prompt || context.suggestedPrompt);
        setPersonalizationDraft(draft);
        if (draft.selectedCharacterIds.length > 0) {
          setSelectedFamilyIds(draft.selectedCharacterIds);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPersonalizationContext(null);
        setPersonalizationDraft(null);
        setPersonalizationError(true);
      });

    return () => controller.abort();
  }, [familyUserId, sourceBookId, sourceRetry]);

  useEffect(() => {
    if (!activePersonalizationDraftId || !personalizationContext) return;
    const updated = updatePersonalizationDraft(activePersonalizationDraftId, {
      selectedCharacterIds: selectedFamilyIds,
      storySettings: {
        prompt: idea.trim() || personalizationContext.suggestedPrompt,
        ageGroup: personalizationContext.storySpec.ageGroup,
      },
    });
    if (updated) setPersonalizationDraft(updated);
  }, [
    idea,
    activePersonalizationDraftId,
    personalizationContext,
    selectedFamilyIds,
  ]);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) {
      setTurnstileEnabled(false);
      return;
    }
    setTurnstileEnabled(true);
  }, []);

  function retryVerification() {
    setVerificationFailed(false);
    setMessage(current => current === text.verify ? null : current);
    setTurnstileToken("");
    setVerificationAttempt(current => current + 1);
  }

  useEffect(() => {
    const container = turnstileContainerRef.current;
    if (!turnstileEnabled || !container) return;

    let active = true;
    let script: HTMLScriptElement | undefined;
    function fail() {
      if (!active) return;
      setTurnstileToken("");
      setVerificationFailed(true);
    }

    const timeout = window.setTimeout(fail, 15000);
    function renderWidget() {
      if (!active) return;
      window.clearTimeout(timeout);
      if (!window.turnstile || !container) return fail();
      try {
        widgetIdRef.current = window.turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: "interaction-only",
          size: container.clientWidth < 300 ? "compact" : "flexible",
          language: locale === "zh" ? "zh-cn" : "en",
          callback: (token: string) => {
            if (!active) return;
            setVerificationFailed(false);
            setTurnstileToken(token);
            setMessage(current => current === text.verify ? null : current);
            setIdentityError((prev) =>
              prev.includes("安全验证") || prev.includes("security") ? "" : prev,
            );
          },
          "expired-callback": () => {
            if (!active) return;
            setTurnstileToken("");
            if (widgetIdRef.current && window.turnstile) {
              window.turnstile.reset(widgetIdRef.current);
            }
          },
          "error-callback": fail,
        });
      } catch {
        fail();
      }
    }

    if (window.turnstile) {
      renderWidget();
    } else {
      // A failed next/script URL stays cached. Each retry needs a fresh script element.
      script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = renderWidget;
      script.onerror = () => {
        window.clearTimeout(timeout);
        fail();
      };
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      window.clearTimeout(timeout);
      if (script && !window.turnstile) script.remove();
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = null;
    };
  }, [turnstileEnabled, verificationAttempt, locale, text.verify]);

  useEffect(() => {
    let active = true;

    if (!supabase || !familyUserId) {
      setFamilyChoices([]);
      setFamilyUrls({});
      setSelectedFamilyIds([]);
      return;
    }

    void fetchFamilyChoices(supabase, familyUserId)
      .then((family) => {
        if (!active) return;
        setFamilyChoices(family.choices);
        setFamilyUrls(family.urls);
        const availableIds = new Set(family.choices.map((choice) => choice.id));
        setSelectedFamilyIds((current) =>
          current.filter((id) => availableIds.has(id)),
        );
      })
      .catch(() => {
        if (!active) return;
        setFamilyChoices([]);
        setFamilyUrls({});
      });

    return () => {
      active = false;
    };
  }, [familyUserId, supabase]);

  useEffect(() => {
    const sourceStoryId = new URL(window.location.href).searchParams
      .get(CONTINUATION_QUERY_KEY)
      ?.trim();
    if (
      !sourceStoryId ||
      continuationLoadedRef.current === sourceStoryId ||
      familyChoices.length === 0
    ) {
      return;
    }
    const draft = getStoryContinuationDraft(sourceStoryId);
    if (!draft) return;
    const character = familyChoices.find(
      (choice) => choice.id === draft.characterId,
    );
    if (!character) {
      setMessage("原绘本使用的家庭角色在当前账户中不可用，请重新选择角色。");
      continuationLoadedRef.current = sourceStoryId;
      return;
    }
    continuationLoadedRef.current = sourceStoryId;
    setIdea((current) => current.trim() || draft.suggestedIdea);
    setSelectedFamilyIds([character.id]);
    setContinuationStyle(draft.style);
    setMessage("已沿用家庭角色和画风。请修改新冒险内容后生成；旧服装和场景不会自动带入。");
  }, [familyChoices]);

  useEffect(() => {
    if (sourceBookId || readStoryCreationParameters(new URL(window.location.href)).get("personalize")) return;
    try {
      const raw = window.localStorage.getItem(PENDING_IDENTITY_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as { savedAt?: number; idea?: string };
      if (!draft.savedAt || Date.now() - draft.savedAt > 30 * 60 * 1000) {
        window.localStorage.removeItem(PENDING_IDENTITY_KEY);
        return;
      }
      if (draft.idea) {
        setIdea(draft.idea);
        setPendingIdea(draft.idea);
        setIdentityOpen(true);
      }
    } catch {
      window.localStorage.removeItem(PENDING_IDENTITY_KEY);
    }
  }, [sourceBookId]);

  async function previewSavedCharacter(characterId: string, appearance: string, style: IllustrationStyle) {
    if (!sourceSpec || !familyAccessToken) throw new Error("请重新登录后再选择家庭角色。");
    const response = await fetch("/api/library/personalization/anchor", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${familyAccessToken}`,
      },
      body: JSON.stringify({
        sourceLibraryBookId: sourceSpec.sourceLibraryBookId,
        characterId, appearance, style, personalizationDraftId: personalizationDraft?.id,
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.storyReferenceToken || !body.imageDataUrl) {
      throw new Error(locale === "zh" ? "主角形象预览失败，请重试。" : "Could not preview the character. Please try again.");
    }
    return {
      imageUrl: body.imageDataUrl as string,
      storyReferenceToken: body.storyReferenceToken as string,
      referenceType: body.referenceType as "source" | "canonical",
    };
  }

  async function handleGrowthPhotoFiles(files: File[]) {
    setGrowthError("");
    setGrowthPhotoNotice("");
    if (files.length === 0) return;
    if (
      files.length > 4 ||
      files.some((file) => !isSupportedPrivateImage(file))
    ) {
      setGrowthError(text.growthPhotoInvalid);
      return;
    }

    setGrowthPhotoBusy(true);
    try {
      const photos = await Promise.all(
        files.map(async (file) => {
          const blob = await preparePrivateImage(file, {
            maxDimension: 1400,
            quality: 0.84,
          });
          return {
            id: crypto.randomUUID(),
            name: file.name,
            dataUrl: await blobToDataUrl(blob),
            ...(await getGrowthAssetMetadataFromBlob(blob)),
          } satisfies GrowthRecordPhoto;
        }),
      );
      const normalized = await normalizeAndDedupeGrowthAssets(
        [...growthPhotos, ...photos],
        { strict: true },
      );
      if (normalized.assets.length > 4) {
        setGrowthError(text.growthPhotoInvalid);
        return;
      }
      const snapshot = await estimateGrowthStorageCapacity();
      const assessment = assessGrowthStorageCapacity(
        snapshot,
        estimateGrowthPhotoWriteBytes(
          sumGrowthAssetDataUrlBytes(normalized.assets),
        ),
      );
      setGrowthStorageCapacity(snapshot);
      if (assessment.blocked) {
        setGrowthError(text.growthPhotoQuota);
        return;
      }
      const duplicateCount = growthPhotos.length + photos.length - normalized.assets.length;
      setGrowthPhotos(normalized.assets);
      if (duplicateCount > 0) {
        setGrowthPhotoNotice(text.growthPhotoDuplicate(duplicateCount));
      }
    } catch {
      setGrowthError(text.growthPhotoInvalid);
    } finally {
      setGrowthPhotoBusy(false);
    }
  }

  async function buildGrowthRecordDraft(
    storyIdea: string,
    childName: string,
    protagonist?: FamilyChoice,
    overrides?: {
      growthEnabled?: boolean;
      growthFactsConfirmed?: boolean;
      readingStage?: AgeGroup;
    },
  ): Promise<GrowthRecordDraft | undefined> {
    const effectiveGrowthEnabled = overrides?.growthEnabled ?? growthEnabled;
    if (!effectiveGrowthEnabled) return undefined;

    const normalizedName = normalizeCharacterName(childName);
    if (!normalizedName || normalizedName === "我" || normalizedName === "i") {
      throw new Error(text.growthNameRequired);
    }
    if (protagonist && !isChildRelationship(protagonist.relationship)) {
      throw new Error(text.growthChildRequired);
    }
    if (!isValidGrowthDate(growthOccurredOn)) {
      throw new Error(text.growthDateRequired);
    }
    if (!(overrides?.growthFactsConfirmed ?? growthFactsConfirmed)) {
      throw new Error(text.growthConfirmRequired);
    }

    const effectiveReadingStage = overrides?.readingStage ?? growthReadingStage;
    if (initialGrowthVersion) {
      return {
        ...initialGrowthVersion.draft,
        ...(protagonist?.id
          ? { childCharacterId: protagonist.id }
          : { childCharacterId: undefined }),
        photos: initialGrowthVersion.draft.photos.map((photo) => ({ ...photo })),
        readingStage: effectiveReadingStage,
        storyTreatment: growthStoryTreatment,
      };
    }

    const imagePath = protagonist
      ? getFamilyChoicePhotoPath(protagonist)
      : undefined;
    const avatarUrl = imagePath
      ? familyUrls[imagePath]
      : undefined;
    const normalizedPhotos = await normalizeAndDedupeGrowthAssets(growthPhotos, {
      verifyExisting: true,
      strict: true,
    });
    const storageSnapshot = await estimateGrowthStorageCapacity();
    setGrowthStorageCapacity(storageSnapshot);
    const storageAssessment = assessGrowthStorageCapacity(
      storageSnapshot,
      estimateGrowthPhotoWriteBytes(
        sumGrowthAssetDataUrlBytes(normalizedPhotos.assets),
      ),
    );
    if (storageAssessment.blocked) {
      throw new Error(text.growthPhotoQuota);
    }
    if (normalizedPhotos.changed) setGrowthPhotos(normalizedPhotos.assets);

    return {
      version: 1,
      childKey: protagonist?.id || `name:${normalizedName}`,
      childName: childName.trim(),
      childCharacterId: protagonist?.id,
      childAvatarDataUrl: await imageUrlToDataUrl(avatarUrl),
      occurredOn: growthOccurredOn,
      note: growthNote.trim(),
      idea: storyIdea,
      photos: normalizedPhotos.assets,
      readingStage: effectiveReadingStage,
      storyTreatment: growthStoryTreatment,
      parentFacts: growthParentFacts.trim() || storyIdea.trim() || undefined,
      allowedImaginations: growthAllowedImaginations.trim() || undefined,
    };
  }

  function resetGrowthDraft() {
    if (creatingGrowthVersion) {
      setGrowthFactsConfirmed(false);
      setGrowthError("");
      return;
    }
    setGrowthOccurredOn(getLocalDateValue());
    setGrowthNote("");
    setGrowthPhotos([]);
    setGrowthPhotoNotice("");
    setGrowthParentFacts("");
    setGrowthAllowedImaginations("");
    setGrowthFactsConfirmed(false);
    setGrowthError("");
  }

  async function submitStory(
    storyIdea: string,
    childName: string,
    protagonist?: FamilyChoice,
  ) {
    if (turnstileEnabled && !turnstileToken) {
      setIdentityError(
        locale === "zh"
          ? "登录后请先关闭弹窗完成安全验证，再重新点击生成。人物信息已经保留。"
          : "Close this dialog, complete the security check, then create again. Your character details are saved.",
      );
      return;
    }
    const protagonistId = protagonist?.id;
    const availableSelectedFamilyIds = selectedFamilyIds.filter((id) =>
      familyChoices.some((choice) => choice.id === id),
    );
    const nextFamilyIds = protagonistId
      ? [
          protagonistId,
          ...availableSelectedFamilyIds.filter((id) => id !== protagonistId),
        ].slice(0, 4)
      : availableSelectedFamilyIds;
    let growthRecordDraft: GrowthRecordDraft | undefined;
    try {
      growthRecordDraft = await buildGrowthRecordDraft(storyIdea, childName, protagonist);
    } catch (error) {
      const nextMessage =
        error instanceof Error ? error.message : text.growthNameRequired;
      setGrowthError(nextMessage);
      if (identityOpen) setIdentityError(nextMessage);
      else setMessage(nextMessage);
      return;
    }
    setSubmitting(true);
    setMessage(null);
    let generateRequestSent = false;
    try {
      generateRequestSent = true;
      await onSubmit({
        childName: childName.trim() || (locale === "zh" ? "我" : "I"),
        narrativePerspective: growthEnabled ? "third-person" : "first-person",
        protagonistFamilyCharacterId: protagonistId || undefined,
        ageGroup: growthEnabled ? growthReadingStage : "4-5",
        theme: "custom",
        customTheme: storyIdea,
        style: growthEnabled
          ? growthIllustrationStyle
          : continuationStyle || "fairytale",
        parentFacts: growthEnabled ? growthParentFacts.trim() || undefined : undefined,
        allowedImaginations: growthEnabled
          ? growthAllowedImaginations.trim() || undefined
          : undefined,
        storyTreatment: growthEnabled ? growthStoryTreatment : undefined,
        language: locale === "zh" ? "zh-en" : "en-zh",
        familyCharacterIds: nextFamilyIds.length > 0 ? nextFamilyIds : undefined,
        supabaseAccessToken: familyAccessToken || undefined,
        turnstileToken: turnstileEnabled ? turnstileToken : undefined,
        growthRecordDraft,
        ...(growthEnabled && initialGrowthVersion
          ? { targetMomentId: initialGrowthVersion.targetMomentId }
          : {}),
      });
      if (growthRecordDraft) resetGrowthDraft();
      setIdentityOpen(false);
      window.localStorage.removeItem(PENDING_IDENTITY_KEY);
    } finally {
      setSubmitting(false);
      // Only reset the single-use Turnstile token when `/api/generate` was actually
      // invoked; local validation failures must NOT wipe an unspent token.
      if (generateRequestSent && widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
        setTurnstileToken("");
      }
    }
  }

  async function handleCastConfirm(result: StoryCastConfirmResult) {
    if (turnstileEnabled && !turnstileToken) {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
      setIdentityError(
        locale === "zh"
          ? "安全验证正在自动刷新，请等待 1–2 秒后重试；若仍未通过请关闭弹窗完成验证（人物信息已保留）。"
          : "Security check is refreshing—please retry in 1–2 seconds, or close this dialog to verify (your cast is kept).",
      );
      return;
    }

    if (sourceBookId && (!sourceSpec || !personalizationDraft || !result.confirmedAppearance)) {
      setIdentityError(locale === "zh" ? "请先确认主角形象。" : "Please confirm the main character.");
      return;
    }
    startGenerationClick(clickId);
    setIdentityError("");
    setSubmitting(true);
    setMessage(null);
    let generateRequestSent = false;

    try {
      const nextFamilyIds = [...result.selectedFamilyCharacterIds];
      let nextProtagonistId = result.protagonistFamilyCharacterId;
      let nextStoryReferences = [...result.storyReferences];
      let latestChoices = familyChoices;

      if (result.newFamilySaves.length > 0 && familyUserId && supabase) {
        const profileId = await ensureFamilyProfile(supabase, familyUserId);
        let recordedConsent = false;
        for (const item of result.newFamilySaves) {
          const cleanBlob = await preparePrivateImage(item.file, {
            maxDimension: 1600,
            quality: 0.88,
          });
          if (item.kind === "person" && !recordedConsent) {
            await recordGuardianConsent(supabase, familyUserId);
            recordedConsent = true;
          }
          const reusable = findReusableFamilyCharacter(
            latestChoices,
            item.name,
            item.relation,
          );
          const id = reusable?.id || crypto.randomUUID();
          const sourcePath = `${familyUserId}/${id}/source.webp`;
          await uploadFamilyPhoto(supabase, sourcePath, cleanBlob);
          await upsertFamilyCharacter(supabase, {
            id,
            profile_id: profileId,
            user_id: familyUserId,
            display_name: item.name,
            relationship: item.relation,
            kind: item.kind,
            description: reusable?.description || "",
            source_photo_path: sourcePath,
            canonical_photo_path: null,
            cartoonize: false,
            status: "ready",
            sort_order: latestChoices.length,
          });
          if (!nextFamilyIds.includes(id)) nextFamilyIds.push(id);
          if (item.isProtagonist) nextProtagonistId = id;
          nextStoryReferences = nextStoryReferences.filter(
            (ref) => ref.id !== item.slotId,
          );
        }
        try {
          const reloaded = await listFamilyCharacters<FamilyChoice>(supabase, {
            userId: familyUserId,
          });
          latestChoices = dedupeFamilyCharacters(reloaded);
          setFamilyChoices(latestChoices);
        } catch {
          // Keep proceeding with the created character ids.
        }
      }

      const orderedFamilyIds = nextProtagonistId
        ? [
            nextProtagonistId,
            ...nextFamilyIds.filter((id) => id !== nextProtagonistId),
          ].slice(0, 8)
        : nextFamilyIds.slice(0, 8);

      const protagonistChoice = nextProtagonistId
        ? latestChoices.find((choice) => choice.id === nextProtagonistId)
        : undefined;

      if (!sourceBookId) {
        setGrowthEnabled(result.growthEnabled);
        setGrowthIllustrationStyle(result.style);
        setGrowthReadingStage(result.ageGroup);
      }

      let growthRecordDraft: GrowthRecordDraft | undefined;
      if (result.growthEnabled) {
        growthRecordDraft = await buildGrowthRecordDraft(
          pendingIdea,
          result.protagonistName,
          protagonistChoice,
          {
            growthEnabled: true,
            growthFactsConfirmed: true,
            readingStage: result.ageGroup,
          },
        );
      }

      const anchor: PersonalizationAnchorConfirmation | undefined = result.confirmedAppearance && personalizationDraft
        ? {
            ...result.confirmedAppearance,
            version: 1,
            displayName: result.protagonistName,
            characterId: nextProtagonistId || undefined,
            confirmedAt: new Date().toISOString(),
          }
        : undefined;
      if (personalizationDraft && anchor) {
        updatePersonalizationDraft(personalizationDraft.id, {
          selectedCharacterIds: orderedFamilyIds,
          selectedStyle: result.style,
          anchorStatus: "confirmed",
          anchor,
        });
      }
      const preset = result.presetReference;
      generateRequestSent = true;
      await onSubmit({
        childName: result.protagonistName,
        ...(anchor && personalizationDraft ? {
          sourceLibraryBookId: personalizationDraft.sourceLibraryBookId,
          personalizationDraftId: personalizationDraft.id,
          personalizationAnchor: anchor,
          characterDescription: !nextProtagonistId ? anchor.appearance : undefined,
        } : {}),
        narrativePerspective: result.growthEnabled ? "third-person" : "first-person",
        protagonistFamilyCharacterId: nextProtagonistId || undefined,
        ageGroup: result.ageGroup,
        favoriteToy: result.favoriteToy || undefined,
        theme: "custom",
        customTheme: pendingIdea,
        style: result.style,
        language: result.language,
        pageCount: result.pageCount,
        ...(preset
          ? {
              characterReferenceId: preset.id,
              characterReferenceLabel: preset.label,
              characterReferencePrompt: preset.prompt,
            }
          : {}),
        parentFacts: result.growthEnabled
          ? (growthParentFacts.trim() || pendingIdea.trim())
          : undefined,
        allowedImaginations: result.growthEnabled
          ? growthAllowedImaginations.trim() || undefined
          : undefined,
        storyTreatment: result.growthEnabled ? growthStoryTreatment : undefined,
        familyCharacterIds:
          orderedFamilyIds.length > 0 ? orderedFamilyIds : undefined,
        storyReferences:
          nextStoryReferences.length > 0 ? nextStoryReferences : undefined,
        supabaseAccessToken: familyAccessToken || undefined,
        turnstileToken: turnstileEnabled ? turnstileToken : undefined,
        growthRecordDraft,
        ...(result.growthEnabled && initialGrowthVersion
          ? { targetMomentId: initialGrowthVersion.targetMomentId }
          : {}),
      }, homeHero && !sourceBookId ? {
        idea,
        growthEnabled: result.growthEnabled,
        settings: {
          retryCast: result.retryCast,
          style: result.style,
          ageGroup: result.ageGroup,
          language: result.language,
          pageCount: result.pageCount,
        },
        reselectImages: Boolean(preset || orderedFamilyIds.length ||
          nextStoryReferences.some(ref => ref.storyReferenceToken)),
      } : undefined);
      if (growthRecordDraft) resetGrowthDraft();
      setIdentityOpen(false);
      window.localStorage.removeItem(PENDING_IDENTITY_KEY);
    } catch (error) {
      setIdentityError(
        error instanceof Error
          ? error.message
          : locale === "zh"
            ? "角色保存或提交失败，请稍后重试。"
            : "Failed to start generation. Please try again.",
      );
    } finally {
      setSubmitting(false);
      // Only reset the single-use Turnstile token when `/api/generate` was actually
      // invoked; local validation failures must NOT wipe an unspent token.
      if (generateRequestSent && widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
        setTurnstileToken("");
      }
    }
  }

  function openIdentityConfirmation(storyIdea: string) {
    setPendingIdea(storyIdea);
    setIdentityError("");
    if (homeHero && growthEnabled) {
      setGrowthParentFacts((current) => current.trim() || storyIdea);
      setGrowthFactsConfirmed(true);
    }
    setIdentityOpen(true);
  }

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || identityOpen || sending.current) return;
    const storyIdea = idea.trim();
    if (!storyIdea) {
      setMessage(text.empty);
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setMessage(text.verify);
      turnstileContainerRef.current?.scrollIntoView({ block: "center" });
      return;
    }
    if (remainingFreeGenerations <= 0) return;
    if (homeHero) {
      if (sourceBookId && (!personalizationContext || !personalizationDraft)) return;
      if (!sourceBookId) startGenerationClick(clickId);
      openIdentityConfirmation(storyIdea);
      return;
    }
    if (growthEnabled && !growthFactsConfirmed) {
      setGrowthError(text.growthConfirmRequired);
      setMessage(text.growthConfirmRequired);
      window.requestAnimationFrame(() => {
        if (!growthDetailsRef.current) return;
        growthDetailsRef.current.open = true;
        growthDetailsRef.current.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
      return;
    }

    startGenerationClick(clickId);
    const explicitlySelectedChild = familyChoices.find(
      (choice) =>
        selectedFamilyIds.includes(choice.id) && isChildRelationship(choice.relationship),
    );
    if (explicitlySelectedChild) {
      if (
        !explicitlySelectedChild.source_photo_path ||
        explicitlySelectedChild.canonical_photo_path ||
        explicitlySelectedChild.cartoonize === false
      ) {
        await submitStory(storyIdea, explicitlySelectedChild.display_name, explicitlySelectedChild);
        return;
      }
      openIdentityConfirmation(storyIdea);
      return;
    }

    if (initialGrowthVersion) {
      await submitStory(
        storyIdea,
        initialGrowthVersion.draft.childName,
      );
      return;
    }

    const analysis = analyzeStoryProtagonist(storyIdea, locale);
    const match = matchStoryProtagonist(analysis, familyChoices);
    if (match.status === "matched") {
      const choice = familyChoices.find((item) => item.id === match.characterId)!;
      if (
        !choice.source_photo_path ||
        choice.canonical_photo_path ||
        choice.cartoonize === false
      ) {
        await submitStory(storyIdea, choice.display_name, choice);
        return;
      }
      openIdentityConfirmation(storyIdea);
      return;
    }
    openIdentityConfirmation(storyIdea);
  }

  async function handleSubscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) {
      return;
    }

    setSubscriptionStatus("loading");
    try {
      const response = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          locale: locale === "zh" ? "zh-CN" : "en",
          source: "minimal-home",
          marketingConsent: true,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { status?: string };
      if (!response.ok) {
        throw new Error("subscribe_failed");
      }
      setSubscriptionStatus(data.status === "confirmed" ? "confirmed" : "sent");
    } catch {
      setSubscriptionStatus("error");
    }
  }

  const subscriptionMessage =
    subscriptionStatus === "sent"
      ? text.subscribed
      : subscriptionStatus === "confirmed"
        ? text.alreadySubscribed
        : subscriptionStatus === "error"
          ? text.subscribeError
          : null;
  const selectedGrowthChild = familyChoices.find(
    (choice) => selectedFamilyIds.includes(choice.id) && isChildRelationship(choice.relationship),
  );
  const selectedGrowthChildPath = selectedGrowthChild
    ? getFamilyChoicePhotoPath(selectedGrowthChild)
    : null;
  const analyzedGrowthName = idea.trim()
    ? analyzeStoryProtagonist(idea.trim(), locale).candidateName
    : null;
  function changeHomeGroup(group: number) {
    setHomePrompt(previous => {
      if (previous.group === group) return previous;
      const hint = (previous.hint + 1) % HOME_STORY_STARTER_GROUPS[group].length;
      return { group, hint };
    });
  }

  function changeIdea(value: string) {
    setIdea(value);
    if (growthEnabled) {
      setGrowthFactsConfirmed(false);
      if (homeHero && growthParentFacts && growthParentFacts === idea.trim()) {
        setGrowthParentFacts("");
      }
    }
    if (message === text.empty) setMessage(null);
  }

  useEffect(() => {
    const el = ideaInputRef.current;
    if (!el) return;
    function fitIdea(field: HTMLTextAreaElement) {
      field.style.height = "auto";
      const height = field.scrollHeight;
      field.style.height = height ? `${Math.min(height, 120)}px` : "";
      field.style.overflowY = height > 120 ? "auto" : "hidden";
    }
    fitIdea(el);
    if (typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitIdea(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [idea]);

  return (
    <section
      className={`minimal-entry${homeHero ? " minimal-entry-home" : ""}${sourceBookId ? " adaptation-entry" : ""}`}
      aria-labelledby="minimal-entry-title"
    >
      {homeHero ? null : (
        <>
          <div className="minimal-brand-row">
            <span className="minimal-brand-seed" aria-hidden="true">✦</span>
            <span>StoryBloom</span>
          </div>

          <div className="rolling-prompt" aria-live="polite">
            <span key={`${locale}-${promptIndex}`}>{text.prompts[promptIndex]}</span>
          </div>
        </>
      )}
      {sourceBookId ? (
        sourceSpec ? (
          <div className="adaptation-source">
            {personalizationContext?.coverUrl && (
              <img src={personalizationContext.coverUrl} alt="" width={128} height={128} />
            )}
            <div>
              <Link href={`/library/${sourceSpec.sourceLibraryBookId}`}>
                {locale === "zh" ? "← 返回原绘本" : "← Back to the original"}
              </Link>
              <h1 id="minimal-entry-title">
                {locale === "zh" ? <>让孩子成为<span>《{sourceSpec.sourceTitle}》的主角</span></>
                  : `Make your child the hero of ${sourceSpec.sourceTitle}`}
              </h1>
              <small>{sourceSpec.sourceSeriesTitle} · {sourceSpec.storyBeats.length}
                {locale === "zh" ? " 页" : " pages"} · {sourceSpec.ageGroup}
                {locale === "zh" ? " 岁" : " years"}</small>
            </div>
          </div>
        ) : (
          <div role="status">
            <h1 id="minimal-entry-title">{personalizationError
              ? (locale === "zh" ? "暂时无法读取原绘本" : "Could not load the book")
              : (locale === "zh" ? "正在打开绘本…" : "Opening the book…")}</h1>
            {personalizationError && <button type="button" onClick={() => setSourceRetry(n => n + 1)}>
              {locale === "zh" ? "重新加载" : "Retry"}
            </button>}
          </div>
        )
      ) : (
        <h1 id="minimal-entry-title">
          {homeHero
            ? locale === "zh"
              ? (
                  <>
                    <span>把成长写成 AI 绘本，</span>
                    <span>让孩子听见自己的故事</span>
                  </>
                )
              : (
                  <>
                    <span>Make a family storybook.</span>{" "}
                    <span>Let them hear their story.</span>
                  </>
                )
            : growthEnabled
              ? text.growthPageTitle
              : text.title}
        </h1>
      )}
      {sourceBookId ? sourceSpec && (
        <p className="minimal-home-description">{locale === "zh"
          ? "可以直接选择角色，也可以先写下孩子想在故事里做的事。"
          : "Use the idea below or add a wish. Next, choose your cast and art style."}</p>
      ) : homeHero ? (
        <p className="minimal-home-description">
          {locale === "zh"
            ? "写下一件家里的小事，就能生成双语绘本。"
            : "Turn a family memory into a bilingual picture book."}
          {isFamilyVoiceCloningEnabled() && (locale === "zh"
            ? "绘本视频还可以用经授权克隆的家人声音讲述。"
            : " With permission, you can clone a family member’s voice to narrate the storybook video.")}
        </p>
      ) : null}

      {initialGrowthVersion ? (
        <div className="minimal-growth-version-banner" role="status">
          <strong>
            {text.growthVersionTitle(initialGrowthVersion.existingVersionCount)}
          </strong>
          <span>{text.growthVersionHint}</span>
        </div>
      ) : null}

      <form className="story-search" onSubmit={handleGenerate} hidden={Boolean(sourceBookId && !sourceSpec)}>
        {homeHero ? null : <span className="story-search-icon" aria-hidden="true">⌁</span>}
        <textarea
          ref={ideaInputRef}
          id={homeHero ? "home-story-idea" : undefined}
          rows={1}
          enterKeyHint="send"
          value={idea}
          readOnly={creatingGrowthVersion || Boolean(sourceBookId && !sourceSpec)}
          onChange={(event) => changeIdea(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          onFocus={homeHero ? () => setIdeaFocused(true) : undefined}
          onBlur={homeHero ? () => setIdeaFocused(false) : undefined}
          placeholder={sourceBookId ? (locale === "zh" ? "你想让孩子在故事里做什么？" : "What should your child do in this story?") : homeHero
            ? (locale === "zh" ? "例如：" : "") + homeHint
            : growthEnabled ? text.growthPlaceholder : text.placeholder}
          maxLength={100}
          aria-label={sourceBookId ? (locale === "zh" ? "改编想法" : "Adaptation idea") : text.title}
          autoFocus={!homeHero}
        />
        <button
          type="submit"
          disabled={submitting || growthPhotoBusy || remainingFreeGenerations <= 0 || Boolean(sourceBookId && !personalizationDraft)}
          aria-label={
            sourceBookId ? (locale === "zh" ? "选择角色和画风" : "Choose cast and style") :
            homeHero
              ? locale === "zh"
                ? "下一步，确认绘本角色"
                : "Next, review characters"
              : growthEnabled
                ? text.growthAction
                : text.action
          }
        >
          {submitting ? (
            <span className="story-search-loader" />
          ) : homeHero ? (
            <>
              <MagicWand aria-hidden="true" weight="fill" />
              {sourceBookId ? (locale === "zh" ? "选择角色" : "Choose cast") : (locale === "zh" ? "下一步" : "Next")}
            </>
          ) : (
            <span aria-hidden="true">→</span>
          )}
          {homeHero ? null : (
            <span className="story-search-action-label">
              {submitting
                ? text.generating
                : growthEnabled
                  ? text.growthAction
                  : text.action}
            </span>
          )}
        </button>
      </form>

      {homeHero && !sourceBookId && (
        <>
          {retry && retry.idea === idea && (
            <p className="minimal-home-model-note" role="status">
              {retry.reselectImages
                ? (locale === "zh" ? "已恢复草稿，请重新选择参考图或家庭角色。" : "Draft restored. Please reselect your reference images or family characters.")
                : (locale === "zh" ? "已恢复草稿，可修改后再试。" : "Draft restored. You can edit it before trying again.")}
            </p>
          )}
          <p className="minimal-home-model-note">
            {locale === "zh"
              ? "下一步确认角色和画风，确认生成后才使用额度。"
              : "Review the cast and art style before using a credit."}
          </p>
          <HomeStoryStarters
            locale={locale} idea={idea} inputRef={ideaInputRef} onUse={changeIdea}
            editing={ideaFocused || identityOpen} group={homePrompt.group}
            onGroupChange={changeHomeGroup}
          />
        </>
      )}

      {homeHero ? (
        <div className="minimal-home-trust" aria-label={locale === "zh" ? "创作与数据说明" : "Creation and privacy details"}>
          <span>
            <DeviceMobile aria-hidden="true" />
            {session ? (locale === "zh" ? "绘本随账号同步" : "Books sync to your account")
              : (locale === "zh" ? "未登录时保存在本机" : "Guest books stay on this device")}
          </span>
          <span>
            <ShieldCheck aria-hidden="true" />
            {sourceBookId ? (locale === "zh" ? "改编故事不记入成长记录" : "Not saved as a Moment") : locale === "zh"
              ? "成长照片不会进入故事生成请求"
              : "Moment photos stay out of story generation"}
          </span>
          <span>
            <Gift aria-hidden="true" />
            {locale === "zh"
              ? `每天 ${freeGenerationLimit} 次免费`
              : `${freeGenerationLimit} free each day`}
          </span>
        </div>
      ) : growthEnabled ? (
        <p className="minimal-capture-trust-note">
          {locale === "zh"
            ? "默认保存在当前设备 · 照片不会发送给故事模型 · 云端导入需你主动选择"
            : "Saved on this device by default · Photos are not sent to the story model · Cloud import is your choice"}
          <Link href="/child-family-data">
            {locale === "zh" ? "了解数据边界" : "Data details"}
          </Link>
        </p>
      ) : null}

      {sourceBookId && (
        <a className="adaptation-free" href="#story-creation">
          {locale === "zh" ? "不改编原书，另写一个故事 →" : "Start an original story →"}
        </a>
      )}

      {message ? <p className="minimal-entry-message" role="alert">{message}</p> : null}

      {!homeHero ? (
        <div className="minimal-tools">
        <details className="minimal-tool minimal-family-picker" name="minimal-tools">
          <summary>
            {text.familyTool}
            {selectedFamilyIds.length > 0 ? <em>{selectedFamilyIds.length}</em> : null}
          </summary>
          <div className="minimal-tool-panel minimal-family-panel">
            <div className="minimal-family-copy">
              <strong>{text.familyTitle}</strong>
              <span>
                {selectedFamilyIds.length > 0
                  ? text.familySelected(selectedFamilyIds.length)
                  : text.familyEmpty}
              </span>
            </div>
            <Link href="/family" className="minimal-family-manage">
              {familyChoices.length > 0 ? text.familyManage : `＋ ${text.familyManage}`}
            </Link>
            {familyChoices.length > 0 ? (
              <div className="minimal-family-choices">
                {familyChoices.map((choice) => {
                  const path = getFamilyChoicePhotoPath(choice);
                  const selected = selectedFamilyIds.includes(choice.id);
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      className={selected ? "selected" : ""}
                      onClick={() =>
                        setSelectedFamilyIds((current) =>
                          current.includes(choice.id)
                            ? current.filter((id) => id !== choice.id)
                            : current.length < 4
                              ? [...current, choice.id]
                              : current
                        )
                      }
                    >
                      {path && familyUrls[path] ? (
                        <img src={familyUrls[path]} alt="" />
                      ) : (
                        <span>{choice.display_name.slice(0, 1)}</span>
                      )}
                      <em>{choice.display_name}</em>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </details>

        <span className="minimal-tools-separator" aria-hidden="true" />

        <details
          ref={growthDetailsRef}
          className="minimal-tool minimal-growth-tool"
          name="minimal-tools"
        >
          <summary>
            {text.growthTool}
            {growthEnabled ? <em>✓</em> : null}
          </summary>
          <div className="minimal-tool-panel minimal-growth-panel">
            <div className="minimal-growth-heading">
              <div>
                <strong>{text.growthTitle}</strong>
                <span>{text.growthHint}</span>
              </div>
              {homeHero ? null : (
                <label className="minimal-growth-switch">
                  <input
                    type="checkbox"
                    checked={growthEnabled}
                    disabled={creatingGrowthVersion}
                    onChange={(event) => {
                      setGrowthEnabled(event.target.checked);
                      setGrowthError("");
                    }}
                  />
                  <span>{text.growthEnable}</span>
                </label>
              )}
            </div>

            {growthEnabled ? (
              <>
                <div className="minimal-growth-child">
                  {selectedGrowthChildPath && familyUrls[selectedGrowthChildPath] ? (
                    <img src={familyUrls[selectedGrowthChildPath]} alt="" />
                  ) : (
                    <span aria-hidden="true">
                      {(
                        selectedGrowthChild?.display_name ||
                        initialGrowthDraft?.childName ||
                        analyzedGrowthName ||
                        "?"
                      ).slice(0, 1)}
                    </span>
                  )}
                  <div>
                    <small>{text.growthChild}</small>
                    <strong>
                      {selectedGrowthChild?.display_name ||
                        initialGrowthDraft?.childName ||
                        analyzedGrowthName ||
                        text.growthChildPending}
                    </strong>
                  </div>
                </div>

                <div className="minimal-growth-photo-section">
                  <div className="minimal-growth-photo-copy">
                    <strong>{text.growthPhotos}</strong>
                    <span>{text.growthPhotoHint}</span>
                  </div>
                  <div className="minimal-growth-photo-grid">
                    {growthPhotos.map((photo) => (
                      <div className="minimal-growth-photo-preview" key={photo.id}>
                        <img src={photo.dataUrl} alt={photo.name} />
                        {!creatingGrowthVersion ? (
                          <button
                            type="button"
                            aria-label={locale === "zh" ? `移除 ${photo.name}` : `Remove ${photo.name}`}
                            onClick={() => {
                              setGrowthError("");
                              setGrowthPhotoNotice("");
                              setGrowthPhotos((current) =>
                                current.filter((item) => item.id !== photo.id),
                              );
                            }}
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    ))}
                    {!creatingGrowthVersion && growthPhotos.length < 4 ? (
                      <label className="minimal-growth-photo-upload">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          disabled={growthPhotoBusy}
                          onChange={(event) => {
                            const files = Array.from(event.currentTarget.files || []);
                            event.currentTarget.value = "";
                            void handleGrowthPhotoFiles(files);
                          }}
                        />
                        <span aria-hidden="true">＋</span>
                        <strong>
                          {growthPhotoBusy
                            ? text.growthPhotoProcessing
                            : text.growthPhotoAction}
                        </strong>
                      </label>
                    ) : null}
                  </div>
                  {!creatingGrowthVersion && growthStorageCapacity ? (
                    <div
                      className={`minimal-growth-capacity ${
                        growthCapacityAssessment?.warning
                          ? "minimal-growth-capacity-warning"
                          : ""
                      }`}
                    >
                      <span>
                        {growthStorageCapacity.usageBytes !== undefined &&
                        growthStorageCapacity.quotaBytes !== undefined
                          ? text.growthCapacity(
                              formatGrowthStorageBytes(
                                growthStorageCapacity.usageBytes,
                              ),
                              formatGrowthStorageBytes(
                                growthStorageCapacity.quotaBytes,
                              ),
                              formatGrowthStorageBytes(
                                growthPhotoWriteBytes,
                              ),
                            )
                          : text.growthCapacityUnavailable}
                      </span>
                      {growthCapacityAssessment?.warning ? (
                        <strong>{text.growthCapacityWarning}</strong>
                      ) : null}
                    </div>
                  ) : null}
                  {growthPhotoNotice ? (
                    <p className="minimal-growth-photo-notice" role="status">
                      {growthPhotoNotice}
                    </p>
                  ) : null}
                </div>

                <div className="minimal-growth-fields">
                  <label>
                    <span>{text.growthDate}</span>
                    <input
                      type="date"
                      required
                      value={growthOccurredOn}
                      disabled={creatingGrowthVersion}
                      onChange={(event) => {
                        setGrowthOccurredOn(event.target.value);
                        setGrowthError("");
                      }}
                    />
                  </label>
                  <label>
                    <span>{text.growthNote}</span>
                    <input
                      maxLength={200}
                      value={growthNote}
                      readOnly={creatingGrowthVersion}
                      onChange={(event) => setGrowthNote(event.target.value)}
                      placeholder={text.growthNotePlaceholder}
                    />
                  </label>
                </div>

                {creatingGrowthVersion ? (
                  <p className="minimal-growth-locked-note">
                    {text.growthMomentLocked}
                  </p>
                ) : null}

                <div className="minimal-growth-story-settings">
                  <label>
                    <span>{text.growthReadingStage}</span>
                    <select
                      value={growthReadingStage}
                      onChange={(event) => {
                        setGrowthReadingStage(event.target.value as AgeGroup);
                        setGrowthFactsConfirmed(false);
                      }}
                    >
                      {(["2-3", "4-5", "6-8"] as AgeGroup[]).map((stage) => (
                        <option value={stage} key={stage}>
                          {text.growthReadingOptions[stage]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{text.growthStyle}</span>
                    <select
                      value={growthIllustrationStyle}
                      onChange={(event) =>
                        setGrowthIllustrationStyle(
                          event.target.value as IllustrationStyle,
                        )
                      }
                    >
                      {(
                        ["watercolor", "cartoon", "fairytale"] as IllustrationStyle[]
                      ).map((style) => (
                        <option value={style} key={style}>
                          {text.growthStyleOptions[style]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <fieldset>
                    <legend>{text.growthTreatment}</legend>
                    <div className="minimal-growth-treatment-options">
                      {(
                        [
                          "documentary",
                          "warm-imagination",
                          "fairytale",
                        ] as GrowthStoryTreatment[]
                      ).map((treatment) => (
                        <label
                          className={
                            growthStoryTreatment === treatment ? "selected" : ""
                          }
                          key={treatment}
                        >
                          <input
                            type="radio"
                            name="growth-story-treatment"
                            value={treatment}
                            checked={growthStoryTreatment === treatment}
                            onChange={() => {
                              setGrowthStoryTreatment(treatment);
                              setGrowthFactsConfirmed(false);
                            }}
                          />
                          <strong>{text.growthTreatments[treatment].label}</strong>
                          <small>{text.growthTreatments[treatment].hint}</small>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>

                <section
                  className="minimal-growth-confirmation"
                  aria-labelledby="growth-confirmation-title"
                >
                  <div className="minimal-growth-confirmation-heading">
                    <strong id="growth-confirmation-title">
                      {text.growthConfirmTitle}
                    </strong>
                    <span>{text.growthConfirmHint}</span>
                  </div>
                  <label>
                    <span>{text.growthFacts}</span>
                    <textarea
                      value={growthParentFacts}
                      readOnly={creatingGrowthVersion}
                      onChange={(event) => {
                        setGrowthParentFacts(event.target.value);
                        setGrowthFactsConfirmed(false);
                      }}
                      maxLength={MAX_GROWTH_CONFIRMATION_LENGTH}
                      placeholder={text.growthFactsPlaceholder}
                    />
                    <small>{text.growthFactsHint}</small>
                  </label>
                  <label>
                    <span>{text.growthImaginations}</span>
                    <textarea
                      value={growthAllowedImaginations}
                      readOnly={creatingGrowthVersion}
                      onChange={(event) =>
                        {
                          setGrowthAllowedImaginations(event.target.value);
                          setGrowthFactsConfirmed(false);
                        }
                      }
                      maxLength={MAX_GROWTH_CONFIRMATION_LENGTH}
                      placeholder={text.growthImaginationsPlaceholder}
                    />
                    <small>{text.growthImaginationsHint}</small>
                  </label>
                  <label className="minimal-growth-confirm-check">
                    <input
                      type="checkbox"
                      checked={growthFactsConfirmed}
                      onChange={(event) => {
                        setGrowthFactsConfirmed(event.target.checked);
                        setGrowthError("");
                      }}
                    />
                    <span>{text.growthConfirmCheck}</span>
                  </label>
                </section>

                {growthError ? (
                  <p className="minimal-growth-error" role="alert">{growthError}</p>
                ) : null}
                <div className="minimal-growth-footer">
                  <span>{text.growthPrivacy}</span>
                  <Link href="/me">{text.growthLibrary}</Link>
                </div>
              </>
            ) : null}
          </div>
        </details>

        {homeHero || creatingGrowthVersion ? null : growthEnabled ? (
          <button
            type="button"
            className="minimal-imagination-switch"
            onClick={() => {
              setGrowthEnabled(false);
              setGrowthError("");
            }}
          >
            {locale === "zh" ? "只创作想象故事" : "Create an imaginary story instead"}
          </button>
        ) : (
          <button
            type="button"
            className="minimal-imagination-switch"
            onClick={() => {
              setGrowthEnabled(true);
              setGrowthError("");
            }}
          >
            {locale === "zh" ? "切换到成长记录" : "Switch to a growth record"}
          </button>
        )}

        <span className="minimal-tools-separator" aria-hidden="true" />
        <p className="minimal-free-note">
          {text.hint(remainingFreeGenerations, freeGenerationLimit)}
        </p>
        <span className="minimal-tools-separator" aria-hidden="true" />

        <details className="minimal-tool minimal-subscribe-tool" name="minimal-tools">
          <summary>{text.subscribeShort}</summary>
          <div className="minimal-tool-panel minimal-subscribe-panel">
            <form className="minimal-subscribe" onSubmit={handleSubscribe}>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={text.emailPlaceholder}
                required
                maxLength={254}
                aria-label={text.emailPlaceholder}
              />
              <button type="submit" disabled={subscriptionStatus === "loading"}>
                {subscriptionStatus === "loading" ? text.subscribing : text.subscribe}
              </button>
            </form>
            <p className="minimal-subscribe-note">{subscriptionMessage || text.privacy}</p>
          </div>
        </details>
        </div>
      ) : null}

      {turnstileEnabled ? (
        <div className={`minimal-turnstile-wrap${turnstileToken ? " verified" : ""}`}>
          {!turnstileToken && !verificationFailed && message !== text.verify && (
            <span className="verification-status" role="status">
              {locale === "zh" ? "正在进行安全验证，可继续填写故事…" : "Checking security. You can keep writing…"}
            </span>
          )}
          <div className="minimal-turnstile" ref={turnstileContainerRef} />
          {verificationFailed && (
            <span role="alert">
              {locale === "zh" ? "安全验证未完成，请重试。若仍失败，请检查网络或内容拦截设置。" : "Verification failed. Retry or check your connection and content blockers."}
            </span>
          )}
          {!turnstileToken && (verificationFailed || message === text.verify) && (
            <button type="button" className="verify-retry" onClick={retryVerification}>
              {locale === "zh" ? "重新验证 · 保留输入" : "Retry verification · Keep draft"}
            </button>
          )}
          {turnstileToken ? (
            <span className="minimal-turnstile-ok">
              <span aria-hidden="true">✓</span>
              {locale === "zh" ? "已通过安全验证" : "Security check passed"}
            </span>
          ) : null}
        </div>
      ) : null}

      {identityOpen && (!sourceBookId || (personalizationContext && personalizationDraft)) ? (
        <StoryCastDialog
          key={personalizationDraft?.id}
          idea={pendingIdea}
          retryCast={retrySettings?.retryCast}
          locale={locale}
          isLoggedIn={Boolean(familyUserId)}
          familyChoices={familyChoices}
          familyUrls={familyUrls}
          adaptation={personalizationContext && personalizationDraft ? {
            title: personalizationContext.storySpec.sourceTitle,
            defaultIdea: personalizationContext.suggestedPrompt,
            savedLead: personalizationDraft.anchor?.characterId,
            previewSavedCharacter,
          } : undefined}
          showGrowthOption={Boolean(homeHero && !sourceBookId)}
          initialGrowthEnabled={growthEnabled}
          initialStyle={retrySettings?.style ?? personalizationDraft?.selectedStyle ?? (growthEnabled ? growthIllustrationStyle : continuationStyle || "watercolor")}
          initialAgeGroup={retrySettings?.ageGroup ?? sourceSpec?.ageGroup ?? (growthEnabled ? growthReadingStage : "4-5")}
          initialPageCount={retrySettings?.pageCount ?? sourceSpec?.storyBeats.length}
          initialLanguage={retrySettings?.language ?? (locale === "zh" ? "zh-en" : "en-zh")}
          submitting={submitting}
          externalError={identityError}
          turnstilePending={turnstileEnabled && !turnstileToken}
          onClearExternalError={() => setIdentityError("")}
          onRetryTurnstile={retryVerification}
          onClose={() => { clickId.current = undefined; setIdentityOpen(false); }}
          onLoginClick={(event) =>
            openLoginModalFromLink(event, openLoginModal, {
              locale,
              variant: "family",
            })
          }
          onUseFirstPerson={(options) => {
            if (turnstileEnabled && !turnstileToken) {
              if (widgetIdRef.current && window.turnstile) {
                window.turnstile.reset(widgetIdRef.current);
              }
              setIdentityError(
                locale === "zh"
                  ? "安全验证正在自动刷新，请等待 1–2 秒后重试；若仍未通过请关闭弹窗完成验证。"
                  : "Security check is refreshing—please retry in 1–2 seconds, or close this dialog to verify.",
              );
              return;
            }
            setGrowthEnabled(false);
            setGrowthFactsConfirmed(false);
            setGrowthError("");
            setIdentityError("");
            void (async () => {
              setSubmitting(true);
              let generateRequestSent = false;
              try {
                generateRequestSent = true;
                await onSubmit({
                  childName: locale === "zh" ? "我" : "I",
                  narrativePerspective: "first-person",
                  ageGroup: options.ageGroup,
                  favoriteToy: options.favoriteToy || undefined,
                  theme: "custom",
                  customTheme: pendingIdea,
                  style: options.style,
                  language: options.language,
                  pageCount: options.pageCount,
                  storyReferences:
                    options.storyReferences.length > 0
                      ? options.storyReferences
                      : undefined,
                  supabaseAccessToken: familyAccessToken || undefined,
                  turnstileToken: turnstileEnabled ? turnstileToken : undefined,
                });
                setIdentityOpen(false);
                window.localStorage.removeItem(PENDING_IDENTITY_KEY);
              } catch (error) {
                setIdentityError(
                  error instanceof Error
                    ? error.message
                    : locale === "zh"
                      ? "提交失败，请稍后重试。"
                      : "Failed to start generation. Please try again.",
                );
              } finally {
                setSubmitting(false);
                if (generateRequestSent && widgetIdRef.current && window.turnstile) {
                  window.turnstile.reset(widgetIdRef.current);
                  setTurnstileToken("");
                }
              }
            })();
          }}
          onConfirm={handleCastConfirm}
        />
      ) : null}

    </section>
  );
}
