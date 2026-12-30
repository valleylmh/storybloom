"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { drawTurn, leafWidth, type Sheet } from "@/lib/album-turn";
import { createImage, type CanvasImage } from "@/lib/social-share";
import {
  bilingualPairs, getAlbumImage, isPanorama, openingFor, moveCaption, paperThemes,
  type Album, type CaptionPoint, type CopyLanguage,
} from "@/lib/story-edition";
import { spreadArtFrame, constrainCaption, drawOpening, drawReadingSweep, EditionFontError, overlaps, type CaptionBox, type DrawnTextLine } from "@/lib/story-edition-canvas";
import type { AlbumPlayback } from "@/lib/reader/album-playback";
import styles from "./StoryWorkbench.module.css";

type Drag = {
  pointer: number;
  box: CaptionBox;
  startX: number;
  startY: number;
  scale: number;
  point: CaptionPoint;
};
export type AlbumReadingSweep = {
  page: number;
  mode: "zh" | "en" | "zh-en";
  playing: boolean;
  positionMs: number;
  durationMs: number;
};

type Props = {
  book: Album;
  n: number;
  en: boolean;
  animate?: boolean;
  playback?: AlbumPlayback;
  readingSweep?: AlbumReadingSweep | null;
  zoomed?: boolean;
  onMove?: (page: number, lang: CaptionBox["language"], point: CaptionPoint) => void;
  onPick?: (page: number, lang: CopyLanguage) => void;
  selectedLanguage?: CopyLanguage;
  onFocusPage?: (page: number) => void;
};

function useIllustration(src: string | undefined, retry: number, skip: () => boolean) {
  const source = useRef<Promise<CanvasImage>>();
  const isPrepared = useRef(skip);
  isPrepared.current = skip;
  useEffect(() => {
    if (isPrepared.current()) {
      source.current = undefined;
      return;
    }
    const image = src ? createImage(src) : undefined;
    source.current = image;
    return () => { void image?.then(value => value.cleanupObjectUrl?.(), () => undefined); };
  }, [src,retry]);
  return source;
}

// Only retain one upcoming opening. drawOpening owns and releases its decoded images.
function prepareOpening(book: Album, pages: number[], en: boolean) {
  const canvas = document.createElement("canvas");
  const snapshot = pages.map(n => book.pages[n-1]);
  const result = drawOpening(canvas, book, pages, en);
  return {
    canvas, result,
    matches(album: Album, group: number[], english: boolean) {
      return en === english && book.edition === album.edition && book.coverTitle === album.coverTitle &&
        pages.length === group.length && pages.every((n,i) => {
          const page = album.pages[n-1], old = snapshot[i];
          return group[i] === n && page?.zhText === old?.zhText && page?.enText === old?.enText &&
            getAlbumImage(book,n) === getAlbumImage(album,n);
        });
    },
  };
}

function centerOf(box: CaptionBox) {
  return { x: (box.x + box.w/2) / box.pageWidth, y: (box.y + box.h/2) / 1000 };
}

export function AlbumPage({ book, n, en, playback, readingSweep = null, animate = false, zoomed = false, onMove, onPick, selectedLanguage, onFocusPage }: Props) {
  const last = useRef<Sheet>();
  const textLinesRef = useRef<DrawnTextLine[]>([]);
  const sweepPaintedRef = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState<{ message: string; retryable: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [turning, setTurning] = useState(false);
  const [sheetVersion, setSheetVersion] = useState(0);
  const [boxes, setBoxes] = useState<CaptionBox[]>([]);
  // Zoom into the printed text of the selected leaf, including custom caption positions.
  const textCenters = useRef(new Map<number, number>());
  useEffect(() => {
    const port = canvas.current?.parentElement?.parentElement;
    if (!port) return;
    const center = textCenters.current.get(n) ?? .5;
    port.scrollLeft = zoomed ? center * port.scrollWidth - port.clientWidth / 2 : 0;
  }, [zoomed, n, boxes]);
  const drag = useRef<Drag>();
  const dragFrame = useRef(0);
  const pendingDraft = useRef<{ box: CaptionBox; point: CaptionPoint }>();
  const [draft, setDraft] = useState<{box: CaptionBox; point: CaptionPoint}>();
  const [first,second] = animate ? openingFor(book.edition,n) : [n];
  const a = book.pages[first-1], b = book.pages[second-1];
  const src = getAlbumImage(book,first);
  const src2 = second ? getAlbumImage(book,second) : undefined;
  const ahead = useRef<ReturnType<typeof prepareOpening>>();
  const warmed = () => !!playback && !draft &&
    !!ahead.current?.matches(book,second ? [first,second] : [first],en);
  const left = useIllustration(src,retry,warmed);
  const right = useIllustration(src2,retry,warmed);
  const totalPages = book.pages.length;
  const backCover = totalPages + 1;
  const isCoverBoard = !second && (first === 0 || first === backCover);
  const isLoneSingle = !second && !isCoverBoard && book.edition.spans[first - 1] === 1;
  const renderedWidth = isCoverBoard ? leafWidth : leafWidth * 2;
  const width = animate ? 1900 : renderedWidth, height = animate ? 1140 : 1000;
  const x0 = (width-renderedWidth)/2, y0 = (height-1000)/2;
  const current = useRef(book);
  current.current = book;

  useEffect(() => {
    if (!playback) return;
    playback.prepare = page => {
      const album = current.current;
      if (page > album.pages.length) return;
      const group = openingFor(album.edition,page);
      if (group[0] === first || group.some(n => !getAlbumImage(album,n)) ||
          ahead.current?.matches(album,group,en)) return;
      const prepared = prepareOpening(album,group,en);
      ahead.current = prepared;
      void prepared.result.catch(() => {
        if (ahead.current === prepared) ahead.current = undefined;
      });
    };
  }, [playback,first,en]);
  useEffect(() => () => { playback?.detach(); }, [playback]);

  useEffect(() => () => { cancelAnimationFrame(dragFrame.current); }, []);
  useEffect(() => {
    let ignore = false, frame = 0;
    setProblem(null);
    const group = second ? [first,second] : [first];
    playback?.showing([]);
    // The voice controls already show preparation during a continuous turn.
    // Keep the old spread visible without a second spinner for short waits.
    const automatic = group.some(page => playback?.waitingFor(page));
    setLoading(false);
    const timer = window.setTimeout(() => setLoading(true), automatic ? 1500 : 220);
    const target = canvas.current!;
    const ctx = target.getContext("2d")!;
    void Promise.all([left.current,right.current]).then(async images => {
      if (ignore) return;
      const cached = ahead.current;
      const prepared = playback && !draft && cached?.matches(current.current,group,en) ? cached : undefined;
      ahead.current = undefined;
      const buffer = prepared?.canvas ?? document.createElement("canvas");
      const original = current.current;
      const album = draft ? { ...original, edition: moveCaption(original.edition,draft.box.page,draft.box.language,draft.point) } : original;
      const result = await (prepared?.result ?? drawOpening(buffer,album,group,en,images));
      if (ignore) return;
      const next = { canvas: buffer, n: first, boardColor: paperThemes[album.edition.theme].ink, totalPages };
      const previous = last.current;
      const centers = new Map<number, number>();
      for (const leaf of second ? [first,second] : [first]) {
        const lines = result.textLines.filter(line => line.page === leaf);
        if (!lines.length) continue;
        const left = Math.min(...lines.map(line => line.left));
        const right = Math.max(...lines.map(line => line.left + line.width));
        centers.set(leaf, (x0 + (left + right) / 2) / width);
      }
      textCenters.current = centers;
      textLinesRef.current = result.textLines;
      setBoxes(result.boxes);
      if (!animate || !previous || previous.n === first || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        if (animate) drawTurn(ctx,next,next,1);
        else ctx.drawImage(buffer,0,0);
        target.dataset.turn = "rest";
        setTurning(false);
        setSheetVersion(v => v + 1);
        playback?.showing(group);
      } else {
        const start = performance.now();
        const boardTurn = first === 0 || first === backCover || previous.n === 0 || previous.n === backCover;
        const duration = boardTurn ? 780 : automatic ? 360 : 670;
        target.dataset.turn = previous.n < first ? "forward" : "reverse";
        setTurning(true);
        const tick = (time: number) => {
          if (ignore) return;
          const progress = Math.min(1, Math.max(0, (time-start)/duration));
          drawTurn(ctx,previous,next,progress);
          if (progress < 1) frame = requestAnimationFrame(tick);
          else { target.dataset.turn = "rest"; setTurning(false); setSheetVersion(v => v + 1); playback?.showing(group); }
        };
        frame = requestAnimationFrame(tick);
      }
      last.current = next;
      if (result.overflow !== undefined) setProblem({
        message: en ? "Text too long. Shorten the text or choose a smaller size." : "文字放不下，请精简内容或调小字号。",
        retryable: false,
      });
    }).catch(error => {
      if (ignore) return;
      setTurning(false);
      playback?.showing(group,false);
      setBoxes([]);
      ctx.clearRect(0,0,width,height);
      setProblem({
        message: error instanceof EditionFontError ? error.message :
          en ? "Unable to load art. Retry" : "暂未加载插图，点击重试",
        retryable: true,
      });
    }).finally(() => {
      window.clearTimeout(timer);
      if (!ignore) setLoading(false);
    });
    return () => { ignore = true; window.clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [first,second,en,animate,book.coverTitle,book.edition,a?.zhText,a?.enText,b?.zhText,b?.enText,
    src,src2,left,right,retry,draft,width,height,x0,playback,totalPages,backCover]);

  useEffect(() => {
    if (turning || sheetVersion === 0) return;
    const sheet = last.current;
    const target = canvas.current;
    if (!sheet || !target) return;
    const ctx = target.getContext("2d");
    if (!ctx) return;

    const paintResting = (progress: number | null) => {
      if (animate) drawTurn(ctx, sheet, sheet, 1);
      else ctx.drawImage(sheet.canvas, 0, 0);
      if (progress !== null && progress > 0 && readingSweep && textLinesRef.current.length > 0) {
        const offsetX = animate ? (width - sheet.canvas.width) / 2 : 0;
        const offsetY = animate ? (height - 1000) / 2 : 0;
        ctx.save();
        ctx.translate(offsetX, offsetY);
        drawReadingSweep(ctx, textLinesRef.current, readingSweep.page, progress, readingSweep.mode);
        ctx.restore();
        sweepPaintedRef.current = true;
      } else {
        sweepPaintedRef.current = false;
      }
    };

    if (!readingSweep) {
      if (sweepPaintedRef.current) paintResting(null);
      return;
    }

    if (readingSweep.durationMs <= 0) {
      paintResting(1);
      return;
    }

    const baseProgress = Math.min(1, Math.max(0, readingSweep.positionMs / readingSweep.durationMs));
    if (!readingSweep.playing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      paintResting(baseProgress);
      return;
    }

    let rafId = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const estimatedMs = Math.min(
        readingSweep.durationMs,
        Math.max(0, readingSweep.positionMs + (now - startedAt)),
      );
      const progress = Math.min(1, Math.max(0, estimatedMs / readingSweep.durationMs));
      paintResting(progress);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animate, height, readingSweep, sheetVersion, turning, width]);

  function startDrag(event: PointerEvent<HTMLButtonElement>, box: CaptionBox) {
    if (!event.isPrimary || event.button !== 0 || turning || !canvas.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer:event.pointerId,box,startX:event.clientX,startY:event.clientY,
      scale:width/canvas.current.getBoundingClientRect().width,point:centerOf(box) };
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>, finish: boolean) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const { box, startX, startY, point, scale } = gesture;
    const dx = event.clientX-startX, dy = event.clientY-startY;
    const moved = Math.abs(dx)+Math.abs(dy) > 2;
    const next = constrainCaption({
      x:point.x+dx*scale/box.pageWidth, y:point.y+dy*scale/1000,
    },box,box.pageWidth);
    if (finish) {
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = 0;
      pendingDraft.current = undefined;
      drag.current = undefined;
      setDraft(undefined);
      if (moved) onMove?.(box.page,box.language,next);
      else onPick?.(box.page,box.language === "pair" ? "zh" : box.language);
    } else if (moved) {
      pendingDraft.current = { box, point: next };
      if (!dragFrame.current) {
        dragFrame.current = requestAnimationFrame(() => {
          dragFrame.current = 0;
          if (pendingDraft.current) setDraft(pendingDraft.current);
        });
      }
    }
  }

  // Canvas snapshots freeze animated WebP. Keep the snapshot for turns and print,
  // then let the browser play only the visible spread at rest.
  const layout = book.edition.layouts[first - 1];
  const animatedCover = first === 0 && !book.coverImageUrl && book.edition.coverLayout === "arch"
    && book.pages[book.edition.cover - 1]?.animatedIllustration;
  const animatedPage = book.pages[first - 1]?.animatedIllustration &&
    book.edition.spans[first - 1] === 2 && !isPanorama(layout);
  const liveArt = !turning && !loading && !problem?.retryable && !second && src && (animatedCover || animatedPage)
    ? spreadArtFrame(animatedCover ? "cover" : layout) : null;
  const text = (page: number) => page === 0 ? book.coverTitle : page === backCover ? book.edition.dedication :
    bilingualPairs(book.pages[page-1]?.zhText ?? "",book.pages[page-1]?.enText ?? "")
      .flatMap(row => [row.zh,row.en]).filter(Boolean).join(" ");
  return <div className={styles.paper} data-turning={animate} data-cover={first === 0 || first === backCover}
    data-leaf={first} data-facing={second} data-single={isCoverBoard} data-editable={!!onMove}>
    <canvas ref={canvas} width={width} height={height} aria-hidden="true"/>
    {liveArt && <img key={src} src={src} alt="" draggable={false} data-album-animation=""
      style={{ position:"absolute", pointerEvents:"none", objectFit:"contain",
        left:(x0 + liveArt.x) / width * 100 + "%", top:(y0 + liveArt.y) / height * 100 + "%",
        width:liveArt.w / width * 100 + "%", height:liveArt.h / height * 100 + "%" }} />}
    <span className="sr-only">{text(first)} {second ? text(second) : ""}</span>
    {second && onFocusPage && !turning && [first,second].map((page,index) => <button key={page}
      className={styles.focusLeaf} aria-pressed={page === n} aria-label={en ? "Edit page "+page : "编辑第 "+page+" 页"}
      style={{left:(x0+index*leafWidth)/width*100+"%"}} onClick={() => onFocusPage(page)}/>)}
    {onMove && !turning && boxes.map(box => {
      const lang = box.language;
      const label = lang === "pair" ? (en ? "bilingual text" : "双语文字") :
        en ? (lang === "zh" ? "Chinese" : "English") : (lang === "zh" ? "中文" : "英文");
      const active = draft ? draft.box.page === box.page && draft.box.language === lang :
        box.page === n && !!selectedLanguage && (lang === selectedLanguage || lang === "pair");
      return <button key={box.page+"-"+lang} className={styles.captionHandle} data-lang={lang} data-page={box.page}
        data-active={active} data-moving={active && !!draft}
        aria-label={en ? "Move "+label+" on page "+box.page : "拖动第 "+box.page+" 页"+label}
        title={en ? "Drag to move, arrow keys to nudge" : "拖动调整位置，方向键微调"}
        style={{
          left: (x0+((box.page === second || isLoneSingle) ? leafWidth : 0)+box.x)/width*100+"%",
          top: (y0+box.y)/height*100+"%", width:box.w/width*100+"%", height:box.h/height*100+"%",
        }}
        onPointerDown={event => startDrag(event,box)} onPointerMove={event => moveDrag(event,false)}
        onPointerUp={event => moveDrag(event,true)}
        onLostPointerCapture={() => {
          cancelAnimationFrame(dragFrame.current);
          dragFrame.current = 0;
          pendingDraft.current = undefined;
          drag.current = undefined;
          setDraft(undefined);
        }}
        onTouchStart={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault(); onPick?.(box.page,lang === "pair" ? "zh" : lang); return;
          }
          if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const point = centerOf(box);
          const step = event.shiftKey ? 20 : 3;
          if (event.key === "ArrowLeft") point.x -= step/box.pageWidth;
          if (event.key === "ArrowRight") point.x += step/box.pageWidth;
          if (event.key === "ArrowUp") point.y -= step/1000;
          if (event.key === "ArrowDown") point.y += step/1000;
          onMove(box.page,lang,constrainCaption(point,box,box.pageWidth));
        }}
      />;
    })}
    {loading && <span role="status" className={styles.loading}><SpinnerGap className={styles.spin}/>{en ? "Typesetting…" : "正在排版…"}</span>}
    {onMove && !draft && overlaps(boxes) && <span role="status" className={styles.overlap}>
      {en ? "Overlapping text. Drag apart." : "中英文有重叠，请拖开文字。"}
    </span>}
    {problem && (problem.retryable
      ? <button className={styles.renderError} role="alert" onClick={() => setRetry(x => x + 1)}>{problem.message}</button>
      : <span className={styles.renderError} role="status">{problem.message}</span>)}
  </div>;
}
