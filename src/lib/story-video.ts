import type { Edition } from "@/lib/story-edition";
import { albumOpenings } from "@/lib/story-edition";
import type { StoryPage } from "@/types";

export type StoryVideoNarrationMode = "zh" | "en" | "zh-en" | "none";

export const STORY_VIDEO_FPS = 24;
export const STORY_VIDEO_WIDTH = 720;
export const STORY_VIDEO_HEIGHT = 1280;
export const STORY_VIDEO_MIN_SCENE_SECONDS = 6.4;
export const STORY_VIDEO_AUDIO_LEAD_IN_SECONDS = 0.45;
export const STORY_VIDEO_AUDIO_TAIL_SECONDS = 0.55;

export function getStoryVideoTransitionFrames(fps = STORY_VIDEO_FPS) {
  const blankFrames = Math.round(0.2 * fps);
  const grayscaleEnd = blankFrames + Math.round(1.45 * fps);
  const colorEnd = grayscaleEnd + Math.round(1.2 * fps);
  return { blankFrames, grayscaleEnd, colorEnd };
}

function interpolateStoryVideoReveal(
  frame: number,
  startFrame: number,
  endFrame: number,
) {
  if (frame <= startFrame) return 0;
  if (frame >= endFrame) return 100;
  return ((frame - startFrame) / Math.max(1, endFrame - startFrame)) * 100;
}

export function getStoryVideoImageReveal({
  frame,
  fps = STORY_VIDEO_FPS,
  coverScene,
}: {
  frame: number;
  fps?: number;
  coverScene: boolean;
}) {
  if (coverScene) {
    return { grayReveal: 100, colorReveal: 100 };
  }

  const { blankFrames, grayscaleEnd, colorEnd } =
    getStoryVideoTransitionFrames(fps);
  return {
    grayReveal: interpolateStoryVideoReveal(
      frame,
      blankFrames,
      grayscaleEnd,
    ),
    colorReveal: interpolateStoryVideoReveal(
      frame,
      grayscaleEnd,
      colorEnd,
    ),
  };
}

export type StoryVideoAudioAsset = {
  page: number;
  text: string;
  audioDataUrl: string;
  audioBlob?: Blob;
  durationSeconds: number;
};

export type StoryVideoSubtitlePair = {
  zh: string;
  en: string;
};

export type StoryVideoTimelineScene = {
  page: number;
  zhText: string;
  enText: string;
  subtitlePairs: StoryVideoSubtitlePair[];
  imageUrl: string;
  narrationText: string;
  audioDataUrl?: string;
  audioBlob?: Blob;
  audioDurationSeconds: number;
  durationInFrames: number;
  startFrame: number;
};

function splitStoryVideoSentences(text: string, language: "zh" | "en") {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return [];
  }

  const pattern =
    language === "zh"
      ? /[^。！？!?；;]+(?:[。！？!?；;]+[”’"']*|$)/g
      : /[^.!?;]+(?:[.!?;]+[”’"']*|$)/g;
  const sentences = normalized
    .match(pattern)
    ?.map((sentence) => sentence.trim())
    .filter(Boolean);

  return sentences?.length ? sentences : [normalized];
}

export function createStoryVideoSubtitlePairs(
  zhText: string,
  enText: string,
): StoryVideoSubtitlePair[] {
  const zhSentences = splitStoryVideoSentences(zhText, "zh");
  const enSentences = splitStoryVideoSentences(enText, "en");
  const pairCount = Math.max(zhSentences.length, enSentences.length);

  return Array.from({ length: pairCount }, (_, index) => ({
    zh: zhSentences[index] ?? "",
    en: enSentences[index] ?? "",
  }));
}

export function getStoryVideoReadinessError(
  pages: StoryPage[],
  totalPages: number,
) {
  if (pages.length === 0 || pages.length !== totalPages) {
    return "绘本页面还没有准备完整。";
  }

  const unavailablePage = pages.find(
    (page) => !page.imageUrl || page.imageStatus !== "complete",
  );
  if (unavailablePage) {
    return `第 ${unavailablePage.page} 页插图还没有准备完成。`;
  }

  return null;
}

export function getStoryVideoNarrationText(
  page: Pick<StoryPage, "zhText" | "enText">,
  mode: StoryVideoNarrationMode,
) {
  if (mode === "none") {
    return "";
  }

  if (mode === "zh") {
    return page.zhText.trim() || page.enText.trim();
  }

  if (mode === "en") {
    return page.enText.trim() || page.zhText.trim();
  }

  return [page.zhText.trim(), page.enText.trim()].filter(Boolean).join("\n");
}

export function calculateStoryVideoSceneFrames(
  audioDurationSeconds: number,
  fps = STORY_VIDEO_FPS,
) {
  const minimumFrames = Math.ceil(STORY_VIDEO_MIN_SCENE_SECONDS * fps);
  const narratedFrames = Math.ceil(
    (Math.max(0, audioDurationSeconds) +
      STORY_VIDEO_AUDIO_LEAD_IN_SECONDS +
      STORY_VIDEO_AUDIO_TAIL_SECONDS) *
      fps,
  );

  return Math.max(minimumFrames, narratedFrames);
}

export function createStoryVideoTimeline({
  pages,
  narrationMode,
  audioAssets = [],
  fps = STORY_VIDEO_FPS,
}: {
  pages: StoryPage[];
  narrationMode: StoryVideoNarrationMode;
  audioAssets?: StoryVideoAudioAsset[];
  fps?: number;
}) {
  const audioByPage = new Map(audioAssets.map((asset) => [asset.page, asset]));
  let startFrame = 0;

  return [...pages]
    .sort((first, second) => first.page - second.page)
    .map((page): StoryVideoTimelineScene => {
      if (!page.imageUrl) {
        throw new Error(`第 ${page.page} 页缺少插图。`);
      }

      const narrationText = getStoryVideoNarrationText(page, narrationMode);
      const audioAsset = audioByPage.get(page.page);
      const audioDurationSeconds = audioAsset?.durationSeconds ?? 0;
      const durationInFrames = calculateStoryVideoSceneFrames(
        audioDurationSeconds,
        fps,
      );
      const scene: StoryVideoTimelineScene = {
        page: page.page,
        zhText: page.zhText,
        enText: page.enText,
        subtitlePairs: createStoryVideoSubtitlePairs(
          page.zhText,
          page.enText,
        ),
        imageUrl: page.imageUrl,
        narrationText,
        audioDataUrl: audioAsset?.audioDataUrl,
        audioBlob: audioAsset?.audioBlob,
        audioDurationSeconds,
        durationInFrames,
        startFrame,
      };

      startFrame += durationInFrames;
      return scene;
    });
}

export function getStoryVideoTotalFrames(
  scenes: Pick<StoryVideoTimelineScene, "startFrame" | "durationInFrames">[],
) {
  const lastScene = scenes[scenes.length - 1];
  return lastScene ? lastScene.startFrame + lastScene.durationInFrames : 0;
}

export const FLIPBOOK_VIDEO_FPS = 24;
export const FLIPBOOK_VIDEO_WIDTH = 1280;
export const FLIPBOOK_VIDEO_HEIGHT = 720;
export const FLIPBOOK_COVER_MIN_SECONDS = 2.2;
export const FLIPBOOK_BACK_HOLD_SECONDS = 2.6;
export const FLIPBOOK_SILENT_PAGE_SECONDS = 4.2;
export const FLIPBOOK_MIN_PAGE_SECONDS = 2.4;
export const FLIPBOOK_AUDIO_LEAD_IN_SECONDS = 0.35;
export const FLIPBOOK_AUDIO_TAIL_SECONDS = 0.45;
export const FLIPBOOK_HARDCOVER_TURN_SECONDS = 0.78;
export const FLIPBOOK_PAGE_TURN_SECONDS = 0.67;

export type FlipbookVideoAudioClip = {
  page: number;
  startFrame: number;
  durationInFrames: number;
  audioDataUrl: string;
  audioBlob?: Blob;
  durationSeconds: number;
};

export type FlipbookVideoOpening = {
  index: number;
  pages: number[];
  startFrame: number;
  turnInFrames: number;
  durationInFrames: number;
  audioClips: FlipbookVideoAudioClip[];
};

export function createFlipbookVideoTimeline({
  edition,
  narrationMode,
  audioAssets = [],
  fps = FLIPBOOK_VIDEO_FPS,
}: {
  edition: Edition;
  narrationMode: StoryVideoNarrationMode;
  audioAssets?: StoryVideoAudioAsset[];
  fps?: number;
}): FlipbookVideoOpening[] {
  const openings = albumOpenings(edition);
  const audioByPage = new Map(audioAssets.map((asset) => [asset.page, asset]));
  const leadInFrames = Math.round(FLIPBOOK_AUDIO_LEAD_IN_SECONDS * fps);
  const tailFrames = Math.round(FLIPBOOK_AUDIO_TAIL_SECONDS * fps);
  const hardcoverTurnFrames = Math.round(FLIPBOOK_HARDCOVER_TURN_SECONDS * fps);
  const pageTurnFrames = Math.round(FLIPBOOK_PAGE_TURN_SECONDS * fps);

  let cursor = 0;
  return openings.map((group, index) => {
    const isCover = group[0] === 0;
    const isBack = group[0] > edition.layouts.length;
    const prevIsCover = index > 0 && openings[index - 1][0] === 0;
    const turnInFrames = isCover
      ? 0
      : isBack || prevIsCover
        ? hardcoverTurnFrames
        : pageTurnFrames;

    const audioClips: FlipbookVideoAudioClip[] = [];
    let bodyFrames = 0;

    if (isCover) {
      const coverAudio = narrationMode === "none" ? undefined : audioByPage.get(0);
      if (coverAudio && coverAudio.durationSeconds > 0) {
        const clipFrames = Math.ceil(coverAudio.durationSeconds * fps);
        audioClips.push({
          page: 0,
          startFrame: leadInFrames,
          durationInFrames: clipFrames,
          audioDataUrl: coverAudio.audioDataUrl,
          audioBlob: coverAudio.audioBlob,
          durationSeconds: coverAudio.durationSeconds,
        });
        bodyFrames = Math.max(
          Math.ceil(FLIPBOOK_COVER_MIN_SECONDS * fps),
          leadInFrames + clipFrames + Math.round(0.65 * fps),
        );
      } else {
        bodyFrames = Math.ceil(FLIPBOOK_COVER_MIN_SECONDS * fps);
      }
    } else if (isBack) {
      bodyFrames = Math.ceil(FLIPBOOK_BACK_HOLD_SECONDS * fps);
    } else {
      let localCursor = turnInFrames;
      for (const pageNumber of group) {
        const asset = narrationMode === "none" ? undefined : audioByPage.get(pageNumber);
        if (asset && asset.durationSeconds > 0) {
          const clipStart = localCursor + leadInFrames;
          const clipFrames = Math.ceil(asset.durationSeconds * fps);
          audioClips.push({
            page: pageNumber,
            startFrame: clipStart,
            durationInFrames: clipFrames,
            audioDataUrl: asset.audioDataUrl,
            audioBlob: asset.audioBlob,
            durationSeconds: asset.durationSeconds,
          });
          const narratedSlot = leadInFrames + clipFrames + tailFrames;
          localCursor += Math.max(Math.ceil(FLIPBOOK_MIN_PAGE_SECONDS * fps), narratedSlot);
        } else {
          localCursor += Math.ceil(FLIPBOOK_SILENT_PAGE_SECONDS * fps);
        }
      }
      bodyFrames = localCursor - turnInFrames;
    }

    const durationInFrames = turnInFrames + bodyFrames;
    const entry: FlipbookVideoOpening = {
      index,
      pages: group,
      startFrame: cursor,
      turnInFrames,
      durationInFrames,
      audioClips,
    };
    cursor += durationInFrames;
    return entry;
  });
}

export function getFlipbookVideoTotalFrames(
  openings: Pick<FlipbookVideoOpening, "startFrame" | "durationInFrames">[],
) {
  const last = openings[openings.length - 1];
  return last ? last.startFrame + last.durationInFrames : 0;
}

export function getFlipbookFrameState(
  openings: Pick<FlipbookVideoOpening, "index" | "startFrame" | "turnInFrames" | "durationInFrames">[],
  frame: number,
): { fromIndex: number; toIndex: number; progress: number } {
  if (openings.length === 0) return { fromIndex: 0, toIndex: 0, progress: 1 };
  const clamped = Math.max(0, frame);
  let active = openings[openings.length - 1];
  for (const opening of openings) {
    if (clamped < opening.startFrame + opening.durationInFrames) {
      active = opening;
      break;
    }
  }
  const local = clamped - active.startFrame;
  if (active.index > 0 && active.turnInFrames > 0 && local < active.turnInFrames) {
    return {
      fromIndex: active.index - 1,
      toIndex: active.index,
      progress: local / active.turnInFrames,
    };
  }
  return {
    fromIndex: active.index,
    toIndex: active.index,
    progress: 1,
  };
}

export function createStoryVideoFilename(
  title: string,
  extension: "mp4" | "webm",
) {
  const safeTitle = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

  return `${safeTitle || "storybloom-story"}.${extension}`;
}
