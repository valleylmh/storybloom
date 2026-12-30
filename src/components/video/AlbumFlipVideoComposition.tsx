import { useLayoutEffect, useRef } from "react";
import { Audio } from "@remotion/media";
import { AbsoluteFill, Sequence, useCurrentFrame, useDelayRender } from "remotion";
import type { FlipbookAnimation } from "@/lib/flipbook-animation";
import { drawTurn, type Sheet } from "@/lib/album-turn";
import {
  drawReadingSweep,
  type DrawnTextLine,
} from "@/lib/story-edition-canvas";
import {
  FLIPBOOK_VIDEO_HEIGHT,
  FLIPBOOK_VIDEO_FPS,
  FLIPBOOK_VIDEO_WIDTH,
  getFlipbookFrameState,
  type StoryVideoNarrationMode,
} from "@/lib/story-video";

export type FlipbookRenderAssets = {
  animation?: FlipbookAnimation;
  sheets: Sheet[];
  backdrops: HTMLCanvasElement[];
  textLines: DrawnTextLine[][];
  turnBuffer: HTMLCanvasElement;
};

const renderAssetStore = new Map<string, FlipbookRenderAssets>();

export function registerFlipbookAssets(
  sessionId: string,
  assets: FlipbookRenderAssets,
) {
  renderAssetStore.set(sessionId, assets);
}

export function releaseFlipbookAssets(sessionId: string) {
  renderAssetStore.get(sessionId)?.animation?.close();
  renderAssetStore.delete(sessionId);
}

export type FlipbookRenderSweepClip = {
  page: number;
  startFrame: number;
  durationInFrames: number;
};

export type FlipbookRenderOpening = {
  index: number;
  startFrame: number;
  turnInFrames: number;
  durationInFrames: number;
  sweepClips: FlipbookRenderSweepClip[];
};

export type FlipbookRenderAudioTrack = {
  id: string;
  startFrame: number;
  durationInFrames: number;
  audioSrc: string;
  volume: number;
};

export type AlbumFlipVideoCompositionProps = Record<string, unknown> & {
  renderSessionId: string;
  narrationMode: StoryVideoNarrationMode;
  openings: FlipbookRenderOpening[];
  audioTracks: FlipbookRenderAudioTrack[];
};

const BOOK_DRAW_WIDTH = 1140;
const BOOK_DRAW_HEIGHT = 684;
const BOOK_DRAW_X = (FLIPBOOK_VIDEO_WIDTH - BOOK_DRAW_WIDTH) / 2;
const BOOK_DRAW_Y = (FLIPBOOK_VIDEO_HEIGHT - BOOK_DRAW_HEIGHT) / 2;

export function AlbumFlipVideoComposition({
  renderSessionId,
  narrationMode,
  openings,
  audioTracks,
}: AlbumFlipVideoCompositionProps) {
  const frame = useCurrentFrame();
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const assets = renderAssetStore.get(renderSessionId);
    if (!canvas || !assets || assets.sheets.length === 0) {
      return;
    }
    const ctx = canvas.getContext("2d");
    const turnCtx = assets.turnBuffer.getContext("2d");
    if (!ctx || !turnCtx) {
      return;
    }

    const { fromIndex, toIndex, progress } = getFlipbookFrameState(
      openings,
      frame,
    );
    const fromSheet = assets.sheets[fromIndex] ?? assets.sheets[0];
    const toSheet = assets.sheets[toIndex] ?? fromSheet;
    const fromBackdrop = assets.backdrops[fromIndex] ?? assets.backdrops[0];
    const toBackdrop = assets.backdrops[toIndex] ?? fromBackdrop;

    const paintFrame = () => {
      // 1. Paint Gaussian-blurred artwork backdrop directly onto the 1280x720 canvas
      // (cross-fading smoothly during page turns, guaranteeing no black bars).
      ctx.save();
      ctx.globalAlpha = 1;
      if (fromBackdrop) {
        ctx.drawImage(fromBackdrop, 0, 0, FLIPBOOK_VIDEO_WIDTH, FLIPBOOK_VIDEO_HEIGHT);
      } else {
        ctx.fillStyle = "#f2ebe0";
        ctx.fillRect(0, 0, FLIPBOOK_VIDEO_WIDTH, FLIPBOOK_VIDEO_HEIGHT);
      }
      if (toBackdrop && toBackdrop !== fromBackdrop && progress > 0) {
        ctx.globalAlpha = Math.min(1, Math.max(0, progress));
        ctx.drawImage(toBackdrop, 0, 0, FLIPBOOK_VIDEO_WIDTH, FLIPBOOK_VIDEO_HEIGHT);
      }
      ctx.restore();

      // 2. Render 3D hardcover + stacked pages + page-turn curl into the 1900x1140 buffer.
      drawTurn(turnCtx, fromSheet, toSheet, progress, true);

      // 3. Overlay synchronized karaoke reading sweep on resting pages during narration.
      if (progress >= 1 && narrationMode !== "none") {
        const opening = openings[toIndex];
        const lines = assets.textLines[toIndex];
        if (opening && lines?.length && opening.sweepClips.length) {
          const localFrame = frame - opening.startFrame;
          const offsetX = (assets.turnBuffer.width - toSheet.canvas.width) / 2;
          const offsetY = (assets.turnBuffer.height - 1000) / 2;
          turnCtx.save();
          turnCtx.translate(offsetX, offsetY);
          for (const clip of opening.sweepClips) {
            if (localFrame < clip.startFrame) continue;
            const sweepProgress = Math.min(
              1,
              Math.max(0, (localFrame - clip.startFrame) / Math.max(1, clip.durationInFrames)),
            );
            drawReadingSweep(turnCtx, lines, clip.page, sweepProgress, narrationMode);
          }
          turnCtx.restore();
        }
      }

      // 4. Composite the book buffer cleanly centered over the Gaussian-blurred backdrop.
      ctx.drawImage(
        assets.turnBuffer,
        0,
        0,
        assets.turnBuffer.width,
        assets.turnBuffer.height,
        BOOK_DRAW_X,
        BOOK_DRAW_Y,
        BOOK_DRAW_WIDTH,
        BOOK_DRAW_HEIGHT,
      );
    };

    if (!assets.animation || progress < 1) {
      paintFrame();
      return;
    }
    const opening = openings[toIndex];
    const elapsed = frame - opening.startFrame - opening.turnInFrames;
    const handle = delayRender("Decode animated book page");
    let active = true;
    void assets.animation.paint(toIndex, Math.round(elapsed * 1e6 / FLIPBOOK_VIDEO_FPS), toSheet.canvas)
      .then(() => { if (active) paintFrame(); })
      .catch(error => { if (active) cancelRender(error); })
      .finally(() => continueRender(handle));
    return () => { active = false; };
  }, [frame, narrationMode, openings, renderSessionId, delayRender, continueRender, cancelRender]);

  return (
    <AbsoluteFill>
      <canvas
        ref={canvasRef}
        width={FLIPBOOK_VIDEO_WIDTH}
        height={FLIPBOOK_VIDEO_HEIGHT}
        style={{
          width: FLIPBOOK_VIDEO_WIDTH,
          height: FLIPBOOK_VIDEO_HEIGHT,
          display: "block",
        }}
      />
      {audioTracks.map((track) => (
        <Sequence
          key={track.id}
          from={track.startFrame}
          durationInFrames={track.durationInFrames}
        >
          <Audio src={track.audioSrc} volume={track.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
