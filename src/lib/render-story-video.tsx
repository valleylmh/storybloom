"use client";

import {
  AlbumFlipVideoComposition,
  registerFlipbookAssets,
  releaseFlipbookAssets,
  type AlbumFlipVideoCompositionProps,
  type FlipbookRenderAudioTrack,
} from "@/components/video/AlbumFlipVideoComposition";
import type {
  StoryVideoCompositionProps,
  StoryVideoRenderScene,
} from "@/components/video/StoryVideoComposition";
import { StoryVideoComposition } from "@/components/video/StoryVideoComposition";
import type { Sheet } from "@/lib/album-turn";
import { ensureAudioDataPolyfill } from "@/lib/audio-data-polyfill";
import { splitBookRecording, type VideoRecording } from "@/lib/video-book-recording";
import {
  browserNeedsPcmWavAudio,
  createWebAudioWavTranscoder,
  decodeDataUrlToBlob,
} from "@/lib/pcm-wav-audio";
import { createImage } from "@/lib/social-share";
import {
  albumOpenings,
  getAlbumImage,
  isPanorama,
  narrationForPage,
  normalizeEdition,
  paperThemes,
  type Edition,
  type PageLayout,
} from "@/lib/story-edition";
import { drawExportOpening, type DrawnTextLine } from "@/lib/story-edition-canvas";
import { FlipbookAnimation } from "@/lib/flipbook-animation";
import {
  FLIPBOOK_VIDEO_FPS,
  FLIPBOOK_VIDEO_HEIGHT,
  FLIPBOOK_VIDEO_WIDTH,
  STORY_VIDEO_FPS,
  STORY_VIDEO_HEIGHT,
  STORY_VIDEO_WIDTH,
  createFlipbookVideoTimeline,
  createStoryVideoTimeline,
  getFlipbookVideoTotalFrames,
  getStoryVideoNarrationText,
  getStoryVideoTotalFrames,
  type StoryVideoAudioAsset,
  type StoryVideoNarrationMode,
} from "@/lib/story-video";
import type { StoryPage } from "@/types";

export type StoryVideoProgress = {
  progress: number;
  message: string;
};

export type StoryVideoRenderResult = {
  blob: Blob;
  extension: "mp4" | "webm";
  mimeType: "video/mp4" | "video/webm";
  audioAssets: StoryVideoAudioAsset[];
};

type PreparedImage = {
  colorUrl: string;
  grayscaleUrl: string;
};

type DecodedImage = ImageBitmap | HTMLImageElement;

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw new DOMException("视频生成已取消。", "AbortError");
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function isTransientNetworkError(error: unknown): boolean {
  if (isAbortError(error)) {
    return false;
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes("load failed") ||
      msg.includes("failed to fetch") ||
      msg.includes("networkerror") ||
      msg.includes("network request failed")
    );
  }
  return false;
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("视频生成已取消。", "AbortError"));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException("视频生成已取消。", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchWithRetry(
  input: string,
  init: RequestInit,
  options: {
    signal: AbortSignal;
    stageLabel: string;
    maxAttempts?: number;
  },
): Promise<Response> {
  const maxAttempts = options.maxAttempts ?? 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    throwIfAborted(options.signal);
    try {
      const response = await fetch(input, { ...init, signal: options.signal });
      if (
        attempt < maxAttempts &&
        (response.status === 408 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504)
      ) {
        await waitWithAbort(450 * attempt, options.signal);
        continue;
      }
      return response;
    } catch (error) {
      if (isAbortError(error) || options.signal.aborted) {
        throw new DOMException("视频生成已取消。", "AbortError");
      }
      lastError = error;
      if (attempt < maxAttempts && isTransientNetworkError(error)) {
        await waitWithAbort(450 * attempt, options.signal);
        continue;
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`${options.stageLabel}失败（${detail}），请重试。`);
    }
  }

  const detail = lastError instanceof Error ? lastError.message : "网络请求失败";
  throw new Error(`${options.stageLabel}失败（${detail}），请重试。`);
}

async function fetchBlob(
  source: string,
  signal: AbortSignal,
  stageLabel = "资源读取",
) {
  throwIfAborted(signal);
  if (source.startsWith("data:")) {
    return decodeDataUrlToBlob(source);
  }
  const response = await fetchWithRetry(
    source,
    {},
    { signal, stageLabel, maxAttempts: 3 },
  );
  if (!response.ok) {
    throw new Error(`${stageLabel}失败：HTTP ${response.status}`);
  }

  return response.blob();
}

async function loadHtmlImage(blob: Blob, signal: AbortSignal) {
  const objectUrl = URL.createObjectURL(blob);

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const handleAbort = () => {
        image.src = "";
        reject(new DOMException("视频生成已取消。", "AbortError"));
      };
      signal.addEventListener("abort", handleAbort, { once: true });
      image.onload = () => {
        signal.removeEventListener("abort", handleAbort);
        resolve(image);
      };
      image.onerror = () => {
        signal.removeEventListener("abort", handleAbort);
        reject(new Error("插图解码失败。"));
      };
      image.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function decodeImage(blob: Blob, signal: AbortSignal): Promise<DecodedImage> {
  throwIfAborted(signal);
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(blob);
  }

  return loadHtmlImage(blob, signal);
}

function getDecodedImageSize(image: DecodedImage) {
  if ("naturalWidth" in image) {
    return { width: image.naturalWidth, height: image.naturalHeight };
  }

  return { width: image.width, height: image.height };
}

async function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new Error("灰度插图生成失败。"));
      },
      "image/jpeg",
      0.92,
    );
  });
}

async function createGrayscaleBlob(blob: Blob, signal: AbortSignal) {
  const image = await decodeImage(blob, signal);

  try {
    const { width, height } = getDecodedImageSize(image);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new Error("当前浏览器无法处理视频插图。");
    }

    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    for (let index = 0; index < pixels.data.length; index += 4) {
      const gray = Math.round(
        pixels.data[index] * 0.299 +
          pixels.data[index + 1] * 0.587 +
          pixels.data[index + 2] * 0.114,
      );
      pixels.data[index] = gray;
      pixels.data[index + 1] = gray;
      pixels.data[index + 2] = gray;
    }
    throwIfAborted(signal);
    context.putImageData(pixels, 0, 0);
    return canvasToBlob(canvas);
  } finally {
    if ("close" in image && typeof image.close === "function") {
      image.close();
    }
  }
}

async function prepareImage(source: string, signal: AbortSignal) {
  const colorBlob = await fetchBlob(source, signal, "插图读取");
  const grayscaleBlob = await createGrayscaleBlob(colorBlob, signal);
  return {
    colorUrl: URL.createObjectURL(colorBlob),
    grayscaleUrl: URL.createObjectURL(grayscaleBlob),
  } satisfies PreparedImage;
}

async function getAudioDuration(blob: Blob, signal: AbortSignal) {
  const objectUrl = URL.createObjectURL(blob);

  try {
    return await new Promise<number>((resolve, reject) => {
      const audio = document.createElement("audio");
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error("读取配音时长超时。"));
      }, 15000);
      const handleAbort = () => {
        cleanup();
        reject(new DOMException("视频生成已取消。", "AbortError"));
      };
      const cleanup = () => {
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", handleAbort);
        audio.removeAttribute("src");
        audio.load();
      };

      signal.addEventListener("abort", handleAbort, { once: true });
      audio.preload = "metadata";
      audio.onloadedmetadata = () => {
        const duration = audio.duration;
        cleanup();
        if (!Number.isFinite(duration) || duration <= 0) {
          reject(new Error("配音时长无效。"));
          return;
        }
        resolve(duration);
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error("配音文件解码失败。"));
      };
      audio.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function generateTextAudio({
  page,
  text,
  audioMode,
  label,
  familyCharacterId,
  familyVoiceRevision,
  voiceSampleToken,
  accessToken,
  signal,
}: {
  page: number;
  text: string;
  audioMode: Exclude<StoryVideoNarrationMode, "none">;
  label: string;
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  voiceSampleToken?: string;
  accessToken?: string;
  signal: AbortSignal;
}) {
  if (!text) {
    return null;
  }

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    throwIfAborted(signal);
    const response = await fetchWithRetry(
      "/api/audio",
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          text,
          mode: audioMode,
          sampleRate: 24000,
          familyCharacterId,
          familyVoiceRevision,
          ...(!familyCharacterId && voiceSampleToken ? { voiceSampleToken } : {}),
        }),
      },
      { signal, stageLabel: `${label}配音请求`, maxAttempts: 3 },
    );
    const data = (await response.json().catch(() => null)) as {
      audioUrl?: string;
      error?: string;
    } | null;
    if (response.ok && data?.audioUrl) {
      const audioBlob = await fetchBlob(
        data.audioUrl,
        signal,
        `${label}配音下载`,
      );
      const durationSeconds = await getAudioDuration(audioBlob, signal);
      return {
        page,
        text,
        audioDataUrl: data.audioUrl,
        audioBlob,
        durationSeconds,
      } satisfies StoryVideoAudioAsset;
    }
    lastError = new Error(data?.error || `${label}配音生成失败。`);
    if (attempt < 2 && (response.status === 502 || response.status === 503 || response.status === 504)) {
      await waitWithAbort(600, signal);
      continue;
    }
    throw lastError;
  }
  throw lastError || new Error(`${label}配音生成失败。`);
}

async function generatePageAudio({
  page,
  narrationMode,
  familyCharacterId,
  familyVoiceRevision,
  accessToken,
  signal,
}: {
  page: StoryPage;
  narrationMode: Exclude<StoryVideoNarrationMode, "none">;
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  accessToken?: string;
  signal: AbortSignal;
}) {
  const text = getStoryVideoNarrationText(page, narrationMode);
  return generateTextAudio({
    page: page.page,
    text,
    audioMode: narrationMode,
    label: `第 ${page.page} 页`,
    familyCharacterId,
    familyVoiceRevision,
    accessToken,
    signal,
  });
}

// Cached narration can outlive a recording or a consent revision in an open tab.
export async function verifiedAudioCache(
  assets: StoryVideoAudioAsset[] | undefined,
  voice: { familyCharacterId?: string; familyVoiceRevision?: string; voiceSampleToken?: string },
  accessToken: string | undefined,
  signal: AbortSignal,
) {
  if (assets?.length && (voice.familyCharacterId || voice.voiceSampleToken)) {
    const response = await fetchWithRetry(
      "/api/audio",
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: "Bearer " + accessToken } : {}),
        },
        body: JSON.stringify({ ...voice, verifyVoiceOnly: true }),
      },
      { signal, stageLabel: "声音授权校验", maxAttempts: 2 },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.valid !== true) {
      throw new Error(data?.error || "暂时无法确认声音授权，请重新选择声音后再试。");
    }
  }
  return new Map((assets ?? []).map(asset => [asset.page, asset]));
}

async function prepareAudioAssets({
  pages,
  narrationMode,
  cachedAudioAssets,
  familyCharacterId,
  familyVoiceRevision,
  accessToken,
  signal,
  onProgress,
}: {
  pages: StoryPage[];
  narrationMode: StoryVideoNarrationMode;
  cachedAudioAssets?: StoryVideoAudioAsset[];
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  accessToken?: string;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}) {
  if (narrationMode === "none") {
    return [];
  }

  const sortedPages = [...pages].sort((first, second) => first.page - second.page);
  const cachedByPage = await verifiedAudioCache(cachedAudioAssets,
    { familyCharacterId, familyVoiceRevision }, accessToken, signal);
  const prepared: StoryVideoAudioAsset[] = [];

  for (const [index, page] of sortedPages.entries()) {
    throwIfAborted(signal);
    const expectedText = getStoryVideoNarrationText(page, narrationMode);
    const cached = cachedByPage.get(page.page);
    if (cached?.text === expectedText) {
      prepared.push(cached);
    } else {
      const generated = await generatePageAudio({
        page,
        narrationMode,
        familyCharacterId,
        familyVoiceRevision,
        accessToken,
        signal,
      });
      if (generated) {
        prepared.push(generated);
      }
    }

    onProgress?.({
      progress: 0.2 + ((index + 1) / sortedPages.length) * 0.28,
      message: `正在准备第 ${index + 1}/${sortedPages.length} 页配音`,
    });
  }

  return prepared;
}

type EncodingPlan = {
  container: "mp4" | "webm";
  videoCodec: "h264" | "vp8";
  audioCodec: "aac" | "opus" | null;
  extension: "mp4" | "webm";
  mimeType: "video/mp4" | "video/webm";
};

type HardwareAcceleration = "no-preference" | "prefer-hardware" | "prefer-software";

async function getEncodingPlans(
  muted: boolean,
  width = STORY_VIDEO_WIDTH,
  height = STORY_VIDEO_HEIGHT,
): Promise<EncodingPlan[]> {
  ensureAudioDataPolyfill();
  const { canRenderMediaOnWeb } = await import("@remotion/web-renderer");
  const plans: EncodingPlan[] = [];

  const mp4 = await canRenderMediaOnWeb({
    container: "mp4",
    videoCodec: "h264",
    audioCodec: muted ? null : "aac",
    muted,
    width,
    height,
    videoBitrate: "high",
    audioBitrate: "high",
  });
  if (mp4.canRender) {
    plans.push({
      container: "mp4",
      videoCodec: "h264",
      audioCodec: muted ? null : "aac",
      extension: "mp4",
      mimeType: "video/mp4",
    });
  }

  const webm = await canRenderMediaOnWeb({
    container: "webm",
    videoCodec: "vp8",
    audioCodec: muted ? null : "opus",
    muted,
    width,
    height,
    videoBitrate: "high",
    audioBitrate: "high",
  });
  if (webm.canRender) {
    plans.push({
      container: "webm",
      videoCodec: "vp8",
      audioCodec: muted ? null : "opus",
      extension: "webm",
      mimeType: "video/webm",
    });
  }

  if (plans.length === 0) {
    const issues = [...mp4.issues, ...webm.issues]
      .filter((issue) => issue.severity === "error")
      .map((issue) => issue.message);
    throw new Error(
      issues[0] || "当前浏览器不支持本地视频导出，请使用最新版 Chrome。",
    );
  }

  return plans;
}

function isEncoderSupportError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return false;
  }
  const message = error.message.toLowerCase();
  return (
    message.includes("not supported") ||
    message.includes("encoder") ||
    message.includes("codec") ||
    message.includes("configuration")
  );
}

async function runRenderMediaOnWeb({
  plan,
  hardwareAcceleration,
  props,
  totalFrames,
  muted,
  licenseKey,
  signal,
  onProgress,
}: {
  plan: EncodingPlan;
  hardwareAcceleration: HardwareAcceleration;
  props: StoryVideoCompositionProps;
  totalFrames: number;
  muted: boolean;
  licenseKey: string | undefined;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}): Promise<Blob> {
  ensureAudioDataPolyfill();
  const { renderMediaOnWeb } = await import("@remotion/web-renderer");
  const rendered = await renderMediaOnWeb({
    composition: {
      id: `storybloom-${Date.now()}`,
      component: StoryVideoComposition,
      durationInFrames: totalFrames,
      fps: STORY_VIDEO_FPS,
      width: STORY_VIDEO_WIDTH,
      height: STORY_VIDEO_HEIGHT,
      defaultProps: props,
    },
    inputProps: props,
    container: plan.container,
    videoCodec: plan.videoCodec,
    audioCodec: plan.audioCodec,
    muted,
    videoBitrate: "high",
    audioBitrate: "high",
    hardwareAcceleration,
    pageResponsiveness: "high",
    outputTarget: null,
    signal,
    logLevel: "warn",
    allowHtmlInCanvas: false,
    isProduction: process.env.NODE_ENV === "production",
    ...(licenseKey ? { licenseKey } : {}),
    onProgress: ({ progress }) => {
      onProgress?.({
        progress: 0.5 + progress * 0.5,
        message: "正在编码视频画面",
      });
    },
  });
  return rendered.getBlob();
}

async function prepareFlipbookAudioAssets({
  title,
  pages,
  narrationMode,
  cachedAudioAssets,
  familyCharacterId,
  familyVoiceRevision,
  voiceSampleToken,
  accessToken,
  signal,
  onProgress,
}: {
  title: string;
  pages: StoryPage[];
  narrationMode: StoryVideoNarrationMode;
  cachedAudioAssets?: StoryVideoAudioAsset[];
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  voiceSampleToken?: string;
  accessToken?: string;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}) {
  if (narrationMode === "none") {
    return [];
  }

  const sortedPages = [...pages].sort((first, second) => first.page - second.page);
  const cachedByPage = await verifiedAudioCache(cachedAudioAssets,
    { familyCharacterId, familyVoiceRevision, voiceSampleToken }, accessToken, signal);
  const prepared: StoryVideoAudioAsset[] = [];
  const totalSteps = sortedPages.length + (title.trim() ? 1 : 0);
  let completed = 0;

  const trimmedTitle = title.trim();
  if (trimmedTitle) {
    throwIfAborted(signal);
    const cachedCover = cachedByPage.get(0);
    if (cachedCover?.text === trimmedTitle) {
      prepared.push(cachedCover);
    } else {
      const hasChinese = /[\u4e00-\u9fff]/.test(trimmedTitle);
      const hasLatin = /[A-Za-z]/.test(trimmedTitle);
      const coverAudioMode: Exclude<StoryVideoNarrationMode, "none"> =
        hasChinese && !hasLatin
          ? "zh"
          : !hasChinese && hasLatin
            ? "en"
            : narrationMode;
      const generated = await generateTextAudio({
        page: 0,
        text: trimmedTitle,
        audioMode: coverAudioMode,
        label: "封面书名",
        familyCharacterId,
        familyVoiceRevision,
        voiceSampleToken,
        accessToken,
        signal,
      });
      if (generated) prepared.push(generated);
    }
    completed += 1;
    onProgress?.({
      progress: 0.25 + (completed / Math.max(1, totalSteps)) * 0.23,
      message: "正在准备封面书名配音",
    });
  }

  for (const [index, page] of sortedPages.entries()) {
    throwIfAborted(signal);
    const expectedText = narrationForPage(page, narrationMode).trim();
    const cached = cachedByPage.get(page.page);
    if (cached?.text === expectedText) {
      prepared.push(cached);
    } else if (expectedText) {
      const generated = await generateTextAudio({
        page: page.page,
        text: expectedText,
        audioMode: narrationMode,
        label: `第 ${page.page} 页`,
        familyCharacterId,
        familyVoiceRevision,
        voiceSampleToken,
        accessToken,
        signal,
      });
      if (generated) prepared.push(generated);
    }
    completed += 1;
    onProgress?.({
      progress: 0.25 + (completed / Math.max(1, totalSteps)) * 0.23,
      message: `正在准备第 ${index + 1}/${sortedPages.length} 页配音`,
    });
  }

  return prepared;
}

async function runFlipbookRenderMediaOnWeb({
  plan,
  hardwareAcceleration,
  props,
  totalFrames,
  muted,
  licenseKey,
  signal,
  onProgress,
}: {
  plan: EncodingPlan;
  hardwareAcceleration: HardwareAcceleration;
  props: AlbumFlipVideoCompositionProps;
  totalFrames: number;
  muted: boolean;
  licenseKey: string | undefined;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}): Promise<Blob> {
  ensureAudioDataPolyfill();
  const { renderMediaOnWeb } = await import("@remotion/web-renderer");
  const rendered = await renderMediaOnWeb({
    composition: {
      id: `storybloom-flipbook-${Date.now()}`,
      component: AlbumFlipVideoComposition,
      durationInFrames: totalFrames,
      fps: FLIPBOOK_VIDEO_FPS,
      width: FLIPBOOK_VIDEO_WIDTH,
      height: FLIPBOOK_VIDEO_HEIGHT,
      defaultProps: props,
    },
    inputProps: props,
    container: plan.container,
    videoCodec: plan.videoCodec,
    audioCodec: plan.audioCodec,
    muted,
    videoBitrate: "high",
    audioBitrate: "high",
    hardwareAcceleration,
    pageResponsiveness: "high",
    outputTarget: null,
    signal,
    logLevel: "warn",
    allowHtmlInCanvas: false,
    isProduction: process.env.NODE_ENV === "production",
    ...(licenseKey ? { licenseKey } : {}),
    onProgress: ({ progress }) => {
      onProgress?.({
        progress: 0.5 + progress * 0.5,
        message: "正在编码横屏翻书视频",
      });
    },
  });
  return rendered.getBlob();
}

async function createBlurredBackdrop(
  imageSrc: string | undefined,
  themeKey: Edition["theme"],
): Promise<HTMLCanvasElement> {
  const width = FLIPBOOK_VIDEO_WIDTH;
  const height = FLIPBOOK_VIDEO_HEIGHT;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const theme = paperThemes[themeKey];

  // Warm paper base fallback.
  const baseGrad = ctx.createRadialGradient(
    width * 0.5, height * 0.25, 60,
    width * 0.5, height * 0.5, width * 0.72,
  );
  baseGrad.addColorStop(0, theme.paper);
  baseGrad.addColorStop(1, theme.lining);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  if (imageSrc) {
    let loaded: Awaited<ReturnType<typeof createImage>> | undefined;
    try {
      loaded = await createImage(imageSrc);
      // Downscale first so blur is smooth and uniform even if ctx.filter is unavailable.
      const small = document.createElement("canvas");
      small.width = 160;
      small.height = 90;
      const sctx = small.getContext("2d")!;
      const scale = Math.max(small.width / loaded.naturalWidth, small.height / loaded.naturalHeight);
      const sw = loaded.naturalWidth * scale;
      const sh = loaded.naturalHeight * scale;
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      sctx.drawImage(loaded, (small.width - sw) / 2, (small.height - sh) / 2, sw, sh);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if ("filter" in ctx) {
        ctx.filter = "blur(28px) saturate(1.16) brightness(0.95)";
      }
      // Overscan draw bounds so blur kernels never sample transparent edges.
      const pad = 96;
      ctx.drawImage(small, -pad, -pad, width + pad * 2, height + pad * 2);
      ctx.restore();

      // Soft translucent warm cream veil + gentle cinematic vignette so the book pops.
      ctx.fillStyle = "rgba(248, 243, 234, 0.28)";
      ctx.fillRect(0, 0, width, height);
      const vignette = ctx.createRadialGradient(
        width * 0.5, height * 0.48, height * 0.25,
        width * 0.5, height * 0.5, width * 0.75,
      );
      vignette.addColorStop(0, "rgba(255, 250, 242, 0.06)");
      vignette.addColorStop(1, "rgba(38, 28, 18, 0.26)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    } catch {
      // Keep warm paper gradient fallback if backdrop artwork fails to load.
    } finally {
      loaded?.cleanupObjectUrl?.();
    }
  }

  return canvas;
}

async function renderFlipbookVideo({
  title,
  pages,
  edition: rawEdition,
  dedication,
  en = false,
  narrationMode,
  cachedAudioAssets,
  familyCharacterId,
  familyVoiceRevision,
  voiceSampleToken,
  accessToken,
  signal,
  onProgress,
}: {
  title: string;
  pages: StoryPage[];
  edition?: Partial<Edition>;
  dedication?: string;
  en?: boolean;
  narrationMode: StoryVideoNarrationMode;
  cachedAudioAssets?: StoryVideoAudioAsset[];
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  voiceSampleToken?: string;
  accessToken?: string;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}): Promise<StoryVideoRenderResult> {
  throwIfAborted(signal);
  onProgress?.({ progress: 0.02, message: "正在检查浏览器视频能力" });
  const muted = narrationMode === "none";
  const encodingPlans = await getEncodingPlans(
    muted,
    FLIPBOOK_VIDEO_WIDTH,
    FLIPBOOK_VIDEO_HEIGHT,
  );
  throwIfAborted(signal);

  const sortedPages = [...pages].sort((first, second) => first.page - second.page);
  const edition = normalizeEdition(rawEdition, dedication, sortedPages.length);
  const album = { coverTitle: title, pages: sortedPages, edition };
  const groups = albumOpenings(edition);
  const sheets: Sheet[] = [];
  const animations = new Map<number, { data: ArrayBuffer; layout: PageLayout | "cover" }>();
  const backdrops: HTMLCanvasElement[] = [];
  const textLinesByOpening: DrawnTextLine[][] = [];
  const temporaryUrls: string[] = [];
  const renderSessionId = `flip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const boardColor = paperThemes[edition.theme].ink;

  try {
    const coverImageSrc = getAlbumImage(album, 0);
    const backdropCache = new Map<string, HTMLCanvasElement>();
    const getBackdrop = async (src: string | undefined) => {
      const key = src || "__fallback__";
      const existing = backdropCache.get(key);
      if (existing) return existing;
      const created = await createBlurredBackdrop(src, edition.theme);
      backdropCache.set(key, created);
      return created;
    };

    for (const [index, group] of groups.entries()) {
      throwIfAborted(signal);
      const sheetCanvas = document.createElement("canvas");
      const page = sortedPages[(group[0] || edition.cover) - 1];
      const layout = group[0] === 0 ? "cover" : edition.layouts[group[0] - 1];
      const canAnimate = layout === "cover" ? edition.coverLayout === "arch"
        : edition.spans[group[0] - 1] === 2 && !isPanorama(layout);
      if (page?.animatedIllustration && page.imageUrl && canAnimate) {
        if (typeof ImageDecoder === "undefined" || !(await ImageDecoder.isTypeSupported("image/webp"))) {
          throw new Error(en ? "Use a browser with animated WebP decoding, such as Chrome, to export this book." : "当前浏览器无法逐帧解码 WebP 动图，请使用新版 Chrome 导出这本书。");
        }
        const blob = await fetchBlob(page.imageUrl, signal, "动图读取");
        animations.set(index, { data: await blob.arrayBuffer(), layout });
      }
      const drawn = await drawExportOpening(sheetCanvas, album, group, en);
      sheets.push({ n: group[0], canvas: sheetCanvas, boardColor, totalPages: sortedPages.length });
      textLinesByOpening.push(drawn.textLines);
      const bgSrc = group[0] === 0 || group[0] > sortedPages.length
        ? coverImageSrc
        : getAlbumImage(album, group[0]) ?? coverImageSrc;
      backdrops.push(await getBackdrop(bgSrc));
      onProgress?.({
        progress: 0.05 + ((index + 1) / groups.length) * 0.2,
        message: `正在排版绘本画页 (${index + 1}/${groups.length})`,
      });
    }

    const audioAssets = await prepareFlipbookAudioAssets({
      title,
      pages: sortedPages,
      narrationMode,
      cachedAudioAssets,
      familyCharacterId,
      familyVoiceRevision,
      voiceSampleToken,
      accessToken,
      signal,
      onProgress,
    });

    const timeline = createFlipbookVideoTimeline({
      edition,
      narrationMode,
      audioAssets,
      fps: FLIPBOOK_VIDEO_FPS,
    });
    const totalFrames = getFlipbookVideoTotalFrames(timeline);
    if (totalFrames <= 0) {
      throw new Error("视频时间轴为空。");
    }

    const audioTracks: FlipbookRenderAudioTrack[] = [];
    const audioVolume = familyCharacterId || voiceSampleToken ? 10 ** (-5 / 20) : 1;
    const needsPcmWav =
      !muted &&
      timeline.some((opening) => opening.audioClips.length > 0) &&
      (await browserNeedsPcmWavAudio());
    const wavTranscoder = needsPcmWav ? createWebAudioWavTranscoder() : null;
    try {
      for (const opening of timeline) {
        for (const clip of opening.audioClips) {
          throwIfAborted(signal);
          const rawAudioBlob =
            clip.audioBlob ??
            (await resolveAudioBlob(clip.audioDataUrl, signal));
          const audioBlob = wavTranscoder
            ? await wavTranscoder.toPcmWav(rawAudioBlob)
            : rawAudioBlob;
          const audioSrc = URL.createObjectURL(audioBlob);
          temporaryUrls.push(audioSrc);
          const absStart = opening.startFrame + clip.startFrame;
          audioTracks.push({
            id: `opening-${opening.index}-page-${clip.page}`,
            startFrame: absStart,
            durationInFrames: Math.max(
              1,
              Math.min(clip.durationInFrames + 6, totalFrames - absStart),
            ),
            audioSrc,
            volume: audioVolume,
          });
        }
      }
    } finally {
      wavTranscoder?.dispose();
    }

    const turnBuffer = document.createElement("canvas");
    turnBuffer.width = 1900;
    turnBuffer.height = 1140;
    registerFlipbookAssets(renderSessionId, {
      animation: animations.size ? new FlipbookAnimation(animations) : undefined,
      sheets,
      backdrops,
      textLines: textLinesByOpening,
      turnBuffer,
    });
    const props: AlbumFlipVideoCompositionProps = {
      renderSessionId,
      narrationMode,
      openings: timeline.map(({ index, startFrame, turnInFrames, durationInFrames, audioClips }) => ({
        index,
        startFrame,
        turnInFrames,
        durationInFrames,
        sweepClips: audioClips.map(({ page, startFrame: clipStart, durationInFrames: clipDuration }) => ({
          page,
          startFrame: clipStart,
          durationInFrames: clipDuration,
        })),
      })),
      audioTracks,
    };

    const licenseKey = process.env.NEXT_PUBLIC_REMOTION_LICENSE_KEY?.trim();
    onProgress?.({ progress: 0.5, message: "正在渲染 16:9 横屏翻书视频" });

    const attempts: Array<{
      plan: EncodingPlan;
      hardwareAcceleration: HardwareAcceleration;
    }> = [];
    for (const plan of encodingPlans) {
      attempts.push({ plan, hardwareAcceleration: "prefer-hardware" });
      attempts.push({ plan, hardwareAcceleration: "prefer-software" });
    }

    let lastError: unknown = null;
    for (const [index, attempt] of attempts.entries()) {
      throwIfAborted(signal);
      try {
        const blob = await runFlipbookRenderMediaOnWeb({
          plan: attempt.plan,
          hardwareAcceleration: attempt.hardwareAcceleration,
          props,
          totalFrames,
          muted,
          licenseKey,
          signal,
          onProgress,
        });
        throwIfAborted(signal);
        onProgress?.({ progress: 1, message: "横屏翻书视频已生成" });
        return {
          blob,
          extension: attempt.plan.extension,
          mimeType: attempt.plan.mimeType,
          audioAssets,
        };
      } catch (attemptError) {
        if (
          attemptError instanceof DOMException &&
          attemptError.name === "AbortError"
        ) {
          throw attemptError;
        }
        lastError = attemptError;
        const isLastAttempt = index === attempts.length - 1;
        if (isLastAttempt || !isEncoderSupportError(attemptError)) {
          throw attemptError;
        }
        onProgress?.({ progress: 0.5, message: "正在切换视频编码方式" });
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("视频生成失败，请稍后重试。");
  } finally {
    releaseFlipbookAssets(renderSessionId);
    temporaryUrls.forEach((url) => URL.revokeObjectURL(url));
  }
}

export async function renderStoryVideo({
  recording,
  title,
  pages,
  format = "vertical",
  edition,
  dedication,
  en = false,
  narrationMode,
  cachedAudioAssets,
  familyCharacterId,
  familyVoiceRevision,
  voiceSampleToken,
  accessToken,
  signal,
  onProgress,
}: {
  title: string;
  pages: StoryPage[];
  format?: "flipbook" | "vertical";
  recording?: VideoRecording;
  edition?: Partial<Edition>;
  dedication?: string;
  en?: boolean;
  narrationMode: StoryVideoNarrationMode;
  cachedAudioAssets?: StoryVideoAudioAsset[];
  familyCharacterId?: string;
  familyVoiceRevision?: string;
  voiceSampleToken?: string;
  accessToken?: string;
  signal: AbortSignal;
  onProgress?: (progress: StoryVideoProgress) => void;
}): Promise<StoryVideoRenderResult> {
  if (format === "flipbook") {
    if (recording && narrationMode !== "none" && !familyCharacterId && !voiceSampleToken) {
      const cached = new Map(cachedAudioAssets?.map(asset => [asset.page, asset]));
      if (!pages.every(page => cached.get(page.page)?.text === narrationForPage(page, narrationMode).trim())) {
        const context = new OfflineAudioContext(1, 1, 24000);
        const decode = async (url: string) => {
          const blob = await fetchBlob(url, signal, "绘本旁白读取");
          return context.decodeAudioData(await blob.arrayBuffer());
        };
        const primary = "url" in recording ? recording : recording.zh;
        const secondary = "en" in recording ? recording.en : undefined;
        const [decoded, english] = await Promise.all([decode(primary.url), secondary && decode(secondary.url)]);
        throwIfAborted(signal);
        cachedAudioAssets = [
          ...(cachedAudioAssets ?? []).filter(asset => asset.page === 0),
          ...splitBookRecording(decoded, primary, pages, narrationMode,
            secondary && english ? { decoded: english, recording: secondary } : undefined),
        ];
      }
    }
    return renderFlipbookVideo({
      title,
      pages,
      edition,
      dedication,
      en,
      narrationMode,
      cachedAudioAssets,
      familyCharacterId,
      familyVoiceRevision,
      voiceSampleToken,
      accessToken,
      signal,
      onProgress,
    });
  }
  throwIfAborted(signal);
  onProgress?.({ progress: 0.02, message: "正在检查浏览器视频能力" });
  const encodingPlans = await getEncodingPlans(narrationMode === "none");
  throwIfAborted(signal);

  const timeline = createStoryVideoTimeline({
    pages,
    narrationMode,
  });
  const preparedImages = new Map<number, PreparedImage>();
  const temporaryUrls: string[] = [];

  try {
    for (const [index, scene] of timeline.entries()) {
      const image = await prepareImage(scene.imageUrl, signal);
      preparedImages.set(scene.page, image);
      temporaryUrls.push(image.colorUrl, image.grayscaleUrl);
      onProgress?.({
        progress: 0.05 + ((index + 1) / timeline.length) * 0.15,
        message: `正在处理第 ${index + 1}/${timeline.length} 页插图`,
      });
    }

    const audioAssets = await prepareAudioAssets({
      pages,
      narrationMode,
      cachedAudioAssets,
      familyCharacterId,
      familyVoiceRevision,
      accessToken,
      signal,
      onProgress,
    });
    const finalTimeline = createStoryVideoTimeline({
      pages,
      narrationMode,
      audioAssets,
    });
    const audioByPage = new Map(audioAssets.map((asset) => [asset.page, asset]));
    const renderScenes: StoryVideoRenderScene[] = [];
    const needsPcmWav =
      narrationMode !== "none" &&
      audioAssets.length > 0 &&
      (await browserNeedsPcmWavAudio());
    const wavTranscoder = needsPcmWav ? createWebAudioWavTranscoder() : null;
    try {
      for (const scene of finalTimeline) {
        const image = preparedImages.get(scene.page);
        if (!image) {
          throw new Error(`第 ${scene.page} 页插图处理失败。`);
        }

        const audioAsset = audioByPage.get(scene.page);
        let audioSrc: string | undefined;
        if (audioAsset) {
          throwIfAborted(signal);
          const rawAudioBlob =
            audioAsset.audioBlob ??
            (await resolveAudioBlob(audioAsset.audioDataUrl, signal));
          const audioBlob = wavTranscoder
            ? await wavTranscoder.toPcmWav(rawAudioBlob)
            : rawAudioBlob;
          audioSrc = URL.createObjectURL(audioBlob);
          temporaryUrls.push(audioSrc);
        }

        renderScenes.push({
          page: scene.page,
          subtitlePairs: scene.subtitlePairs,
          imageSrc: image.colorUrl,
          grayscaleImageSrc: image.grayscaleUrl,
          audioSrc,
          // Leave 5 dB of headroom for peaks after MP3 decoding and AAC encoding.
          audioVolume: familyCharacterId ? 10 ** (-5 / 20) : 1,
          audioDurationSeconds: scene.audioDurationSeconds,
          durationInFrames: scene.durationInFrames,
          startFrame: scene.startFrame,
        });
      }
    } finally {
      wavTranscoder?.dispose();
    }
    const totalFrames = getStoryVideoTotalFrames(finalTimeline);
    if (totalFrames <= 0) {
      throw new Error("视频时间轴为空。");
    }

    const props: StoryVideoCompositionProps = {
      title,
      fps: STORY_VIDEO_FPS,
      narrationMode,
      scenes: renderScenes,
    };
    const licenseKey = process.env.NEXT_PUBLIC_REMOTION_LICENSE_KEY?.trim();
    const muted = narrationMode === "none";
    onProgress?.({ progress: 0.5, message: "正在渲染竖屏视频" });

    // Some browsers (e.g. Windows Edge) reject the hardware H.264 encoder even
    // though canRenderMediaOnWeb reports the codec as supported, so fall back
    // from hardware to software encoding, then to VP8/WebM as a last resort.
    const attempts: Array<{
      plan: EncodingPlan;
      hardwareAcceleration: HardwareAcceleration;
    }> = [];
    for (const plan of encodingPlans) {
      attempts.push({ plan, hardwareAcceleration: "prefer-hardware" });
      attempts.push({ plan, hardwareAcceleration: "prefer-software" });
    }

    let lastError: unknown = null;
    for (const [index, attempt] of attempts.entries()) {
      throwIfAborted(signal);
      try {
        const blob = await runRenderMediaOnWeb({
          plan: attempt.plan,
          hardwareAcceleration: attempt.hardwareAcceleration,
          props,
          totalFrames,
          muted,
          licenseKey,
          signal,
          onProgress,
        });
        throwIfAborted(signal);
        onProgress?.({ progress: 1, message: "视频已生成" });
        return {
          blob,
          extension: attempt.plan.extension,
          mimeType: attempt.plan.mimeType,
          audioAssets,
        };
      } catch (attemptError) {
        if (
          attemptError instanceof DOMException &&
          attemptError.name === "AbortError"
        ) {
          throw attemptError;
        }
        lastError = attemptError;
        const isLastAttempt = index === attempts.length - 1;
        if (isLastAttempt || !isEncoderSupportError(attemptError)) {
          throw attemptError;
        }
        onProgress?.({ progress: 0.5, message: "正在切换视频编码方式" });
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("视频生成失败，请稍后重试。");
  } finally {
    temporaryUrls.forEach((url) => URL.revokeObjectURL(url));
  }
}

async function resolveAudioBlob(dataUrl: string, signal: AbortSignal) {
  return fetchBlob(dataUrl, signal, "配音资源读取");
}
