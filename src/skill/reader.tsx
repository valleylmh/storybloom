import "./reader.css";
import Narrator from "./Narrator";
import type { Tracks } from "./offline";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BookOpenText, CaretLeft, CaretRight, ArrowsInSimple, ArrowsOutSimple } from "@phosphor-icons/react";
import { drawOpening } from "@/lib/story-edition-canvas";
import { AlbumPage } from "@/components/book/AlbumPage";
import { AlbumPortrait } from "@/components/book/AlbumPortrait";
import styles from "@/components/book/StoryWorkbench.module.css";
import { openingFor, pageRange, turnTo, type Album } from "@/lib/story-edition";

type ReaderBook = Album & { englishTitle: string; tracks: Tracks[] };

function Reader({ source }: { source: ReaderBook }) {
  const stop = useRef<() => void>();
  const [n, select] = useState(0);
  const [lang, setLang] = useState("both");
  const [zoom, setZoom] = useState(false);
  const [single, setSingle] = useState(false);
  const [full, setFull] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const start = useRef<React.Touch>();
  const en = lang === "en";
  const book = useMemo(() => lang === "both" ? source : {
    ...source, coverTitle: en ? source.englishTitle : source.coverTitle,
    pages: source.pages.map(p => ({ ...p, zhText: en ? "" : p.zhText, enText: en ? p.enText : "" })),
  }, [source, lang, en]);
  const total = book.pages.length;
  const board = n === 0 || n === total + 1;
  const portrait = single && !board;
  const group = single ? [n] : openingFor(book.edition, n);
  const label = pageRange(group, en, total);
  const t = (zh: string, english: string) => en ? english : zh;
  function jump(page: number) {
    stop.current?.();
    setZoom(false);
    select(Math.min(total + 1, Math.max(0, page)));
  }
  function step(delta: -1 | 1) {
    jump(single ? n + delta : turnTo(book.edition, n, delta));
  }
  useEffect(() => {
    const wide = matchMedia("(min-width: 641px)");
    const reset = () => { if (wide.matches) { setSingle(false); setZoom(false); } };
    const sync = () => setFull(!!document.fullscreenElement);
    wide.addEventListener("change", reset);
    document.addEventListener("fullscreenchange", sync);
    return () => {
      wide.removeEventListener("change", reset);
      document.removeEventListener("fullscreenchange", sync);
    };
  }, []);
  useEffect(() => {
    document.title = book.coverTitle;
    document.documentElement.lang = en ? "en" : "zh-CN";
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setQuiet(false);
      if (e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  async function fullscreen() {
    if (quiet) return setQuiet(false);
    if (document.fullscreenElement) return document.exitFullscreen();
    try { await document.documentElement.requestFullscreen(); }
    catch { setQuiet(true); }
  }
  return <main className={styles.studio} data-reading="true" data-quiet={quiet}>
    <header className={styles.header}>
      <div className={styles.title}>
        <small><BookOpenText weight="duotone"/>StoryBloom</small>
        <h2>{book.coverTitle}</h2>
      </div>
      <div className={styles.toolbar}>
        <select id="lang" aria-label="语言 Language" value={lang} onChange={e => setLang(e.target.value)}>
          <option value="both">双语 · Both</option><option value="zh">中文</option><option value="en">English</option>
        </select>
        <button id="full" onClick={fullscreen}>
          {full || quiet ? <ArrowsInSimple/> : <ArrowsOutSimple/>}
          {full || quiet ? t("退出","Exit") : t("全屏","Full screen")}
        </button>
      </div>
    </header>
    <div className={styles.stage}>
      <button id="back" className={styles.turn} disabled={!n} aria-label={t("上一页","Previous page")} onClick={() => step(-1)}><CaretLeft/></button>
      <div className={styles.canvas} data-zoom={zoom} data-precise="true" data-one={portrait} data-board={board}
        onTouchStart={e => { start.current = !zoom && e.touches.length === 1 ? e.touches[0] : undefined; }}
        onTouchEnd={e => {
          const from = start.current;
          start.current = undefined;
          if (!from || !e.changedTouches.length) return;
          const dx = e.changedTouches[0].clientX - from.clientX;
          const dy = e.changedTouches[0].clientY - from.clientY;
          if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy)*2) step(dx < 0 ? 1 : -1);
        }}>
        <AlbumPage book={book} n={n} en={en} animate zoomed={zoom}/>
        {!zoom && <div className={styles.flipZones}>
          {n > 0 && <button aria-label={t("向前翻","Turn back")} onClick={() => step(-1)}/>}
          {n <= total && <button aria-label={t("向后翻","Turn forward")} onClick={() => step(1)}/>}
        </div>}
        {portrait && <AlbumPortrait book={book} selected={n} en={en} phoneReading/>}
      </div>
      <span className={styles.folio}>{label}{!board && ' / '+total}</span>
      <button id="next" className={styles.turn} disabled={n > total} aria-label={t("下一页","Next page")} onClick={() => step(1)}><CaretRight/></button>
    </div>
    <div className={styles.tools} data-interior={!board}>
      <Narrator book={source} n={n} select={select} en={en} control={stop}/>
      {!board && <button className={styles.zoom} onClick={() => { setZoom(false); setSingle(!single); }}>
        {portrait ? t("整书预览","Book view") : t("单页阅读","Read page")}
      </button>}
      {!portrait && <button className={styles.zoom} onClick={() => setZoom(!zoom)}>{zoom ? t("缩小","Fit") : t("放大","Zoom")}</button>}
      {board && <button onClick={() => jump(1)}><BookOpenText/>{n ? t("再读一遍","Read again") : t("翻开绘本","Open book")}</button>}
    </div>
    <div className={styles.guide} aria-live="polite">{label} · {t("滑动书页或按左右键翻阅","Swipe or use arrow keys")}</div>
  </main>;
}

const data = document.getElementById("book")!;
const source: ReaderBook = JSON.parse(data.textContent!);
data.remove();
// The workbench lays out the first spread before opening the cover. Prime
// the same full-size artwork so the cropped cover uses the same decoded image.
async function openBook() {
  try {
    await drawOpening(document.createElement("canvas"), source, openingFor(source.edition, 1), false);
  } finally {
    createRoot(document.getElementById("root")!).render(<Reader source={source}/>);
  }
}
void openBook();
