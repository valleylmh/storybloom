import { credential, hasRegisteredImages, imageModel, imageOptions, imageOrder, registeredImage, withImageSlot, type RegisteredImage } from "./ai/config";
import { recordIllustrationTime, slowIllustrationProvider } from "./illustration-latency";
import { illustrationLimit, isDynamicPool } from "./illustration-dispatch";
import { ImageResponseError, imageLogContext, readImageResponse, imageResponseError, ImageCircuitOpen, withImageCircuit } from "@/lib/image-circuit";
import type {
  GenerationMode,
  IllustrationStyle,
  StoryPage,
  ImageAttemptMetric,
  ImageProvider,
  FamilyCharacterInput,
  StoryVisualBible,
  IllustrationQualityReport,
} from "@/types";
import fs from "node:fs/promises";
import { MAX_STORY_PAGE_COUNT } from "@/lib/story-page-count";
import path from "node:path";
import { getSupabaseAdmin } from "@/lib/email/supabase-admin";
import { getCachedCharacterReferenceDataUri } from "@/lib/storage";
import { formatStoryVisualBible } from "@/lib/story-visual-bible";
import { formatPageWardrobe } from "@/lib/story-wardrobe";
import { hasFamilyCharacterReference } from "@/lib/family-story-characters";
import { getFamilyCharacterLifeStage } from "@/lib/family-character-identity";
import { logGenerationEvent } from "@/lib/generation-observability";
import {
  GenerationProviderError,
  classifyGenerationError,
  type GenerationErrorClass,
} from "@/lib/generation-error";
import {
  createDemoIllustrationQualityReport,
  inspectIllustrationQuality,
} from "@/lib/illustration-quality";
import {
  callMagpieHttpSingleModel,
  magpieRouteModel,
  type MagpieRoute,
  hasMagpieImageConfig,
  requestMagpieMcpImage,
} from "@/lib/magpie-image-mcp-server";

const MAX_IMAGE_ATTEMPTS = 3;
const DEMO_IMAGE_MARKER = "StoryBloom%20Demo";
const DASHSCOPE_ENDPOINT =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const DEFAULT_DASHSCOPE_IMAGE_MODEL = "qwen-image-2.0-pro";
const DEFAULT_DASHSCOPE_IMAGE_SIZE = "512*512";
const DEFAULT_AGNES_IMAGE_ENDPOINT = "https://apihub.agnes-ai.com/v1/images/generations";
const DEFAULT_AGNES_IMAGE_MODEL = "agnes-image-2.1-flash";
const DEFAULT_AGNES_IMAGE_SIZE = "1024x768";
const DEFAULT_AGNES_IMAGE_REQUEST_DELAY_MS = 1_500;
const DEFAULT_AGNES_IMAGE_RETRY_DELAY_MS = 8_000;
const DEFAULT_AGNES_IMAGE_MAX_ATTEMPTS = 2;
const DEFAULT_CPA_IMAGE_MODEL = "gemini-3.1-flash-image";
const DEFAULT_CPA_IMAGE_REQUEST_DELAY_MS = 1_500;
const DEFAULT_CPA_IMAGE_RETRY_DELAY_MS = 8_000;
const DEFAULT_CPA_IMAGE_MAX_ATTEMPTS = 2;
const DEFAULT_CPA_IMAGE_TIMEOUT_MS = 120_000;
const DEFAULT_GPT_IMAGE_MODEL = "gpt-image-2.5-flare";
const DEFAULT_IMAGE_PROVIDER_ORDER =
  "magpie,openai,orbitix,agnes,dashscope";
const DEFAULT_IMAGE_PROVIDER_TIMEOUT_MS = 120_000;
const MAX_IMAGE_PROVIDER_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_IMAGE_DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_IMAGE_RETRY_WAIT_MS = 30_000;
const MAX_CPA_REFERENCE_IMAGES = 10;
const DEFAULT_FAMILY_ASSETS_BUCKET = "family-photos";
const DEFAULT_FAMILY_REFERENCE_DOWNLOAD_MAX_ATTEMPTS = 3;
const DEFAULT_FAMILY_REFERENCE_DOWNLOAD_RETRY_DELAY_MS = 500;
const FAMILY_REFERENCE_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_FAMILY_REFERENCE_CACHE_ENTRIES = 64;
const DEFAULT_IMAGE_REQUEST_DELAY_MS = 22_000;
const DEFAULT_RATE_LIMIT_RETRY_MS = 70_000;
const DEFAULT_NEGATIVE_PROMPT =
  "low resolution, low quality, deformed body, deformed fingers, oversaturated, waxy face, low facial detail, overly glossy, obvious AI artifacts, messy composition, blurry text, distorted text, logo, watermark";
const STORY_SCENE_NEGATIVE_PROMPT =
  "repeated front-facing portrait, passport photo, selfie, bust shot, giant head close-up, empty background, identical pose, identical smile, character blocking the whole scene";
const SAFE_ILLUSTRATION_ERROR = "插图生成失败，请稍后重试。";

const CHARACTER_REFERENCE_FILES: Record<string, string> = {
  "boy-sunshine": "boy-sunshine.png",
  "boy-forest": "boy-forest.png",
  "boy-dreamer": "boy-dreamer.png",
  "girl-starlight": "girl-starlight.png",
  "girl-sprout": "girl-sprout.png",
  "girl-moon": "girl-moon.png",
};

type ImageProviderConfigItem = {
  provider: ImageProvider;
  weight: number;
  explicitWeight: boolean;
};

type GeneratedIllustrationResult = {
  imageUrl: string;
  quality: IllustrationQualityReport;
  provider?: ImageProvider;
  durationMs?: number;
  startedAt?: string;
  completedAt?: string;
  attempts: ImageAttemptMetric[];
};

type IllustrationOptions = {
  storyId?: string;
  pageNumber?: number;
  style?: IllustrationStyle;
  characterReferenceId?: string;
  customCharacterReferenceToken?: string;
  familyCharacters?: FamilyCharacterInput[];
  castIds?: string[];
  wardrobe?: StoryPage["wardrobe"];
  visualBible?: StoryVisualBible;
  referenceCacheKey?: string;
  requestAttempt?: number;
  retry?: boolean;
};

function isRegistered(provider: string): provider is RegisteredImage {
  return provider.startsWith("ai-") && Boolean(registeredImage(provider));
}

function getImageProviderModel(provider: ImageProvider) {
  if (isRegistered(provider)) return registeredImage(provider)!.model;
  switch (provider) {
    case "dashscope":
      return imageModel("dashscope") || process.env.DASHSCOPE_IMAGE_MODEL || DEFAULT_DASHSCOPE_IMAGE_MODEL;
    case "agnes":
      return imageModel("agnes") || process.env.AGNES_IMAGE_MODEL || DEFAULT_AGNES_IMAGE_MODEL;
    case "cpa":
      return imageModel("cpa") || process.env.CPA_IMAGE_MODEL || DEFAULT_CPA_IMAGE_MODEL;
    case "openai":
    case "orbitix":
      return getGptImageConfig(provider).model;
    case "mengmaai":
    case "lupi":
    case "magpie":
      return magpieRouteModel(provider);
  }
}

type ImageReference = {
  dataUri: string;
  label: string;
};

let dashScopeImageQueue: Promise<unknown> = Promise.resolve();
let nextDashScopeImageRequestAt = 0;
const agnesImageQueues = new Map<number, Promise<unknown>>();
const nextAgnesImageRequestAt = new Map<number, number>();
let cpaImageQueue: Promise<unknown> = Promise.resolve();
let nextCpaImageRequestAt = 0;
type GptImageProvider = "cpa" | "openai" | "orbitix" | RegisteredImage;
const gptImageQueues = new Map<GptImageProvider, Promise<unknown>>();
const nextGptImageRequestAt = new Map<GptImageProvider, number>();
const familyReferenceCache = new Map<
  string,
  { dataUri: string; expiresAt: number }
>();
const familyReferenceLoads = new Map<string, Promise<string>>();

export class IllustrationGenerationError extends Error {
  failedPages: number[];
  failedDetails: Array<{ page: number; error: string }>;
  retryable: boolean;

  constructor(
    message: string,
    failedPages: number[],
    retryable = true,
    failedDetails: Array<{ page: number; error: string }> = []
  ) {
    super(message);
    this.name = "IllustrationGenerationError";
    this.failedPages = failedPages;
    this.failedDetails = failedDetails;
    this.retryable = retryable;
  }
}

interface DashScopeGenerationResponse {
  output?: {
    choices?: Array<{
      message?: {
        content?: Array<{
          image?: string;
        }>;
      };
    }>;
  };
  request_id?: string;
  requestId?: string;
  code?: string;
  message?: string;
}

function getDashScopeKey() {
  return process.env.DASHSCOPE_API_KEY || null;
}

export function parseAgnesApiKeys(value = process.env.AGNES_API_KEY || "") {
  const keys: string[] = [];
  const seen = new Set<string>();

  for (const candidate of value.split(",")) {
    const key = candidate.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }

  return keys;
}

export function getAgnesKeyIndexForPage(
  pageNumber: number | undefined,
  keyCount: number,
) {
  if (keyCount <= 0) return null;
  const safePageNumber =
    typeof pageNumber === "number" && Number.isSafeInteger(pageNumber) && pageNumber > 0
      ? pageNumber
      : 1;
  return (safePageNumber - 1) % keyCount;
}

function getAgnesKey(pageNumber?: number) {
  const keys = parseAgnesApiKeys();
  const keyIndex = getAgnesKeyIndexForPage(pageNumber, keys.length);
  if (keyIndex === null) return null;
  return { key: keys[keyIndex], keyIndex };
}

function getCpaImageConfig() {
  const configuredBaseUrl = imageOptions().cpa?.baseUrl ?? process.env.CPA_BASE_URL?.trim();
  return {
    baseUrl: configuredBaseUrl ? configuredBaseUrl.replace(/\/+$/, "") : null,
    apiKey: process.env.CPA_API_KEY || null,
    model: imageModel("cpa") || process.env.CPA_IMAGE_MODEL || DEFAULT_CPA_IMAGE_MODEL,
  };
}

function getGptImageConfig(provider: "openai" | "orbitix") {
  const prefix = provider.toUpperCase();
  const defaultBaseUrl =
    provider === "openai"
      ? "https://api.openai.com/v1"
      : "https://new.orbitix.site/v1";
  return {
    baseUrl: (imageOptions()[provider]?.baseUrl || process.env[`${prefix}_BASE_URL`]?.trim() || defaultBaseUrl).replace(
      /\/+$/, "",
    ),
    apiKey: process.env[`${prefix}_API_KEY`]?.trim() || null,
    model: imageModel(provider) || process.env[`${prefix}_IMAGE_MODEL`]?.trim() || DEFAULT_GPT_IMAGE_MODEL,
    size: imageOptions()[provider]?.size || process.env[`${prefix}_IMAGE_SIZE`]?.trim() || "1024x1024",
  };
}

function isImageProvider(value: string): value is ImageProvider {
  return (
    isRegistered(value) ||
    value === "dashscope" ||
    value === "agnes" ||
    value === "cpa" ||
    value === "openai" ||
    value === "orbitix" ||
    value === "mengmaai" ||
    value === "lupi" ||
    value === "magpie"
  );
}

function hasProviderKey(provider: ImageProvider) {
  if (isRegistered(provider)) return Boolean(credential(registeredImage(provider)!));
  if (provider === "openai" || provider === "orbitix") {
    return Boolean(getGptImageConfig(provider).apiKey);
  }

  if (provider === "dashscope") {
    return Boolean(getDashScopeKey());
  }

  if (provider === "agnes") {
    return Boolean(getAgnesKey());
  }

  if (provider === "cpa") {
    const config = getCpaImageConfig();
    return Boolean(config.apiKey && config.baseUrl);
  }

  if (provider === "magpie" || provider === "mengmaai" || provider === "lupi") {
    return hasMagpieImageConfig();
  }

  return false;
}

function parseImageProviderConfig(configured: string) {
  const rawProviders = configured
    .split(/[,\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  return rawProviders.flatMap((item): ImageProviderConfigItem[] => {
    const [rawProvider, rawWeight] = item.split(/[:=]/);
    const provider = rawProvider?.trim().toLowerCase();
    const explicitWeight = rawWeight !== undefined && rawWeight.trim().length > 0;
    const weight = explicitWeight ? Number.parseInt(rawWeight.trim(), 10) : 1;

    if (!provider || !isImageProvider(provider) || !Number.isFinite(weight) || weight <= 0) {
      return [];
    }

    return [{ provider, weight, explicitWeight }];
  });
}

function hasExplicitProviderWeights(configured: string) {
  return parseImageProviderConfig(configured).some((item) => item.explicitWeight);
}

function getImageProviderOrderConfig() {
  const order = imageOrder(false);
  if (order !== undefined) return order;
  return (
    process.env.IMAGE_PROVIDER_ORDER ||
    process.env.IMAGE_PROVIDER ||
    DEFAULT_IMAGE_PROVIDER_ORDER
  );
}

function getImageToImageProviderOrderConfig() {
  return imageOrder(true) ?? (process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER || "magpie,openai,orbitix,agnes");
}

function getImageProviderOrder() {
  const configuredProviders = parseImageProviderConfig(getImageProviderOrderConfig()).map(
    (item) => item.provider
  ).filter(
    (provider) => provider !== "cpa" || isCpaGptImageModel(getCpaImageConfig().model),
  );
  const providers =
    configuredProviders.length > 0 || imageOrder(false) !== undefined
      ? configuredProviders
      : parseImageProviderConfig(DEFAULT_IMAGE_PROVIDER_ORDER).map((item) => item.provider);
  const seen = new Set<ImageProvider>();
  const validProviders: ImageProvider[] = [];

  for (const provider of providers) {
    if (isImageProvider(provider) && !seen.has(provider)) {
      seen.add(provider);
      validProviders.push(provider);
    }
  }

  return validProviders;
}

function getWeightedImageToImageProviders() {
  const providers: ImageProvider[] = [];
  for (const { provider, weight } of parseImageProviderConfig(
    getImageToImageProviderOrderConfig()
  )) {
    if (
      !(isRegistered(provider) ? registeredImage(provider)?.supportsReference : ["agnes", "cpa", "openai", "orbitix", "magpie", "mengmaai", "lupi"].includes(provider)) ||
      !hasProviderKey(provider)
    ) {
      continue;
    }
    providers.push(...Array.from({ length: weight }, () => provider));
  }
  return providers;
}

function getConfiguredImageToImageProviders() {
  return uniqueAvailableProviders(getWeightedImageToImageProviders());
}

function getImageToImageFallbackOrder(preferredProvider?: ImageProvider) {
  const configuredProviders = getConfiguredImageToImageProviders();
  if (!preferredProvider || !configuredProviders.includes(preferredProvider)) {
    return configuredProviders;
  }
  return [
    preferredProvider,
    ...configuredProviders.filter((provider) => provider !== preferredProvider),
  ];
}

function getConfiguredImageProviders() {
  return getImageProviderOrder().filter(hasProviderKey);
}

function getWeightedImageProviders() {
  const configured = getImageProviderOrderConfig();
  const providers: ImageProvider[] = [];

  for (const { provider, weight } of parseImageProviderConfig(configured)) {
    if (
      (provider === "cpa" && !isCpaGptImageModel(getCpaImageConfig().model)) ||
      !hasProviderKey(provider)
    ) {
      continue;
    }

    providers.push(...Array.from({ length: weight }, () => provider));
  }

  return providers;
}

function uniqueAvailableProviders(providers: ImageProvider[]) {
  const seen = new Set<ImageProvider>();
  const availableProviders: ImageProvider[] = [];

  for (const provider of providers) {
    if (!seen.has(provider) && hasProviderKey(provider)) {
      seen.add(provider);
      availableProviders.push(provider);
    }
  }

  return availableProviders;
}

function getProviderFallbackOrder(
  preferredProvider?: ImageProvider,
  fallbackProviders?: ImageProvider[]
) {
  if (hasRegisteredImages()) {
    const configured = getConfiguredImageProviders();
    if (fallbackProviders?.length) return fallbackProviders.filter(id => configured.includes(id));
    if (!preferredProvider || !configured.includes(preferredProvider)) return configured;
    return [preferredProvider, ...configured.filter(id => id !== preferredProvider)];
  }
  if (fallbackProviders?.length) {
    return uniqueAvailableProviders(fallbackProviders);
  }

  const configuredProviders = getConfiguredImageProviders();
  if (!preferredProvider || !hasProviderKey(preferredProvider)) {
    return configuredProviders;
  }

  return [
    preferredProvider,
    ...configuredProviders.filter((provider) => provider !== preferredProvider),
  ];
}

function getProviderPlan(pageCount: number) {
  const configured = getImageProviderOrderConfig();
  if (!hasExplicitProviderWeights(configured)) {
    const primary = getConfiguredImageProviders()[0];
    return primary ? Array.from({ length: pageCount }, () => primary) : [];
  }

  const weightedProviders = getWeightedImageProviders();
  const providers = weightedProviders.length > 0 ? weightedProviders : getConfiguredImageProviders();

  if (providers.length === 0) {
    return [];
  }

  return Array.from(
    { length: pageCount },
    (_, index) => providers[index % providers.length],
  );
}

export function getProviderForPage(pageNumber: number, pageCount = MAX_STORY_PAGE_COUNT) {
  const plan = getProviderPlan(pageCount);
  if (plan.length === 0) {
    return undefined;
  }

  return plan[Math.max(0, pageNumber - 1) % plan.length];
}

export function getImageToImageProviderForPage(pageNumber: number, pageCount = MAX_STORY_PAGE_COUNT) {
  const configured = getImageToImageProviderOrderConfig();
  if (!hasExplicitProviderWeights(configured)) {
    return getConfiguredImageToImageProviders()[0];
  }

  const providers = getWeightedImageToImageProviders();
  if (providers.length === 0) {
    return undefined;
  }
  const plan = Array.from(
    { length: pageCount },
    (_, index) => providers[index % providers.length]
  );
  return plan[Math.max(0, pageNumber - 1) % plan.length];
}

export async function getSlowIllustrationProvider(reference: boolean) {
  const pool = reference ? getConfiguredImageToImageProviders() : getConfiguredImageProviders();
  if (pool.length < 4 || !isDynamicPool(new Set(pool))) return undefined;
  return slowIllustrationProvider(pool, p => getImageProviderModel(p) ?? p);
}

function hasPhotoFamilyCharacters(options?: IllustrationOptions) {
  return getPageFamilyCharacters(options).some(hasFamilyCharacterReference);
}

function hasCustomCharacterReference(options?: IllustrationOptions) {
  return Boolean(options?.customCharacterReferenceToken);
}

function getPageFamilyCharacters(options?: IllustrationOptions) {
  const castIds = new Set(options?.castIds ?? []);
  return (options?.familyCharacters ?? []).filter((character) => castIds.has(character.id));
}

function validatePrivateAssetPath(assetPath: string) {
  const normalized = assetPath.trim();
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.split("/").includes("..") ||
    /^[a-z][a-z0-9+.-]*:/i.test(normalized)
  ) {
    throw new Error("Invalid family reference asset path.");
  }
  return normalized;
}

async function getPrivateFamilyReferenceImages(options?: IllustrationOptions) {
  const characters = getPageFamilyCharacters(options);
  const seenPaths = new Set<string>();
  const primaryReferences: Array<{ assetPath: string; label: string }> = [];
  const secondaryReferences: Array<{ assetPath: string; label: string }> = [];

  for (const character of characters) {
    const adult = getFamilyCharacterLifeStage(character.relation) === "adult";
    const sourcePath = character.sourceReferenceAssetPath
      ? validatePrivateAssetPath(character.sourceReferenceAssetPath)
      : null;
    const canonicalPath = character.canonicalReferenceAssetPath
      ? validatePrivateAssetPath(character.canonicalReferenceAssetPath)
      : null;
    const legacyPath = character.referenceAssetPath
      ? validatePrivateAssetPath(character.referenceAssetPath)
      : null;
    const primaryPath = sourcePath || canonicalPath || legacyPath;

    if (primaryPath && !seenPaths.has(primaryPath)) {
      seenPaths.add(primaryPath);
      primaryReferences.push({
        assetPath: primaryPath,
        label: sourcePath === primaryPath
          ? `CHARACTER ${character.id} (${character.name}) — REAL PHOTO IDENTITY REFERENCE. Match face, hair and actual ${adult ? "adult age, height and build" : "age and proportions"}. Clothing comes from the page wardrobe.`
          : `CHARACTER ${character.id} (${character.name}) — CANONICAL CARTOON REFERENCE. Match face, hair and rendering style. Preserve ${adult ? "adult" : "actual"} proportions. Clothing comes from the page wardrobe.`,
      });
    }

    if (sourcePath && canonicalPath && !seenPaths.has(canonicalPath)) {
      seenPaths.add(canonicalPath);
      secondaryReferences.push({
        assetPath: canonicalPath,
        label: adult
          ? `CHARACTER ${character.id} (${character.name}) — CANONICAL CARTOON STYLE REFERENCE. Match hair and material style, keep adult proportions from the photo.`
          : `CHARACTER ${character.id} (${character.name}) — CANONICAL CARTOON BODY AND STYLE REFERENCE. Match hairstyle, proportions and illustrated likeness.`,
      });
    }
  }

  const references = [...primaryReferences, ...secondaryReferences].slice(
    0,
    MAX_CPA_REFERENCE_IMAGES,
  );
  if (references.length === 0) {
    return [];
  }

  const bucket = process.env.SUPABASE_FAMILY_ASSETS_BUCKET || DEFAULT_FAMILY_ASSETS_BUCKET;
  return Promise.all(
    references.map(async ({ assetPath, label }) => {
      return {
        dataUri: await getPrivateFamilyReferenceDataUri(
          bucket,
          assetPath,
          options?.referenceCacheKey,
        ),
        label,
      };
    })
  );
}

async function downloadPrivateFamilyReferenceDataUri(
  bucket: string,
  assetPath: string,
) {
  const maxAttempts = Math.max(
    1,
    getPositiveIntegerEnv(
      "FAMILY_REFERENCE_DOWNLOAD_MAX_ATTEMPTS",
      DEFAULT_FAMILY_REFERENCE_DOWNLOAD_MAX_ATTEMPTS,
    ),
  );
  const retryDelay = getPositiveIntegerEnv(
    "FAMILY_REFERENCE_DOWNLOAD_RETRY_DELAY_MS",
    DEFAULT_FAMILY_REFERENCE_DOWNLOAD_RETRY_DELAY_MS,
  );
  let lastErrorClass: GenerationErrorClass = "storage_unavailable";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const { data, error } = await getSupabaseAdmin().storage
        .from(bucket)
        .download(assetPath);
      if (error || !data) {
        throw new GenerationProviderError("storage_unavailable");
      }

      const contentType = data.type || "image/jpeg";
      if (!new Set(["image/jpeg", "image/png", "image/webp"]).has(contentType)) {
        throw new Error("Family reference image must be JPEG, PNG, or WebP.");
      }
      if (data.size > 8 * 1024 * 1024) {
        throw new Error("Family reference image exceeds 8 MB.");
      }

      const bytes = Buffer.from(await data.arrayBuffer());
      return `data:${contentType};base64,${bytes.toString("base64")}`;
    } catch (error) {
      lastErrorClass = classifyGenerationError(error);
      if (attempt < maxAttempts) {
        await sleep(retryDelay * attempt);
      }
    }
  }

  throw new GenerationProviderError(
    lastErrorClass === "unknown" ? "storage_unavailable" : lastErrorClass,
    "Unable to load family reference image.",
  );
}

function rememberFamilyReference(cacheKey: string, dataUri: string) {
  if (familyReferenceCache.size >= MAX_FAMILY_REFERENCE_CACHE_ENTRIES) {
    const oldestKey = familyReferenceCache.keys().next().value;
    if (oldestKey) familyReferenceCache.delete(oldestKey);
  }
  familyReferenceCache.set(cacheKey, {
    dataUri,
    expiresAt: Date.now() + FAMILY_REFERENCE_CACHE_TTL_MS,
  });
}

async function getPrivateFamilyReferenceDataUri(
  bucket: string,
  assetPath: string,
  referenceCacheKey?: string,
) {
  const cacheKey = `${referenceCacheKey || "request"}:${bucket}:${assetPath}`;
  const cached = referenceCacheKey ? familyReferenceCache.get(cacheKey) : null;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.dataUri;
  }
  if (cached) familyReferenceCache.delete(cacheKey);

  const activeLoad = familyReferenceLoads.get(cacheKey);
  if (activeLoad) return activeLoad;

  const load = downloadPrivateFamilyReferenceDataUri(bucket, assetPath)
    .then((dataUri) => {
      if (referenceCacheKey) rememberFamilyReference(cacheKey, dataUri);
      return dataUri;
    })
    .finally(() => {
      familyReferenceLoads.delete(cacheKey);
    });
  familyReferenceLoads.set(cacheKey, load);
  return load;
}

async function getCustomCharacterReferenceImage(options?: IllustrationOptions) {
  const token = options?.customCharacterReferenceToken?.trim();
  if (!token) {
    return null;
  }
  const image = await getCachedCharacterReferenceDataUri(token);
  if (!image) {
    throw new Error("Custom character reference expired. Upload the photo again.");
  }
  return image;
}

async function getImageToImageReferenceImages(options?: IllustrationOptions) {
  const customReference = await getCustomCharacterReferenceImage(options);
  const familyCharacters = getPageFamilyCharacters(options).filter(
    character => !(customReference && character.isProtagonist),
  );
  const customReferences = customReference ? [{
    dataUri: customReference,
    label: "MAIN CHARACTER — UPLOADED IDENTITY REFERENCE. Match face, age, hair and distinctive features. Use the written scene outfit.",
  }] : [];
  const storyAnchorCandidates = await Promise.all(
    familyCharacters.flatMap((character) =>
      character.storyReferenceToken
        ? [
            getCachedCharacterReferenceDataUri(character.storyReferenceToken).then(
              (dataUri): ImageReference | null => {
                if (!dataUri) {
                  logGenerationEvent(
                    {
                      operation: "illustration.reference",
                      story: options?.storyId,
                      page: options?.pageNumber,
                      status: "expired",
                      errorClass: "not_found",
                    },
                    "warn",
                  );
                  // Do not let concurrent pages silently lose a shared visual anchor.
                  if (illustrationLimit() >= 3) {
                    throw new GenerationProviderError("not_found", "Story reference expired.");
                  }
                  return null;
                }
                const rel = character.relation.trim().toLowerCase();
                const isScene =
                  rel === "场景" || rel === "scene" || rel === "setting" || rel === "background";
                const isObjectProp =
                  rel === "玩具" ||
                  rel === "物件" ||
                  rel === "道具" ||
                  rel === "toy" ||
                  rel === "object" ||
                  rel === "prop";
                const isPet = rel === "宠物" || rel === "pet";
                const label = isScene
                  ? `SCENE ${character.id} (${character.name}) — BACKGROUND / ENVIRONMENT REFERENCE ONLY. Match the room layout, furniture, floor/ground, colors, and lighting of this setting. Ignore any people appearing in this reference photo.`
                  : isObjectProp
                    ? `OBJECT ${character.id} (${character.name}) — KEY STORY PROP REFERENCE. Match its exact shape, colors, materials, and distinctive details.`
                    : isPet
                      ? `PET ${character.id} (${character.name}) — PET REFERENCE. Match its species, fur/color markings, ears, tail, and proportions.`
                      : `CHARACTER ${character.id} (${character.name}) — STORY CHARACTER ANCHOR. Match this illustrated likeness and proportions. The written page outfit takes priority over clothes in this image.`;
                return {
                  dataUri,
                  label,
                };
              },
            ),
          ]
        : [],
    ),
  );
  const storyAnchors = storyAnchorCandidates.filter(
    (reference): reference is ImageReference => Boolean(reference),
  );
  const familyReferences = await getPrivateFamilyReferenceImages({ ...options, familyCharacters });
  return [...customReferences, ...storyAnchors, ...familyReferences].slice(
    0,
    MAX_CPA_REFERENCE_IMAGES,
  );
}

async function getCharacterReferenceImage(referenceId?: string) {
  if (!referenceId) {
    return null;
  }

  const fileName = CHARACTER_REFERENCE_FILES[referenceId];
  if (!fileName) {
    return null;
  }

  if (process.env.STORYBLOOM_WORKER_ASSETS === "1") {
    const binding = (await import("../../cloudflare/studio/runtime")).assets.getStore();
    if (!binding) throw new GenerationProviderError("configuration");
    const response = await binding.fetch(new Request(new URL("/characters/" + fileName, process.env.NEXT_PUBLIC_APP_URL || "https://assets.invalid")));
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
      throw new GenerationProviderError("not_found");
    }
    return "data:image/png;base64," + Buffer.from(await response.arrayBuffer()).toString("base64");
  }
  const imagePath = path.join(process.cwd(), "public", "characters", fileName);
  const bytes = await fs.readFile(imagePath);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

function getPalette(style: IllustrationStyle) {
  switch (style) {
    case "cartoon":
      return {
        bgStart: "#ffe08a",
        bgEnd: "#ff9f68",
        frame: "#8b3d1f",
        accent: "#ff5d5d",
      };
    case "fairytale":
      return {
        bgStart: "#cab8ff",
        bgEnd: "#7bc6ff",
        frame: "#3f2b73",
        accent: "#ffd66b",
      };
    default:
      return {
        bgStart: "#f7d9c4",
        bgEnd: "#c8e7d0",
        frame: "#6d4c41",
        accent: "#e97a5b",
      };
  }
}

function canUseDemoImages() {
  return (
    process.env.STORYBLOOM_ALLOW_DEMO_IMAGES === "1" ||
    process.env.NODE_ENV !== "production"
  );
}

function getImageConcurrency() {
  const configured = imageOptions().concurrency;
  if (configured !== undefined) return configured;
  const parsed = Number.parseInt(
    process.env.IMAGE_GENERATION_CONCURRENCY ?? process.env.DASHSCOPE_IMAGE_CONCURRENCY ?? "1",
    10
  );
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function getPositiveIntegerEnv(name: string, fallback: number) {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function magpieTimeout(route: MagpieRoute) {
  const options = imageOptions();
  return options[route]?.timeoutMs ?? options.magpie?.timeoutMs ??
    getBoundedImageTimeoutMs("MAGPIE_IMAGE_TIMEOUT_MS", 180_000);
}

function getBoundedImageTimeoutMs(
  name: string,
  fallback = DEFAULT_IMAGE_PROVIDER_TIMEOUT_MS,
) {
  return Math.min(
    Math.max(1_000, getPositiveIntegerEnv(name, fallback)),
    MAX_IMAGE_PROVIDER_TIMEOUT_MS,
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRateLimitError(error: unknown) {
  return classifyGenerationError(error) === "rate_limit";
}

function getRetryAfterMs(response: Response) {
  const retryAfter = response.headers.get("retry-after");
  if (!retryAfter) {
    return null;
  }

  const seconds = Number.parseInt(retryAfter, 10);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const dateMs = Date.parse(retryAfter);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - Date.now()) : null;
}

async function waitForImageProviderRetry(delayMs: number, timeoutMs: number) {
  // Long upstream cooldowns must return control before the Vercel function expires.
  // Do not shorten Retry-After and send a request while the provider is still cooling down.
  if (delayMs > Math.min(timeoutMs, MAX_IMAGE_RETRY_WAIT_MS)) return false;
  await sleep(delayMs);
  return true;
}

// A skipped queue entry sent nothing and must not delay the next page.
async function runImageTask<T>(task: () => Promise<T>, markSent: () => void) {
  try {
    const result = await task();
    markSent();
    return result;
  } catch (error) {
    if (!(error instanceof ImageCircuitOpen)) markSent();
    throw error;
  }
}

async function withDashScopeImageThrottle<T>(task: () => Promise<T>): Promise<T> {
  const requestDelay = imageOptions().dashscope?.requestDelayMs ?? getPositiveIntegerEnv(
    "DASHSCOPE_IMAGE_REQUEST_DELAY_MS",
    DEFAULT_IMAGE_REQUEST_DELAY_MS
  );

  const run = dashScopeImageQueue.then(async () => {
    const waitMs = Math.max(0, nextDashScopeImageRequestAt - Date.now());
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    return runImageTask(task, () => { nextDashScopeImageRequestAt = Date.now() + requestDelay; });
  });

  dashScopeImageQueue = run.catch(() => undefined);
  return run;
}

async function withAgnesImageThrottle<T>(
  keyIndex: number,
  task: () => Promise<T>,
): Promise<T> {
  const requestDelay = imageOptions().agnes?.requestDelayMs ?? getPositiveIntegerEnv(
    "AGNES_IMAGE_REQUEST_DELAY_MS",
    DEFAULT_AGNES_IMAGE_REQUEST_DELAY_MS
  );

  const previousQueue = agnesImageQueues.get(keyIndex) || Promise.resolve();
  const run = previousQueue.then(async () => {
    const waitMs = Math.max(
      0,
      (nextAgnesImageRequestAt.get(keyIndex) || 0) - Date.now(),
    );
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    return runImageTask(task, () => { nextAgnesImageRequestAt.set(keyIndex, Date.now() + requestDelay); });
  });

  agnesImageQueues.set(keyIndex, run.catch(() => undefined));
  return run;
}

async function withCpaImageThrottle<T>(task: () => Promise<T>): Promise<T> {
  const requestDelay = imageOptions().cpa?.requestDelayMs ?? getPositiveIntegerEnv(
    "CPA_IMAGE_REQUEST_DELAY_MS",
    DEFAULT_CPA_IMAGE_REQUEST_DELAY_MS
  );

  const run = cpaImageQueue.then(async () => {
    const waitMs = Math.max(0, nextCpaImageRequestAt - Date.now());
    if (waitMs > 0) {
      await sleep(waitMs);
    }

    return runImageTask(task, () => { nextCpaImageRequestAt = Date.now() + requestDelay; });
  });

  cpaImageQueue = run.catch(() => undefined);
  return run;
}

async function withGptImageThrottle<T>(
  provider: GptImageProvider,
  task: () => Promise<T>,
): Promise<T> {
  if (provider === "cpa") return withCpaImageThrottle(task);
  const configured = provider === "orbitix" || provider === "openai" ? imageOptions()[provider] : undefined;
  const requestDelay = configured?.requestDelayMs ?? getPositiveIntegerEnv(
    `${provider.toUpperCase()}_IMAGE_REQUEST_DELAY_MS`,
    DEFAULT_CPA_IMAGE_REQUEST_DELAY_MS,
  );
  const run = (gptImageQueues.get(provider) || Promise.resolve()).then(async () => {
    const waitMs = Math.max(0, (nextGptImageRequestAt.get(provider) || 0) - Date.now());
    if (waitMs > 0) await sleep(waitMs);
    return runImageTask(task, () => { nextGptImageRequestAt.set(provider, Date.now() + requestDelay); });
  });
  gptImageQueues.set(provider, run.catch(() => undefined));
  return run;
}

function truncateForDashScope(prompt: string) {
  const maxLength = 1800;
  const characters = Array.from(prompt.replace(/\s+/g, " ").trim());
  if (characters.length <= maxLength) {
    return characters.join("");
  }

  return characters.slice(0, maxLength).join("");
}

function truncateForImagePrompt(prompt: string) {
  const maxLength = 1600;
  const characters = Array.from(prompt.replace(/\s+/g, " ").trim());
  if (characters.length <= maxLength) {
    return characters.join("");
  }

  return characters.slice(0, maxLength).join("");
}

function truncateForCpaPrompt(prompt: string) {
  const maxLength = 6000;
  const characters = Array.from(prompt.replace(/\s+/g, " ").trim());
  if (characters.length <= maxLength) {
    return characters.join("");
  }

  return characters.slice(0, maxLength).join("");
}

export function isDemoImageUrl(imageUrl?: string) {
  return Boolean(imageUrl?.startsWith("data:image/svg+xml") && imageUrl.includes(DEMO_IMAGE_MARKER));
}

export function createDemoImage(prompt: string, pageNumber: number, style: IllustrationStyle) {
  const palette = getPalette(style);
  const title = prompt.slice(0, 72).replace(/[<>&"]/g, " ");
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${palette.bgStart}" />
          <stop offset="100%" stop-color="${palette.bgEnd}" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="56" fill="url(#bg)" />
      <circle cx="810" cy="220" r="120" fill="${palette.accent}" opacity="0.25" />
      <circle cx="220" cy="820" r="160" fill="#ffffff" opacity="0.2" />
      <rect x="72" y="72" width="880" height="880" rx="44" fill="rgba(255,255,255,0.18)" stroke="${palette.frame}" stroke-width="10" />
      <text x="512" y="190" text-anchor="middle" font-size="56" font-family="Arial, sans-serif" fill="${palette.frame}" font-weight="700">StoryBloom Demo</text>
      <text x="512" y="315" text-anchor="middle" font-size="200" font-family="Arial, sans-serif" fill="${palette.frame}" font-weight="700">${pageNumber}</text>
      <foreignObject x="124" y="420" width="776" height="320">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-family: Arial, sans-serif; color: ${palette.frame}; font-size: 34px; line-height: 1.5; text-align: center; padding: 24px;">
          ${title}
        </div>
      </foreignObject>
    </svg>
  `;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function createDemoPages(pages: StoryPage[], style: IllustrationStyle) {
  const pageCount = pages.length;
  return pages.map((page) => ({
    ...page,
    imageUrl: createDemoImage(page.illustrationPrompt, page.page, style),
    imageStatus: "demo" as const,
    imagePlannedProvider: page.imagePlannedProvider || getProviderForPage(page.page, pageCount),
    imageAttempts: [],
    imageQuality: createDemoIllustrationQualityReport(),
  }));
}

async function downloadImageAsDataUrl(imageUrl: string) {
  if (imageUrl.startsWith("data:")) {
    return imageUrl;
  }

  const response = await fetch(imageUrl, {
    signal: AbortSignal.timeout(
      imageOptions().downloadTimeoutMs ?? getBoundedImageTimeoutMs(
        "IMAGE_DOWNLOAD_TIMEOUT_MS",
        DEFAULT_IMAGE_DOWNLOAD_TIMEOUT_MS,
      ),
    ),
  });
  if (!response.ok) {
    throw new Error(`Image download failed: HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "image/png";
  const bytes = Buffer.from(await response.arrayBuffer());
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

function extractImageUrl(data: DashScopeGenerationResponse) {
  return data.output?.choices?.[0]?.message?.content?.find((item) => item.image)?.image;
}

interface AgnesImageGenerationResponse {
  data?: Array<{
    b64_json?: string;
    base64?: string;
    image?: string;
    url?: string;
  }>;
  b64_json?: string;
  base64?: string;
  image?: string;
  url?: string;
  error?: {
    message?: string;
    code?: string;
  };
  message?: string;
  code?: string;
}

interface CpaImageGenerationResponse {
  choices?: Array<{
    message?: {
      content?: string;
      images?: Array<{ image_url?: { url?: string } }>;
    };
  }>;
  data?: Array<{
    b64_json?: string;
    url?: string;
  }>;
  error?: {
    message?: string;
    code?: string;
    type?: string;
  };
  errors?: Array<{ message?: string }>;
}

function normalizeBase64Image(value: string, fallbackType = "image/png") {
  if (value.startsWith("data:")) {
    return value;
  }

  return `data:${fallbackType};base64,${value}`;
}

function extractAgnesImage(data: AgnesImageGenerationResponse) {
  const firstImage = data.data?.[0];
  const base64Image =
    firstImage?.b64_json ||
    firstImage?.base64 ||
    firstImage?.image ||
    data.b64_json ||
    data.base64 ||
    data.image;

  if (base64Image) {
    return normalizeBase64Image(base64Image);
  }

  return firstImage?.url || data.url || null;
}

// Check admission inside the throttle so queued pages and retries observe
// failures from the request ahead of them. Never replay a paid download.
async function requestImageHttp<T>(input: {
  provider: ImageProvider;
  model: string;
  throttle: (task: () => Promise<string>) => Promise<string>;
  send: () => Promise<Response>;
  extract: (data: T) => string | null | undefined;
  maxAttempts?: number;
  retryDelay?: number;
  timeoutMs?: number;
  retryTransport?: boolean;
  inlineOnly?: boolean;
}): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    let retryMs: number | undefined;
    try {
      return await input.throttle(() => withImageCircuit(input.provider, input.model, async () => {
        let response: Response;
        try {
          response = await input.send();
        } catch (error) {
          const kind = classifyGenerationError(error);
          if (input.retryTransport && (kind === "network" || kind === "timeout")) {
            retryMs = input.retryDelay;
          }
          throw new GenerationProviderError(kind);
        }
        const data = await readImageResponse(response);
        if (response.ok && data) {
          const image = input.extract(data);
          if (input.inlineOnly && !image?.startsWith("data:image/")) {
            throw new GenerationProviderError("invalid_response");
          }
          if (image) return image.startsWith("http") ? downloadImageAsDataUrl(image) : image;
        }
        const error = imageResponseError(response, data);
        if (error.reason !== "content_policy" && (response.status === 429 || response.status >= 500)) {
          retryMs = getRetryAfterMs(response) ?? input.retryDelay;
        }
        throw error;
      }, () => { retryMs = undefined; }));
    } catch (error) {
      // Orbitix edits/generations are synchronous paid POSTs. An interrupted
      // response does not tell us whether the relay already charged the job.
      // Let the circuit register the transport error before stopping replays.
      const kind = classifyGenerationError(error);
      if ((input.provider === "orbitix" || isRegistered(input.provider)) && (kind === "timeout" || kind === "network" ||
          (error instanceof ImageResponseError && [408, 504].includes(error.httpStatus)))) {
        throw new GenerationProviderError("pending_result", "Orbitix result not confirmed.");
      }
      if (attempt >= (input.maxAttempts ?? 1) || retryMs === undefined ||
          !await waitForImageProviderRetry(retryMs, input.timeoutMs ?? 0)) throw error;
    }
  }
}

async function generateDashScopeIllustration(
  prompt: string,
  seed?: number,
  options?: {
    pageNumber?: number;
    style?: IllustrationStyle;
    characterReferenceId?: string;
  }
): Promise<string> {
  const dashscopeKey = getDashScopeKey();
  if (!dashscopeKey) {
    throw new GenerationProviderError("configuration");
  }

  const referenceImage = await getCharacterReferenceImage(options?.characterReferenceId);
  const promptText = truncateForDashScope(
    [
      prompt,
      "Highest priority: create a story scene, not a character portrait. The image must show the page event through environment, props, action, and emotion. Use varied camera distance and varied pose. The main character should not fill the whole frame; usually show full body or three-quarter body and keep the main character around 25-45% of the image. Avoid repeated front-facing smile, bust shot, selfie, or giant head close-up.",
      referenceImage
        ? "Use the attached portrait for face shape, hairstyle, hair color, eye style, visual age, and 3D cartoon style. Use the page wardrobe for clothing."
        : null,
      "Preserve identity, haircut, hair color, face shape, age, body proportions and premium 3D cartoon style. Follow this page's clothes and action. No text in image.",
    ]
      .filter(Boolean)
      .join(" ")
  );
  const messageContent = [
    ...(referenceImage ? [{ image: referenceImage }] : []),
    { text: promptText },
  ];

  return requestImageHttp({
    provider: "dashscope",
    model: imageModel("dashscope") || process.env.DASHSCOPE_IMAGE_MODEL || DEFAULT_DASHSCOPE_IMAGE_MODEL,
    throttle: withDashScopeImageThrottle,
    extract: extractImageUrl,
    send: () => fetch(imageOptions().dashscope?.endpoint || DASHSCOPE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${dashscopeKey}`,
      },
      body: JSON.stringify({
        model: imageModel("dashscope") || process.env.DASHSCOPE_IMAGE_MODEL || DEFAULT_DASHSCOPE_IMAGE_MODEL,
        input: {
          messages: [
            {
              role: "user",
              content: messageContent,
            },
          ],
        },
        parameters: {
          n: 1,
          negative_prompt: [
            imageOptions().dashscope?.negativePrompt || process.env.DASHSCOPE_NEGATIVE_PROMPT || DEFAULT_NEGATIVE_PROMPT,
            STORY_SCENE_NEGATIVE_PROMPT,
          ].join(", "),
          prompt_extend: true,
          watermark: false,
          size: imageOptions().dashscope?.size || process.env.DASHSCOPE_IMAGE_SIZE || DEFAULT_DASHSCOPE_IMAGE_SIZE,
          seed,
        },
      }),
      signal: AbortSignal.timeout(
        imageOptions().dashscope?.timeoutMs ?? getBoundedImageTimeoutMs("DASHSCOPE_IMAGE_TIMEOUT_MS"),
      ),
    }),
  });
}

function buildStorybookVisualBiblePrompt(
  prompt: string,
  options?: IllustrationOptions,
) {
  const visualBible = formatStoryVisualBible(
    options?.visualBible,
    options?.castIds,
    options?.wardrobe,
  );
  // Normalized pages also carry the bible for offline use. Send it once, with
  // this page's resolved outfits replacing any older reference-clothing rules.
  const embeddedBible = visualBible ? prompt.indexOf("SERIES STYLE LOCK:") : -1;
  const scene = embeddedBible > 0 ? prompt.slice(0, embeddedBible) : prompt;
  return truncateForCpaPrompt(
    [
      "Create one polished children's storybook illustration from the fixed character references and visual bible below.",
      "Compose a square 1:1 image. Keep faces, hands and important props comfortably inside the frame, with margin around the action.",
      "Match each labeled reference to its own wearer. Preserve face, age, hair and body proportions; follow the written outfit for this scene.",
      scene,
      visualBible,
      "Show the page action, props and setting in a full story scene.",
      "Render as a premium children's storybook character with soft rounded materials and polished animation quality. No text, captions, logos, watermark, duplicate people, distorted hands, or extra limbs.",
    ]
      .filter(Boolean)
      .join(" ")
  );
}

async function generateMagpieIllustration(
  route: MagpieRoute,
  prompt: string,
  options?: IllustrationOptions,
): Promise<string> {
  const referenceImages = await getImageToImageReferenceImages(options);
  const presetReference =
    referenceImages.length === 0 &&
    options?.characterReferenceId &&
    options.characterReferenceId !== "custom-upload"
      ? await getCharacterReferenceImage(options.characterReferenceId)
      : null;
  const allReferences: ImageReference[] = [
    ...referenceImages,
    ...(presetReference
      ? [
          {
            dataUri: presetReference,
            label:
              "MAIN CHARACTER — PRESET STYLE REFERENCE. Match face, hair, age proportions, and storybook rendering style. Use the written page outfit.",
          },
        ]
      : []),
  ].slice(0, MAX_CPA_REFERENCE_IMAGES);

  const promptText = withOrderedReferences(
    buildStorybookVisualBiblePrompt(prompt, options),
    allReferences,
  );

  return requestMagpieMcpImage({
    route,
    prompt: promptText,
    references: allReferences,
    timeoutMs: magpieTimeout(route),
  });
}

function extractCpaImage(data: CpaImageGenerationResponse) {
  const imageApiResult = data.data?.[0];
  if (imageApiResult?.b64_json) {
    return normalizeBase64Image(imageApiResult.b64_json);
  }
  if (imageApiResult?.url) {
    return imageApiResult.url;
  }

  const message = data.choices?.[0]?.message;
  const structuredImage = message?.images?.[0]?.image_url?.url;
  if (structuredImage) {
    return structuredImage;
  }

  if (typeof message?.content !== "string") {
    return null;
  }
  return (
    message.content.match(
      /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/i
    )?.[0] || message.content.match(/https?:\/\/[^\s)"']+/)?.[0] || null
  );
}

function isCpaGptImageModel(model: string) {
  return /^gpt-image(?:-|$)/i.test(model.trim());
}

function createCpaImageFile(dataUri: string, index: number) {
  const match = dataUri.match(
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i,
  );
  if (!match) {
    throw new GenerationProviderError("invalid_response");
  }

  const mimeType = match[1].toLowerCase();
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length === 0) {
    throw new GenerationProviderError("invalid_response");
  }
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.split("/")[1];
  return {
    blob: new Blob([bytes], { type: mimeType }),
    filename: `reference-${index + 1}.${extension}`,
  };
}

function createGptImageEditBody(
  model: string,
  promptText: string,
  references: ImageReference[],
  size: string,
  legacyResponseFormat: boolean,
) {
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", promptText);
  form.append("size", size);
  form.append("n", "1");
  if (legacyResponseFormat) form.append("response_format", "b64_json");
  else form.append("output_format", "png");
  references.forEach((reference, index) => {
    const image = createCpaImageFile(reference.dataUri, index);
    form.append("image[]", image.blob, image.filename);
  });
  return form;
}

// The edit APIs pair images by position. Keep their labels ahead of long scene
// descriptions so truncation cannot detach a person's name from their image.
function withOrderedReferences(prompt: string, references: ImageReference[]) {
  if (!references.length) return truncateForCpaPrompt(prompt);
  const order = references.map((reference, index) => `Image ${index + 1}: ${reference.label}`);
  return truncateForCpaPrompt(["Reference image order:", ...order, prompt].join(" "));
}

async function requestGptImage(input: {
  provider: GptImageProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  size: string;
  promptText: string;
  references: ImageReference[];
  maxAttempts: number;
  retryDelay: number;
  timeoutMs: number;
  book?: boolean;
}) {
  const promptWithReferenceOrder = input.book
    ? input.promptText
    : withOrderedReferences(input.promptText, input.references);
  const isEdit = input.references.length > 0;
  const entry = registeredImage(input.provider);
  const useJson = !isEdit || input.provider === "openai" || entry?.editFormat === "json";
  const legacyResponseFormat = input.provider === "cpa";

  return requestImageHttp({
    provider: input.provider, model: input.model,
    maxAttempts: input.maxAttempts, retryDelay: input.retryDelay, timeoutMs: input.timeoutMs,
    retryTransport: !input.book,
    inlineOnly: Boolean(entry) || input.book,
    throttle: task => entry ? task() : withGptImageThrottle(input.provider, task),
    extract: extractCpaImage,
    send: () => fetch(`${input.baseUrl}/images/${isEdit ? "edits" : "generations"}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        ...(useJson ? { "Content-Type": "application/json" } : {}),
        "HTTP-Referer":
          process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "StoryBloom GPT Image",
      },
      body: useJson
        ? JSON.stringify({
            model: input.model,
            prompt: promptWithReferenceOrder,
            size: input.size,
            n: 1,
            ...(legacyResponseFormat
              ? { response_format: "b64_json" }
              : { output_format: "png" }),
            ...(isEdit
              ? {
                  images: input.references.map((reference) => ({
                    image_url: reference.dataUri,
                  })),
                }
              : {}),
          })
        : createGptImageEditBody(
            input.model,
            promptWithReferenceOrder,
            input.references,
            input.size,
            legacyResponseFormat,
          ),
      signal: AbortSignal.timeout(input.timeoutMs),
    }),
  });
}

async function generateCompatibleIllustration(
  provider: GptImageProvider,
  prompt: string,
  options?: IllustrationOptions,
): Promise<string> {
  const referenceImages = await getImageToImageReferenceImages(options);
  if (
    provider === "cpa" &&
    referenceImages.length === 0 &&
    !isCpaGptImageModel(getCpaImageConfig().model)
  ) {
    throw new GenerationProviderError("configuration");
  }

  const promptText = buildStorybookVisualBiblePrompt(prompt, options);
  if (provider === "cpa") return requestCpaImage(promptText, referenceImages);
  if (isRegistered(provider)) return requestRegistered(provider, promptText, referenceImages);
  return requestConfiguredGptImage(provider, promptText, referenceImages);
}

async function requestRegistered(
  provider: RegisteredImage, prompt: string, references: ImageReference[],
  book?: { size: string; deadline: number },
) {
  const entry = registeredImage(provider);
  if (!entry || (references.length && !entry.supportsReference)) throw new GenerationProviderError("configuration");
  return withImageSlot(entry, async () => {
    const timeoutMs = Math.min(entry.timeoutMs ?? 150000, book ? book.deadline - Date.now() : Infinity);
    if (timeoutMs <= 0) throw new GenerationProviderError("timeout");
    const size = book?.size ?? entry.size ?? "1024x1024";
    const apiKey = credential(entry);
    if (entry.type === "mcp") {
      try {
        return await withImageCircuit(provider, entry.model, () => callMagpieHttpSingleModel({
          provider, url: entry.baseUrl, token: apiKey, deadline: Date.now() + timeoutMs,
          arguments: { model: entry.model, n: 1, size,
            prompt: book ? prompt : withOrderedReferences(prompt, references),
            ...(references.length ? {reference_images: references.map(ref => ref.dataUri)} : {}),
          },
        }));
      } catch (error) {
        if (["timeout","network"].includes(classifyGenerationError(error))) throw new GenerationProviderError("pending_result");
        throw error;
      }
    }
    return requestGptImage({
      provider, model: entry.model, baseUrl: entry.baseUrl.replace(/\/+$/, ""), apiKey, size,
      references, promptText: prompt, book: Boolean(book), timeoutMs,
      maxAttempts: book ? 1 : entry.maxAttempts ?? 1, retryDelay: entry.retryDelayMs ?? 0,
    });
  });
}

async function requestConfiguredGptImage(
  provider: "openai" | "orbitix",
  promptText: string,
  referenceImages: ImageReference[],
  book?: { size: string; deadline: number },
) {
  const config = getGptImageConfig(provider);
  if (!config.apiKey) throw new GenerationProviderError("configuration");
  const prefix = provider.toUpperCase();
  return requestGptImage({
    provider,
    ...config,
    book: Boolean(book),
    size: book?.size ?? config.size,
    apiKey: config.apiKey,
    promptText,
    references: referenceImages.slice(0, MAX_CPA_REFERENCE_IMAGES),
    maxAttempts: book ? 1 : Math.max(
      1,
      imageOptions()[provider]?.maxAttempts ?? getPositiveIntegerEnv(`${prefix}_IMAGE_MAX_ATTEMPTS`, DEFAULT_CPA_IMAGE_MAX_ATTEMPTS),
    ),
    retryDelay: imageOptions()[provider]?.retryDelayMs ?? getPositiveIntegerEnv(
      `${prefix}_IMAGE_RETRY_DELAY_MS`,
      DEFAULT_CPA_IMAGE_RETRY_DELAY_MS,
    ),
    timeoutMs: Math.min(
      book ? Math.max(1, book.deadline - Date.now()) : Infinity,
      imageOptions()[provider]?.timeoutMs ?? getBoundedImageTimeoutMs(`${prefix}_IMAGE_TIMEOUT_MS`, provider === "orbitix" ? 150_000 : DEFAULT_IMAGE_PROVIDER_TIMEOUT_MS),
    ),
  });
}

async function requestCpaImage(
  promptText: string,
  referenceImages: Array<string | ImageReference>,
) {
  const { baseUrl, apiKey, model } = getCpaImageConfig();
  if (!apiKey || !baseUrl) {
    throw new GenerationProviderError("configuration");
  }
  if (referenceImages.length === 0 && !isCpaGptImageModel(model)) {
    throw new GenerationProviderError("configuration");
  }
  const normalizedReferences = referenceImages
    .slice(0, MAX_CPA_REFERENCE_IMAGES)
    .map((reference, index): ImageReference =>
      typeof reference === "string"
        ? {
            dataUri: reference,
            label: `REFERENCE IMAGE ${index + 1}. Follow the prompt for how this reference should be used.`,
          }
        : reference,
    );
  const maxAttempts = Math.max(
    1,
    imageOptions().cpa?.maxAttempts ?? getPositiveIntegerEnv("CPA_IMAGE_MAX_ATTEMPTS", DEFAULT_CPA_IMAGE_MAX_ATTEMPTS)
  );
  const retryDelay = imageOptions().cpa?.retryDelayMs ?? getPositiveIntegerEnv(
    "CPA_IMAGE_RETRY_DELAY_MS",
    DEFAULT_CPA_IMAGE_RETRY_DELAY_MS
  );
  const timeoutMs = imageOptions().cpa?.timeoutMs ?? getBoundedImageTimeoutMs(
    "CPA_IMAGE_TIMEOUT_MS",
    DEFAULT_CPA_IMAGE_TIMEOUT_MS
  );
  if (isCpaGptImageModel(model)) {
    return requestGptImage({
      provider: "cpa",
      baseUrl,
      apiKey,
      model,
      size: imageOptions().cpa?.size || process.env.CPA_IMAGE_SIZE || "1024x1024",
      promptText,
      references: normalizedReferences,
      maxAttempts,
      retryDelay,
      timeoutMs,
    });
  }
  return requestImageHttp({
    provider: "cpa", model, maxAttempts, retryDelay, timeoutMs,
    retryTransport: true,
    throttle: withCpaImageThrottle,
    extract: extractCpaImage,
    send: () => fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "StoryBloom Nano Banana 2",
      },
      body: JSON.stringify({
        model,
        modalities: ["text", "image"],
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: promptText },
              ...normalizedReferences.flatMap((reference) => [
                { type: "text" as const, text: reference.label },
                {
                  type: "image_url" as const,
                  image_url: { url: reference.dataUri },
                },
              ]),
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }),
  });
}

export async function generateCpaReferenceImage(input: {
  prompt: string;
  referenceImages: string[];
}) {
  return requestCpaImage(truncateForCpaPrompt(input.prompt), input.referenceImages);
}

// Workbench pages use the normal provider order but must preserve full lettering,
// requested dimensions and the exact order of all character/cover references.
function isBookProvider(provider: ImageProvider) {
  return isRegistered(provider) || provider === "openai" || provider === "orbitix" || provider === "agnes" ||
    provider === "magpie" || provider === "mengmaai" || provider === "lupi";
}

function bookProviders(edit: boolean, page = 1) {
  const order = edit ? getImageToImageProviderOrderConfig() : getImageProviderOrderConfig();
  const routes = parseImageProviderConfig(order)
    .filter(({ provider }) => isBookProvider(provider) && hasProviderKey(provider));
  const available = [...new Set(routes.map(item => item.provider))].filter(isBookProvider);
  if (page <= 1 || !routes.some(item => item.explicitWeight)) return available;
  const total = routes.reduce((sum, item) => sum + item.weight, 0);
  let slot = (page - 1) % total;
  for (const { provider, weight } of routes) {
    if (slot < weight && isBookProvider(provider)) {
      return [provider, ...available.filter(other => other !== provider)];
    }
    slot -= weight;
  }
  return available;
}

export function configuredBookImageModel() {
  const provider = bookProviders(false)[0] ?? bookProviders(true)[0];
  if (!provider) throw new Error("图片生成服务尚未配置。");
  return getImageProviderModel(provider);
}

export async function requestBookImage(
  prompt: string,
  references: ImageReference[],
  size: string,
  page: number,
) {
  const providers = bookProviders(references.length > 0, page);
  if (!providers.length) throw new Error("图片生成服务尚未配置，请检查对应的生图顺序和密钥。");
  const text = [prompt, ...references.map((ref, i) => `Reference ${i + 1}: ${ref.label}`)].join("\n");
  const deadline = Date.now() + 220_000;
  const book = { size, deadline };
  for (const provider of providers) {
    try {
      if (isRegistered(provider)) return await requestRegistered(provider, text, references, book);
      if (provider === "agnes") return await requestAgnesImage(text, references, undefined, book);
      if (provider === "orbitix" || provider === "openai") {
        return await requestConfiguredGptImage(provider, text, references, book);
      }
      return await requestMagpieMcpImage({
        route: provider, prompt: text, references, size,
        timeoutMs: Math.min(deadline - Date.now(), magpieTimeout(provider)),
      });
    } catch (error) {
      // Never resend a possibly charged request or an untrusted image response.
      const kind = classifyGenerationError(error);
      if (Date.now() >= deadline || provider === providers.at(-1) ||
          !(error instanceof ImageCircuitOpen || kind === "rate_limit" || kind === "configuration" ||
            (error instanceof ImageResponseError && error.reason === "verification_required"))) {
        throw error;
      }
    }
  }
  throw new GenerationProviderError("configuration");
}

async function requestConfiguredReferenceImage(
  prompt: string,
  references: ImageReference[],
) {
  const providers = getConfiguredImageToImageProviders();
  if (providers.length === 0) throw new GenerationProviderError("configuration");
  let lastErrorClass: GenerationErrorClass = "unknown";
  for (const provider of providers) {
    const startedAt = Date.now();
    try {
      let image: string;
      if (isRegistered(provider)) {
        image = await requestRegistered(provider, prompt, references);
      } else if (provider === "cpa") {
        image = await requestCpaImage(prompt, references);
      } else if (provider === "agnes") {
        image = await requestAgnesImage(prompt, references);
      } else if (provider === "openai" || provider === "orbitix") {
        image = await requestConfiguredGptImage(provider, prompt, references);
      } else if (provider === "magpie" || provider === "mengmaai" || provider === "lupi") {
        image = await requestMagpieMcpImage({
          route: provider,
          prompt: withOrderedReferences(prompt, references),
          references,
          timeoutMs: magpieTimeout(provider),
        });
      } else continue;
      logGenerationEvent({
        operation: "illustration.reference_attempt",
        provider,
        model: getImageProviderModel(provider),
        status: "success",
        duration: Date.now() - startedAt,
      });
      return image;
    } catch (error) {
      lastErrorClass = classifyGenerationError(error);
      if (lastErrorClass === "pending_result") throw error;
      logGenerationEvent(
        {
          operation: "illustration.reference_attempt",
          provider,
          model: getImageProviderModel(provider),
          status: error instanceof ImageCircuitOpen ? "skipped" : "failed",
          duration: Date.now() - startedAt,
          errorClass: lastErrorClass,
        },
        "warn",
      );
    }
  }
  throw new GenerationProviderError(lastErrorClass);
}

export async function generateReferenceImage(input: {
  prompt: string;
  referenceImages: string[];
}) {
  return requestConfiguredReferenceImage(
    truncateForCpaPrompt(input.prompt),
    input.referenceImages.slice(0, MAX_CPA_REFERENCE_IMAGES).map((dataUri, index) => ({
      dataUri,
      label: `REFERENCE IMAGE ${index + 1}. Follow the prompt for how this reference should be used.`,
    })),
  );
}

type StoryCharacterAnchorInput = {
  character: FamilyCharacterInput;
  visualBible: StoryVisualBible;
  referenceCacheKey?: string;
};

// Begin loading owned photos while the writer is working. The anchor and
// the page renderer share this story-scoped cache and its in-flight requests.
export async function preloadStoryReferences(storyId: string, characters: FamilyCharacterInput[]) {
  await getPrivateFamilyReferenceImages({
    referenceCacheKey: storyId,
    familyCharacters: characters,
    castIds: characters.map(character => character.id),
  });
}

async function createStoryCharacterAnchorRequest(input: StoryCharacterAnchorInput) {
  const references = await getPrivateFamilyReferenceImages({
    familyCharacters: [input.character],
    castIds: [input.character.id],
    referenceCacheKey: input.referenceCacheKey,
  });
  if (references.length === 0) {
    throw new GenerationProviderError("configuration");
  }
  const visualBible = formatStoryVisualBible(input.visualBible, [input.character.id]);
  const prompt = truncateForCpaPrompt(
    [
      "Create one fixed full-body character anchor for a children's picture-book series.",
      "Use the labels before the reference images exactly: the real photo controls facial identity; the canonical cartoon reference controls the illustrated identity translation, hairstyle silhouette, body proportions, and material design.",
      visualBible,
      "The written outfit lock is authoritative. Show the exact locked clothes clearly from head to toe, including garment type, colors, piping, patterns, layers, accessories, and footwear. Do not substitute or redesign any garment.",
      "Neutral warm studio background, centered full-body three-quarter standing pose, relaxed natural expression, arms visible, feet visible, even soft lighting, no scene props.",
      "One subject only. No text, captions, labels, logos, watermark, extra people, duplicate body parts, crop, border, or photorealistic rendering.",
    ]
      .filter(Boolean)
      .join(" "),
  );
  return { prompt, references };
}

export async function generateCpaStoryCharacterAnchor(input: StoryCharacterAnchorInput) {
  const { prompt, references } = await createStoryCharacterAnchorRequest(input);
  return requestCpaImage(prompt, references);
}

export async function generateStoryCharacterAnchor(input: StoryCharacterAnchorInput) {
  const { prompt, references } = await createStoryCharacterAnchorRequest(input);
  return requestConfiguredReferenceImage(prompt, references);
}

async function generateAgnesIllustration(
  prompt: string,
  _seed?: number,
  options?: IllustrationOptions
): Promise<string> {
  const promptText = truncateForImagePrompt(
    [
      "Create one polished children's storybook illustration.",
      prompt,
      "Highest priority: show a complete story scene, not a character portrait. Include environment, props, action, and emotion. Keep the main character around 25-45% of the frame, usually full body or three-quarter body. Vary pose, expression, camera angle, and crop.",
      options?.customCharacterReferenceToken
        ? "Use the attached reference image as the authoritative main-character identity. Preserve recognizable face shape, facial proportions, apparent age, hairstyle, hair color, skin tone, glasses, and distinctive features while changing pose and scene."
        : options?.characterReferenceId
          ? "Keep the character's hairstyle, age, proportions and premium 3D cartoon style. Follow the page wardrobe."
        : null,
      "No text, captions, letters, logos, watermark, scary imagery, violence, distorted hands, extra limbs, or photorealistic rendering.",
    ]
      .filter(Boolean)
      .join(" ")
  );
  const referenceImages = await getImageToImageReferenceImages(options);
  return requestAgnesImage(promptText, referenceImages, options?.pageNumber);
}

async function requestAgnesImage(
  promptText: string,
  referenceImages: ImageReference[],
  pageNumber?: number,
  book?: { size: string; deadline: number },
) {
  const agnesKey = getAgnesKey(pageNumber);
  if (!agnesKey) throw new GenerationProviderError("configuration");
  const maxAttempts = Math.max(
    1,
    imageOptions().agnes?.maxAttempts ?? getPositiveIntegerEnv("AGNES_IMAGE_MAX_ATTEMPTS", DEFAULT_AGNES_IMAGE_MAX_ATTEMPTS)
  );
  const retryDelay = imageOptions().agnes?.retryDelayMs ?? getPositiveIntegerEnv(
    "AGNES_IMAGE_RETRY_DELAY_MS",
    DEFAULT_AGNES_IMAGE_RETRY_DELAY_MS
  );
  const timeoutMs = Math.min(
    book ? Math.max(1, book.deadline - Date.now()) : Infinity,
    imageOptions().agnes?.timeoutMs ?? getBoundedImageTimeoutMs("AGNES_IMAGE_TIMEOUT_MS"),
  );
  return requestImageHttp({
    provider: "agnes", model: imageModel("agnes") || process.env.AGNES_IMAGE_MODEL || DEFAULT_AGNES_IMAGE_MODEL,
    maxAttempts: book ? 1 : maxAttempts, retryDelay, inlineOnly: Boolean(book),
    timeoutMs,
    throttle: task => withAgnesImageThrottle(agnesKey.keyIndex, task),
    extract: extractAgnesImage,
    send: () => fetch(imageOptions().agnes?.endpoint || process.env.AGNES_IMAGE_ENDPOINT || DEFAULT_AGNES_IMAGE_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${agnesKey.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: imageModel("agnes") || process.env.AGNES_IMAGE_MODEL || DEFAULT_AGNES_IMAGE_MODEL,
        prompt: !book && referenceImages.length > 0
          ? withOrderedReferences(promptText, referenceImages)
          : promptText,
        size: book?.size || imageOptions().agnes?.size || process.env.AGNES_IMAGE_SIZE || DEFAULT_AGNES_IMAGE_SIZE,
        ...(book ? { return_base64: true } : {}),
        ...(referenceImages.length > 0
          ? {
              return_base64: true,
              extra_body: {
                image: referenceImages.map((reference) => reference.dataUri),
                response_format: "b64_json",
              },
            }
          : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }),
  });
}

async function generateWithProvider(
  provider: ImageProvider,
  prompt: string,
  seed?: number,
  options?: IllustrationOptions
) {
  const budget =
    isRegistered(provider) || provider === "cpa" || provider === "openai" || provider === "orbitix" || provider === "magpie" || provider === "mengmaai" || provider === "lupi"
      ? 1_800
      : 800;
  const wardrobe = formatPageWardrobe(options?.wardrobe, options?.familyCharacters, budget);
  const pagePrompt = wardrobe ? `${wardrobe}\nCURRENT PAGE SCENE: ${prompt}` : prompt;
  if (isRegistered(provider)) return generateCompatibleIllustration(provider, pagePrompt, options);
  switch (provider) {
    case "dashscope":
      return generateDashScopeIllustration(pagePrompt, seed, options);
    case "agnes":
      return generateAgnesIllustration(pagePrompt, seed, options);
    case "cpa":
    case "openai":
    case "orbitix":
      return generateCompatibleIllustration(provider, pagePrompt, options);
    case "mengmaai":
    case "lupi":
    case "magpie":
      return generateMagpieIllustration(provider, pagePrompt, options);
    default:
      throw new GenerationProviderError("configuration");
  }
}

export async function generateIllustration(
  prompt: string,
  seed?: number,
  options?: IllustrationOptions & {
    preferredProvider?: ImageProvider;
    fallbackProviders?: ImageProvider[];
  }
): Promise<GeneratedIllustrationResult> {
  const usesReferences = hasPhotoFamilyCharacters(options) || hasCustomCharacterReference(options);
  const providers = usesReferences
    ? getImageToImageFallbackOrder(
        options?.preferredProvider || getImageToImageProviderForPage(options?.pageNumber || 1),
      )
    : getProviderFallbackOrder(options?.preferredProvider, options?.fallbackProviders);
  const measureSpeed = !options?.fallbackProviders?.length && isDynamicPool(new Set(providers));
  if (usesReferences && providers.length === 0) {
    throw new GenerationProviderError("configuration");
  }
  if (providers.length > 0) {
    const attempts: ImageAttemptMetric[] = [];
    let lastErrorClass: GenerationErrorClass = "unknown";
    for (const provider of providers) {
      const startedAt = new Date().toISOString();
      const startedMs = Date.now();
      const model = getImageProviderModel(provider);

      try {
        const imageUrl = await imageLogContext.run(
          { story: options?.storyId, page: options?.pageNumber, attempt: options?.requestAttempt },
          () => generateWithProvider(provider, prompt, seed, options),
        );
        let quality: IllustrationQualityReport;
        try {
          quality = await inspectIllustrationQuality(imageUrl);
        } catch (qualityError) {
          logGenerationEvent(
            {
              operation: "illustration.quality_check",
              story: options?.storyId,
              page: options?.pageNumber,
              provider,
              model,
              status: "failed",
              attempt: options?.requestAttempt,
              retry: options?.retry,
              qualityChecked: true,
              errorClass: classifyGenerationError(qualityError),
            },
            "warn",
          );
          throw qualityError;
        }
        const completedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;
        if (measureSpeed) {
          await recordIllustrationTime(provider, model ?? provider, durationMs);
        }
        attempts.push({
          provider,
          model,
          status: "success",
          ...(options?.requestAttempt !== undefined
            ? { requestAttempt: options.requestAttempt }
            : {}),
          ...(options?.retry !== undefined ? { retry: options.retry } : {}),
          qualityStatus: quality.status,
          durationMs,
          startedAt,
          completedAt,
        });
        logGenerationEvent({
          operation: "illustration.provider_attempt",
          story: options?.storyId,
          page: options?.pageNumber,
          provider,
          model,
          status: "success",
          duration: durationMs,
          attempt: options?.requestAttempt,
          retry: options?.retry,
          width: quality.width,
          height: quality.height,
          qualityChecked: true,
          qualityWarnings: quality.warnings?.length || 0,
        });
        logGenerationEvent({
          operation: "illustration.quality_check",
          story: options?.storyId,
          page: options?.pageNumber,
          provider,
          model,
          status: quality.status,
          attempt: options?.requestAttempt,
          retry: options?.retry,
          width: quality.width,
          height: quality.height,
          qualityChecked: true,
          qualityWarnings: quality.warnings?.length || 0,
        });
        return {
          imageUrl,
          quality,
          provider,
          durationMs,
          startedAt,
          completedAt,
          attempts,
        };
      } catch (error) {
        lastErrorClass = classifyGenerationError(error);
        const completedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;
        if (measureSpeed &&
            (lastErrorClass === "timeout" || lastErrorClass === "pending_result")) {
          await recordIllustrationTime(provider, model ?? provider, durationMs, true);
        }
        attempts.push({
          provider,
          model,
          status: "failed",
          ...(options?.requestAttempt !== undefined
            ? { requestAttempt: options.requestAttempt }
            : {}),
          ...(options?.retry !== undefined ? { retry: options.retry } : {}),
          durationMs,
          startedAt,
          completedAt,
          error: SAFE_ILLUSTRATION_ERROR,
          errorClass: lastErrorClass,
        });
        logGenerationEvent(
          {
            operation: "illustration.provider_attempt",
            story: options?.storyId,
            page: options?.pageNumber,
            provider,
            model,
            status: error instanceof ImageCircuitOpen ? "skipped" : "failed",
            duration: durationMs,
            attempt: options?.requestAttempt,
            retry: options?.retry,
            errorClass: lastErrorClass,
          },
          "warn",
        );
        if (lastErrorClass === "pending_result") throw error;
      }
    }

    throw new GenerationProviderError(
      lastErrorClass,
      "All image providers failed.",
    );
  }

  if (!canUseDemoImages()) {
    throw new IllustrationGenerationError(
      "Real illustration generation is not configured: set a key for an available image provider.",
      [options?.pageNumber ?? 0],
      false
    );
  }

  return {
    imageUrl: createDemoImage(prompt, options?.pageNumber ?? 1, options?.style ?? "watercolor"),
    quality: createDemoIllustrationQualityReport(),
    attempts: [],
  };
}
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );

  return results;
}

export async function generateAllIllustrations(
  pages: StoryPage[],
  characterSeed: number,
  style: IllustrationStyle,
  characterReferenceId?: string,
  familyCharacters?: FamilyCharacterInput[],
  customCharacterReferenceToken?: string,
  visualBible?: StoryVisualBible,
  referenceCacheKey?: string,
  storyId?: string,
): Promise<{ pages: StoryPage[]; mode: GenerationMode }> {
  const ordinaryProviderPlan = getProviderPlan(pages.length);
  const providerPlan = pages.map((page, index): ImageProvider | undefined => {
    const castIds = new Set(page.castIds || []);
    const usesFamilyPhoto = (familyCharacters || []).some(
      (character) =>
        castIds.has(character.id) && hasFamilyCharacterReference(character),
    );
    if (usesFamilyPhoto || customCharacterReferenceToken) {
      return getImageToImageProviderForPage(index + 1, pages.length);
    }
    return ordinaryProviderPlan[index];
  });
  if (!providerPlan.some(Boolean)) {
    if (
      customCharacterReferenceToken ||
      pages.some((page) => hasPhotoFamilyCharacters({ familyCharacters, castIds: page.castIds }))
    ) {
      throw new GenerationProviderError("configuration");
    }
    if (!canUseDemoImages()) {
      throw new IllustrationGenerationError(
        "Production must configure a real illustration provider and cannot use demo placeholder images.",
        pages.map((page) => page.page),
        false
      );
    }

    return pages.map((page) => ({
      ...page,
      imageUrl: createDemoImage(page.illustrationPrompt, page.page, style),
      imageStatus: "demo" as const,
      imageAttempts: [],
    })).reduce(
      (payload, page) => ({
        pages: [...payload.pages, page],
        mode: "demo" as const,
      }),
      { pages: [] as StoryPage[], mode: "demo" as const }
    );
  }

  const results = await mapWithConcurrency(
    pages,
    getImageConcurrency(),
    async (page, index) => {
      const preferredProvider = providerPlan[index];

      for (let attempt = 0; attempt < MAX_IMAGE_ATTEMPTS; attempt += 1) {
        try {
          const generated = await generateIllustration(
            page.illustrationPrompt,
            characterSeed + page.page * 1000 + attempt,
            {
              pageNumber: page.page,
              style,
              characterReferenceId,
              customCharacterReferenceToken,
              preferredProvider,
              familyCharacters,
              castIds: page.castIds,
              wardrobe: page.wardrobe,
              visualBible,
              referenceCacheKey,
              storyId,
            }
          );
          return {
            ...page,
            imageUrl: generated.imageUrl,
            imageStatus: "complete" as const,
            imageProvider: generated.provider,
            imagePlannedProvider: preferredProvider,
            imageStartedAt: generated.startedAt,
            imageCompletedAt: generated.completedAt,
            imageDurationMs: generated.durationMs,
            imageAttempts: generated.attempts,
          };
        } catch (error) {
          if (["circuit_open", "pending_result"].includes(classifyGenerationError(error))) break;
          if (isRateLimitError(error) && attempt < MAX_IMAGE_ATTEMPTS - 1) {
            const retryDelay = imageOptions().dashscope?.rateLimitRetryMs ?? getPositiveIntegerEnv(
              "DASHSCOPE_IMAGE_RATE_LIMIT_RETRY_MS",
              DEFAULT_RATE_LIMIT_RETRY_MS
            );
            await sleep(retryDelay);
          }
        }
      }

      return {
        ...page,
        imageStatus: "failed" as const,
        imageError: SAFE_ILLUSTRATION_ERROR,
        imagePlannedProvider: preferredProvider,
        imageAttempts: [],
      };
    }
  );

  const failedResults = results
    .filter((page) => page.imageStatus !== "complete" || !page.imageUrl)
    .map((page) => ({
      page: page.page,
      error: page.imageError || "Illustration generation failed.",
    }));
  const failedPages = failedResults.map((page) => page.page);

  if (failedPages.length > 0) {
    throw new IllustrationGenerationError(
      "Some page illustrations failed. Please retry later.",
      failedPages,
      true,
      failedResults
    );
  }

  return { pages: results, mode: "live" };
}

export async function regeneratePage(
  page: StoryPage,
  newSeed?: number,
  style: IllustrationStyle = "watercolor",
  characterReferenceId?: string,
  fallbackProviders?: ImageProvider[],
  familyCharacters?: FamilyCharacterInput[],
  customCharacterReferenceToken?: string,
  visualBible?: StoryVisualBible,
  referenceCacheKey?: string,
  storyId?: string,
): Promise<StoryPage> {
  const seed = newSeed ?? Math.floor(Math.random() * 999999);
  const castIds = new Set(page.castIds || []);
  const usesFamilyPhoto = (familyCharacters || []).some(
    (character) =>
      castIds.has(character.id) && hasFamilyCharacterReference(character),
  );
  // A dynamic reservation may differ from the original weighted page plan.
  const reservedTextProvider = !usesFamilyPhoto && !customCharacterReferenceToken &&
    page.imageAttemptId && page.imagePlannedProvider &&
    isDynamicPool(new Set(getConfiguredImageProviders())) &&
    getConfiguredImageProviders().includes(page.imagePlannedProvider)
      ? page.imagePlannedProvider : undefined;
  const referenceProvider = usesFamilyPhoto || customCharacterReferenceToken
    ? (illustrationLimit() >= 3 && page.imageAttemptId && page.imagePlannedProvider &&
        getConfiguredImageToImageProviders().includes(page.imagePlannedProvider)
        ? page.imagePlannedProvider : getImageToImageProviderForPage(page.page))
    : undefined;
  const generated = await generateIllustration(page.illustrationPrompt, seed, {
    pageNumber: page.page,
    style,
    characterReferenceId,
    customCharacterReferenceToken,
    familyCharacters,
    castIds: page.castIds,
    wardrobe: page.wardrobe,
    visualBible,
    referenceCacheKey,
    storyId,
    requestAttempt: page.imageRequestCount,
    retry: (page.imageRetryCount || 0) > 0,
    preferredProvider: usesFamilyPhoto || customCharacterReferenceToken
      ? referenceProvider
      : fallbackProviders?.length
        ? undefined
        : reservedTextProvider ?? getProviderForPage(page.page),
    fallbackProviders:
      usesFamilyPhoto || customCharacterReferenceToken
        ? undefined
        : fallbackProviders,
  });
  return {
    ...page,
    imageUrl: generated.imageUrl,
    imageStatus: isDemoImageUrl(generated.imageUrl) ? "demo" : "complete",
    imagePlannedProvider: usesFamilyPhoto || customCharacterReferenceToken
        ? referenceProvider
        : page.imagePlannedProvider ||
          (fallbackProviders?.length
            ? undefined
            : getProviderForPage(page.page)),
    imageProvider: generated.provider,
    imageStartedAt: page.imageStartedAt || generated.startedAt,
    imageCompletedAt: generated.completedAt,
    imageDurationMs: generated.durationMs,
    imageAttempts: generated.attempts,
    imageQuality: generated.quality,
    imageError: undefined,
  };
}
