import { drawTurn, type Sheet } from "@/lib/album-turn";
import { albumOpenings, getAlbumImage, paperThemes, type Album, type Edition } from "@/lib/story-edition";
import { drawExportOpening, drawReadingSweep, type DrawnTextLine } from "@/lib/story-edition-canvas";
import {
  FLIPBOOK_AUDIO_LEAD_IN_SECONDS,
  FLIPBOOK_AUDIO_TAIL_SECONDS,
  FLIPBOOK_BACK_HOLD_SECONDS,
  FLIPBOOK_COVER_MIN_SECONDS,
  FLIPBOOK_HARDCOVER_TURN_SECONDS,
  FLIPBOOK_MIN_PAGE_SECONDS,
  FLIPBOOK_PAGE_TURN_SECONDS,
  FLIPBOOK_SILENT_PAGE_SECONDS,
  FLIPBOOK_VIDEO_FPS,
  FLIPBOOK_VIDEO_HEIGHT,
  FLIPBOOK_VIDEO_WIDTH,
  getFlipbookFrameState,
  type StoryVideoNarrationMode,
} from "@/lib/story-video";

export type SkillVideoNarrationMode = StoryVideoNarrationMode;
export type TrackDurations = Partial<Record<"zh" | "en", number>>;

export type SkillVideoSweepClip = {
  page: number;
  lang: "zh" | "en";
  startFrame: number;
  durationInFrames: number;
};

export type SkillVideoOpeningPlan = {
  index: number;
  pages: number[];
  startFrame: number;
  turnInFrames: number;
  durationInFrames: number;
  sweepClips: SkillVideoSweepClip[];
};

export type SkillVideoAudioClip = {
  page: number;
  lang: "zh" | "en";
  startFrame: number;
  startMs: number;
  durationInFrames: number;
  durationSeconds: number;
};

export type SkillVideoTimeline = {
  fps: number;
  width: number;
  height: number;
  totalFrames: number;
  durationSeconds: number;
  openings: SkillVideoOpeningPlan[];
  audioClips: SkillVideoAudioClip[];
};

const BILINGUAL_GAP_SECONDS = 0.35;
const BOOK_DRAW_WIDTH = 1140;
const BOOK_DRAW_HEIGHT = 684;
const BOOK_DRAW_X = (FLIPBOOK_VIDEO_WIDTH - BOOK_DRAW_WIDTH) / 2;
const BOOK_DRAW_Y = (FLIPBOOK_VIDEO_HEIGHT - BOOK_DRAW_HEIGHT) / 2;

function languagesForMode(mode: SkillVideoNarrationMode): Array<"zh" | "en"> {
  if (mode === "zh") return ["zh"];
  if (mode === "en") return ["en"];
  if (mode === "zh-en") return ["zh", "en"];
  return [];
}

export function planSkillVideoTimeline({
  edition,
  narrationMode,
  trackDurations = [],
  fps = FLIPBOOK_VIDEO_FPS,
}: {
  edition: Edition;
  narrationMode: SkillVideoNarrationMode;
  trackDurations?: TrackDurations[];
  fps?: number;
}): SkillVideoTimeline {
  const groups = albumOpenings(edition);
  const langs = languagesForMode(narrationMode);
  const leadInFrames = Math.round(FLIPBOOK_AUDIO_LEAD_IN_SECONDS * fps);
  const tailFrames = Math.round(FLIPBOOK_AUDIO_TAIL_SECONDS * fps);
  const gapFrames = Math.round(BILINGUAL_GAP_SECONDS * fps);
  const hardcoverTurnFrames = Math.round(FLIPBOOK_HARDCOVER_TURN_SECONDS * fps);
  const pageTurnFrames = Math.round(FLIPBOOK_PAGE_TURN_SECONDS * fps);

  let cursor = 0;
  const audioClips: SkillVideoAudioClip[] = [];
  const openings: SkillVideoOpeningPlan[] = groups.map((group, index) => {
    const isCover = group[0] === 0;
    const isBack = group[0] > edition.layouts.length;
    const prevIsCover = index > 0 && groups[index - 1][0] === 0;
    const turnInFrames = isCover
      ? 0
      : isBack || prevIsCover
        ? hardcoverTurnFrames
        : pageTurnFrames;

    const sweepClips: SkillVideoSweepClip[] = [];
    let bodyFrames = 0;

    if (isCover) {
      let localCursor = leadInFrames;
      let playedAny = false;
      for (const lang of langs) {
        const dur = trackDurations[0]?.[lang] ?? 0;
        if (dur > 0) {
          if (playedAny) localCursor += gapFrames;
          const clipFrames = Math.ceil(dur * fps);
          const absStart = cursor + localCursor;
          audioClips.push({
            page: 0,
            lang,
            startFrame: absStart,
            startMs: Math.round((absStart / fps) * 1000),
            durationInFrames: clipFrames,
            durationSeconds: dur,
          });
          localCursor += clipFrames;
          playedAny = true;
        }
      }
      bodyFrames = playedAny
        ? Math.max(Math.ceil(FLIPBOOK_COVER_MIN_SECONDS * fps), localCursor + Math.round(0.65 * fps))
        : Math.ceil(FLIPBOOK_COVER_MIN_SECONDS * fps);
    } else if (isBack) {
      bodyFrames = Math.ceil(FLIPBOOK_BACK_HOLD_SECONDS * fps);
    } else {
      let localCursor = turnInFrames;
      for (const pageNumber of group) {
        const available = langs
          .map((lang) => ({ lang, dur: trackDurations[pageNumber]?.[lang] ?? 0 }))
          .filter((item) => item.dur > 0);
        if (available.length > 0) {
          const slotStart = localCursor;
          let clipCursor = slotStart + leadInFrames;
          for (let i = 0; i < available.length; i++) {
            const { lang, dur } = available[i];
            if (i > 0) clipCursor += gapFrames;
            const clipFrames = Math.ceil(dur * fps);
            const absStart = cursor + clipCursor;
            audioClips.push({
              page: pageNumber,
              lang,
              startFrame: absStart,
              startMs: Math.round((absStart / fps) * 1000),
              durationInFrames: clipFrames,
              durationSeconds: dur,
            });
            sweepClips.push({
              page: pageNumber,
              lang,
              startFrame: clipCursor,
              durationInFrames: clipFrames,
            });
            clipCursor += clipFrames;
          }
          const narratedSlot = clipCursor - slotStart + tailFrames;
          localCursor = slotStart + Math.max(Math.ceil(FLIPBOOK_MIN_PAGE_SECONDS * fps), narratedSlot);
        } else {
          localCursor += Math.ceil(FLIPBOOK_SILENT_PAGE_SECONDS * fps);
        }
      }
      bodyFrames = localCursor - turnInFrames;
    }

    const durationInFrames = turnInFrames + bodyFrames;
    const plan: SkillVideoOpeningPlan = {
      index,
      pages: group,
      startFrame: cursor,
      turnInFrames,
      durationInFrames,
      sweepClips,
    };
    cursor += durationInFrames;
    return plan;
  });

  return {
    fps,
    width: FLIPBOOK_VIDEO_WIDTH,
    height: FLIPBOOK_VIDEO_HEIGHT,
    totalFrames: cursor,
    durationSeconds: cursor / fps,
    openings,
    audioClips,
  };
}

async function loadLocalImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function createBackdropCanvas(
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

  const baseGrad = ctx.createRadialGradient(
    width * 0.5, height * 0.25, 60,
    width * 0.5, height * 0.5, width * 0.72,
  );
  baseGrad.addColorStop(0, theme.paper);
  baseGrad.addColorStop(1, theme.lining);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  if (imageSrc) {
    try {
      const loaded = await loadLocalImage(imageSrc);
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
      const pad = 96;
      ctx.drawImage(small, -pad, -pad, width + pad * 2, height + pad * 2);
      ctx.restore();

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
      // Keep warm paper gradient fallback.
    }
  }
  return canvas;
}

export async function createSkillVideoRenderer({
  album,
  narrationMode,
  trackDurations,
  en = false,
  onProgress,
}: {
  album: Album;
  narrationMode: SkillVideoNarrationMode;
  trackDurations: TrackDurations[];
  en?: boolean;
  onProgress?: (message: string) => void;
}) {
  const groups = albumOpenings(album.edition);
  const sheets: Sheet[] = [];
  const backdrops: HTMLCanvasElement[] = [];
  const textLines: DrawnTextLine[][] = [];
  const boardColor = paperThemes[album.edition.theme].ink;
  const coverImageSrc = getAlbumImage(album, 0);
  const backdropCache = new Map<string, HTMLCanvasElement>();

  async function getBackdrop(src: string | undefined) {
    const key = src || "__fallback__";
    const existing = backdropCache.get(key);
    if (existing) return existing;
    const created = await createBackdropCanvas(src, album.edition.theme);
    backdropCache.set(key, created);
    return created;
  }

  for (const [index, group] of groups.entries()) {
    onProgress?.(`排版视频画页 / Preparing frames ${index + 1} / ${groups.length}`);
    const sheetCanvas = document.createElement("canvas");
    const drawn = await drawExportOpening(sheetCanvas, album, group, en);
    sheets.push({ n: group[0], canvas: sheetCanvas, boardColor, totalPages: album.pages.length });
    textLines.push(drawn.textLines);
    const bgSrc =
      group[0] === 0 || group[0] > album.pages.length
        ? coverImageSrc
        : getAlbumImage(album, group[0]) ?? coverImageSrc;
    backdrops.push(await getBackdrop(bgSrc));
  }

  const timeline = planSkillVideoTimeline({
    edition: album.edition,
    narrationMode,
    trackDurations,
    fps: FLIPBOOK_VIDEO_FPS,
  });

  const canvas = document.createElement("canvas");
  canvas.width = FLIPBOOK_VIDEO_WIDTH;
  canvas.height = FLIPBOOK_VIDEO_HEIGHT;
  const ctx = canvas.getContext("2d")!;

  const turnBuffer = document.createElement("canvas");
  turnBuffer.width = 1900;
  turnBuffer.height = 1140;
  const turnCtx = turnBuffer.getContext("2d")!;

  function frameKey(frame: number): string {
    const { fromIndex, toIndex, progress } = getFlipbookFrameState(timeline.openings, frame);
    if (progress < 1) return `turn:${fromIndex}:${toIndex}:${progress.toFixed(5)}`;
    const opening = timeline.openings[toIndex];
    if (!opening || !opening.sweepClips.length || narrationMode === "none") {
      return `rest:${toIndex}`;
    }
    const localFrame = frame - opening.startFrame;
    const sweepState = opening.sweepClips
      .map((clip) => {
        if (localFrame < clip.startFrame) return "0";
        const p = Math.min(1, (localFrame - clip.startFrame) / Math.max(1, clip.durationInFrames));
        return p >= 1 ? "1" : p.toFixed(4);
      })
      .join(",");
    return `rest:${toIndex}:${sweepState}`;
  }

  let lastKey = "";

  function drawFrame(frame: number): boolean {
    const key = frameKey(frame);
    if (key === lastKey) return false;
    lastKey = key;

    const { fromIndex, toIndex, progress } = getFlipbookFrameState(timeline.openings, frame);
    const fromSheet = sheets[fromIndex] ?? sheets[0];
    const toSheet = sheets[toIndex] ?? fromSheet;
    const fromBackdrop = backdrops[fromIndex] ?? backdrops[0];
    const toBackdrop = backdrops[toIndex] ?? fromBackdrop;

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.drawImage(fromBackdrop, 0, 0, FLIPBOOK_VIDEO_WIDTH, FLIPBOOK_VIDEO_HEIGHT);
    if (toBackdrop !== fromBackdrop && progress > 0) {
      ctx.globalAlpha = Math.min(1, Math.max(0, progress));
      ctx.drawImage(toBackdrop, 0, 0, FLIPBOOK_VIDEO_WIDTH, FLIPBOOK_VIDEO_HEIGHT);
    }
    ctx.restore();

    drawTurn(turnCtx, fromSheet, toSheet, progress, true);

    if (progress >= 1 && narrationMode !== "none") {
      const opening = timeline.openings[toIndex];
      const lines = textLines[toIndex];
      if (opening && lines?.length && opening.sweepClips.length) {
        const localFrame = frame - opening.startFrame;
        const offsetX = (turnBuffer.width - toSheet.canvas.width) / 2;
        const offsetY = (turnBuffer.height - 1000) / 2;
        turnCtx.save();
        turnCtx.translate(offsetX, offsetY);
        for (const clip of opening.sweepClips) {
          if (localFrame < clip.startFrame) continue;
          const sweepProgress = Math.min(
            1,
            Math.max(0, (localFrame - clip.startFrame) / Math.max(1, clip.durationInFrames)),
          );
          drawReadingSweep(turnCtx, lines, clip.page, sweepProgress, clip.lang);
        }
        turnCtx.restore();
      }
    }

    ctx.drawImage(
      turnBuffer,
      0, 0, turnBuffer.width, turnBuffer.height,
      BOOK_DRAW_X, BOOK_DRAW_Y, BOOK_DRAW_WIDTH, BOOK_DRAW_HEIGHT,
    );
    return true;
  }

  return { canvas, timeline, frameKey, drawFrame };
}
