"use client";

import { Fragment, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import {
  ArrowLeft, ArrowCounterClockwise, BookOpenText, Check, CaretLeft, CaretRight,
  BookBookmark, DotsThree, ImageSquare, MagicWand, Pause, PencilSimple, Play, SpinnerGap, Sparkle,
  TextT, ShareNetwork, Layout, CheckCircle, ClockCounterClockwise, X, ArrowsOutSimple, ArrowsInSimple,
} from "@phosphor-icons/react";
import type { GenerateResponse, StoryPage } from "@/types";
import type { StoryDraft } from "@/lib/story-stream";
import type { StoryTiming } from "@/lib/story-timing";
import { getInitialIllustrationAction } from "@/lib/illustration-request-policy";
import { canSaveRecord } from "@/lib/sync/account-ownership";
import {
  applyPageChange, candidateKey, editRequest, getCandidateImage, localSetting, openWorkbench, uploadReference,
  WorkbenchError, type Candidate, type PageChange, type PageCopy,
} from "@/lib/workbench-client";
import styles from "./StoryWorkbench.module.css";
import StudioDialog from "./StudioDialog";
import StudioVoice from "./StudioVoice";
import AlbumStudio, { pageName } from "./AlbumStudio";
import { AlbumPage } from "./AlbumPage";
import { bilingualPairs, captionStyle, fontOptions, isOverprint, normalizeEdition, openingFor, pageRange, paperThemes, moveCaption, turnTo, type CopyLanguage, type Edition } from "@/lib/story-edition";

export type WorkspaceControls = {
  locale: "zh" | "en";
  selected: number;
  onSelect: (number: number) => void;
  paused: boolean;
  onPause: (paused: boolean) => void;
  timing?: StoryTiming;
  growth?: { href: string; name: string; version?: number; restored?: boolean };
  saveState?: "saving" | "saved" | "error";
};

type Props = WorkspaceControls & {
  onTool?: (panel: "more" | "share") => void;
  onDesign?: (title: string, design: Edition) => void;
  onRetry?: (n: number) => void;
  quality?: { checked: number; warning: number; total: number } | null;
  draft?: StoryDraft;
  expectedPages?: number;
  title?: string;
  book?: GenerateResponse;
  onBack?: () => void;
  onChange?: (page: StoryPage) => void;
  onHolds?: (pages: Set<number>) => void;
  redrawRef?: Ref<(page: number) => void>;
  enqueueArtwork?: (page: number, job: () => Promise<string>) => Promise<string>;
};
type Edit = {
  mode?: "write" | "rewrite";
  busy?: "rewrite" | "redraw" | "apply" | "upload";
  direction?: string;
  art?: string;
  copy?: PageCopy;
  candidate?: Candidate & { url: string };
  error?: string;
  needsPhoto?: boolean;
};

const pageNumber = (n: number) => String(n).padStart(2, "0");
function currentRevision(page: StoryPage) { return page.editRevision ?? 0; }

export default function StoryWorkbench({
  book, draft, expectedPages, title, locale, selected, onSelect, paused, onPause, timing, saveState, onBack, onChange,
  onHolds, enqueueArtwork, redrawRef, growth, quality, onDesign, onTool, onRetry,
}: Props) {
  const t = (zh: string, en: string) => locale === "zh" ? zh : en;
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const active = useRef(false);
  const locks = useRef(new Set<number>());
  const referenceToken = useRef<string>();
  const latest = useRef(book);
  latest.current = book;
  const [tool, setTool] = useState<"text" | "ai" | "cover" | "back" | "design" | null>(null);
  const [kind, setKind] = useState<"rewrite" | "redraw">("redraw");
  const [reading, setReading] = useState(false);
  const [initialLanguage, setInitialLanguage] = useState<CopyLanguage>();
  const totalPages =
    book?.pages.length ??
    draft?.totalPages ??
    expectedPages ??
    Math.max(8, draft?.pages.length ?? 0);
  const backCover = totalPages + 1;
  const numbers = useMemo(() => Array.from({ length: totalPages }, (_, i) => i + 1), [totalPages]);
  const [board, setBoard] = useState<number | null>(null);
  const shown = book && board !== null ? board : selected;
  const isBoard = !!book && board !== null;
  const [zoom, setZoom] = useState(false);
  const [readOne, setReadOne] = useState(false);
  const perPage = reading && readOne;
  const phoneReading = perPage && !isBoard;
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 641px)");
    const reset = () => { if (wide.matches) { setReadOne(false); setZoom(false); } };
    wide.addEventListener("change", reset);
    return () => wide.removeEventListener("change", reset);
  }, []);
  const [stopKey, setStopKey] = useState(0);
  useEffect(() => { if (tool) setStopKey(v => v+1); }, [tool]);
  const [notice, setNotice] = useState<"growth" | "quality" | "saved" | null>(null);
  const en = locale === "en";
  const design = useMemo(() => normalizeEdition(book?.edition, book?.input.dedication, totalPages), [book?.edition, book?.input.dedication, totalPages]);
  useEffect(() => { if (growth?.href && !growth.restored) setNotice("growth"); }, [growth?.href, growth?.restored]);
  useEffect(() => {
    if (quality?.checked && quality.checked === quality.total && !growth?.href && (timing || quality.warning)) setNotice("quality");
  }, [quality?.checked, quality?.total, quality?.warning, growth?.href, timing]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4400);
    return () => clearTimeout(timer);
  }, [notice]);
  const rail = useRef<HTMLElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = rail.current;
    const item = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && item && strip.scrollWidth > strip.clientWidth) {
      strip.scrollLeft += item.getBoundingClientRect().left - strip.getBoundingClientRect().left -
        (strip.clientWidth - item.offsetWidth) / 2;
    }
  }, [shown, reading]);
  const page = book?.pages[selected - 1];
  const copy = page ?? draft?.pages[selected - 1];
  const edit = edits[selected] || {};
  const writing = !book;
  const completed = book?.pages.filter(p => p.imageStatus === "complete" && p.imageUrl).length ?? 0;
  const textCount = book?.pages.length ?? draft?.pages.length ?? 0;
  const ready = totalPages > 0 && completed === totalPages;
  const theme = paperThemes[design.theme];
  const layout = design.layouts[selected-1];
  const shownGroup = book && !phoneReading ? openingFor(design, shown) : [selected];
  const single = !isBoard && design.spans[selected-1] === 1;
  const phoneCopy = (language: CopyLanguage) => {
    const style = captionStyle(design, selected, language, !!page?.zhText);
    return {
      fontFamily:fontOptions[style.font].family,
      fontSize: phoneReading ? (language === "zh" ? 19 : 17) : Math.max(12,style.size * (language === "zh" ? .33 : .39)),
      color: phoneReading ? "inherit" : style.color,
      fontWeight:language === "zh" ? fontOptions[style.font].weight : 400,
    };
  };
  const overprint = isOverprint(layout);
  const pending = page?.imageStatus === "pending" && getInitialIllustrationAction(page) === "resume";
  const hasImage = page?.imageStatus === "complete" && page.imageUrl;
  const awaitingReference = (page?.referencePendingUntil ?? 0) > Date.now();
  const name = book?.coverTitle || draft?.coverTitle || title || t("我的新绘本", "My new story");
  const select = useCallback((n: number) => {
    setZoom(false);
    if (book && (n === 0 || n === backCover)) {
      setStopKey(k => k+1);
      setBoard(n);
    } else if (n >= 1 && n <= totalPages) {
      setBoard(null);
      onSelect(n);
    }
  }, [book, backCover, totalPages, onSelect]);
  const stepPage = useCallback((delta: -1 | 1) => {
    select(book && !perPage ? turnTo(design,shown,delta) : shown+delta);
  }, [book,design,shown,select,perPage]);
  function toggleReading() {
    setStopKey(k => k+1);
    setZoom(false);
    setReadOne(false);
    if (!reading && board === null) setBoard(0);
    setReading(!reading);
  }
  useEffect(() => {
    function navigate(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('[role="dialog"]') ||
          (event.target instanceof HTMLElement && event.target.closest("textarea,input,select,[contenteditable]"))) return;
      if (event.key === "ArrowLeft") stepPage(-1);
      if (event.key === "ArrowRight") stepPage(1);
      if (event.key === "Escape") { setReading(false); setZoom(false); }
    }
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [stepPage]);
  function openAi(target: "rewrite" | "redraw" = "redraw") {
    if (edit.mode === "write" && edit.copy && !edit.candidate) {
      setTool("text");
      return;
    }
    setKind(edit.copy || edit.busy === "rewrite" ? "rewrite" : edit.candidate || edit.busy === "redraw" ? "redraw" : target);
    setTool("ai");
  }
  function openText() {
    if (!page) return;
    if (edit.mode === "rewrite" && edit.copy) {
      openAi("rewrite");
      return;
    }
    if (!edit.copy) setEdit(selected, { mode: "write", copy: { zhText: page.zhText, enText: page.enText }, error: undefined });
    setTool("text");
  }
  function external(name: "more" | "share") { setStopKey(k => k + 1); onTool?.(name); }

  function setEdit(n: number, patch: Edit) {
    setEdits(all => ({ ...all, [n]: { ...all[n], ...patch } }));
  }
  useEffect(() => {
    onHolds?.(new Set(numbers.filter(n => edits[n]?.mode || edits[n]?.busy || edits[n]?.candidate)));
  }, [edits, onHolds]);
  useEffect(() => {
    if (textCount > 0) timing?.mark("first_page");
    if (book) timing?.mark("manuscript");
  }, [textCount, book, timing]);

  async function perform(n: number, busy: NonNullable<Edit["busy"]>, action: () => Promise<Edit>) {
    if (locks.current.has(n)) return;
    locks.current.add(n);
    setEdit(n, { busy, error: undefined });
    try {
      const patch = await action();
      if (active.current) setEdit(n, { ...patch, busy: undefined });
    } catch (error) {
      if (active.current) setEdit(n, {
        busy: undefined, error: error instanceof Error ? error.message : t("请稍后再试", "Try again later"),
        needsPhoto: error instanceof WorkbenchError && error.status === 410,
      });
    } finally { locks.current.delete(n); }
  }

  async function collect(candidate: Candidate, storyId: string, resume: boolean) {
    const key = candidateKey(storyId, candidate.page);
    const isCurrent = () => active.current && latest.current?.storyId === storyId &&
      currentRevision(latest.current.pages[candidate.page - 1]) === candidate.revision;
    try {
      const render = () => {
        if (!isCurrent()) throw new Error(t("本页已更新", "This page changed"));
        localSetting(key, JSON.stringify(candidate));
        return getCandidateImage(candidate, resume, isCurrent);
      };
      const url = enqueueArtwork && !resume ? await enqueueArtwork(candidate.page, render) : await render();
      if (!isCurrent()) throw new Error(t("此页已更新，请重画。", "This page changed. Please redraw."));
      return { candidate: { ...candidate, url } };
    } catch (error) {
      if (active.current) localSetting(key, null);
      throw error;
    }
  }

  // Resume only the saved job, never the submission. The component is keyed
  // by book, and collecting a job reads revisions through the live ref.
  useEffect(() => {
    active.current = true;
    if (book) {
      for (const p of book.pages) {
        const key = candidateKey(book.storyId, p.page);
        const saved = localSetting(key);
        if (!saved) continue;
        try {
          const job: Candidate = JSON.parse(saved);
          if (job.page !== p.page || job.revision !== currentRevision(p) || !job.candidateId) {
            localSetting(key, null);
            continue;
          }
          void perform(p.page, "redraw", () => collect(job, book.storyId, true));
        } catch { localSetting(key, null); }
      }
    }
    return () => { active.current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.storyId]);

  function rewrite() {
    if (!book || !page) return;
    void perform(selected, "rewrite", async () => {
      const sessionId = await openWorkbench(book);
      const revision = currentRevision(page);
      const data = await editRequest<{ text: PageCopy }>("pages/" + selected + "/rewrite",
        { sessionId, revision, direction: edit.direction });
      if (currentRevision(latest.current!.pages[selected - 1]) !== revision) throw new Error(t("此页已更新。", "The page changed."));
      return { copy: data.text, mode: "rewrite" };
    });
  }
  useImperativeHandle(redrawRef, () => (n: number) => {
    setBoard(null);
    onSelect(n);
    panel.current?.scrollIntoView({ behavior: "smooth" });
    setTool("ai");
    setKind("redraw");
    // The reader opens the same choice and comparison dialog as the desk.
  });
  function redraw(n: number) {
    const target = book?.pages[n - 1];
    if (!book || !target) return;
    setKind("redraw");
    setTool("ai");
    void perform(n, "redraw", async () => {
      const sessionId = await openWorkbench(book);
      const revision = currentRevision(target);
      const { candidateId } = await editRequest<{ candidateId: string }>("pages/" + n + "/redraw",
        { sessionId, revision, direction: edits[n]?.art, referenceToken: referenceToken.current });
      const job = { sessionId, revision, candidateId, page: n };
      return collect(job, book.storyId, false);
    });
  }
  function apply(change: PageChange) {
    if (!book || !page) return;
    void perform(selected, "apply", async () => {
      const session = edit.candidate?.sessionId ?? await openWorkbench(book);
      const next = await applyPageChange(session, page, change);
      if (!active.current || !canSaveRecord("story", book.storyId)) throw new Error(t("账号已切换。", "Account changed."));
      localSetting(candidateKey(book.storyId, selected), null);
      onChange?.(next);
      setTool(null);
      return { mode: undefined, copy: undefined, candidate: undefined, direction: "", art: "" };
    });
  }
  function discard() {
    setTool(null);
    if (book) localSetting(candidateKey(book.storyId, selected), null);
    setEdit(selected, { mode: undefined, copy: undefined, candidate: undefined, error: undefined });
  }

  const status = writing
    ? draft?.revising ? t("正在校对故事", "Revising the story") : t("正在写故事", "Writing your story")
    : awaitingReference ? t("正在准备角色参考图", "Preparing character reference")
    : pending ? t("正在绘制这一页", "Illustrating this page")
    : page?.imageStatus === "failed" ? t("本页插图未完成", "Illustration incomplete")
    : paused ? t("配图已暂停", "Illustrations paused") : t("等待配图", "Waiting for art");
  const blankState = page?.imageStatus === "failed"
    ? "failed"
    : paused
      ? "paused"
      : writing || awaitingReference || pending
        ? "active"
        : "queued";

  const art = kind === "redraw";
  const activeDirection = (art ? edit.art : edit.direction) ?? "";
  const setDirection = (value: string) => setEdit(selected, art ? { art: value } : { direction: value });
  const examples = art
    ? [t("画面更温暖","Warmer lighting"), t("拉远镜头","Zoom out"), t("丰富背景","More detail in the background")]
    : [t("更有童趣","More playful"), t("加一句对话","Add dialogue"), t("读起来更押韵","Make it rhyme")];
  const busy = !!edit.busy;
  const approved = !!book && ready && !book.pages.some(p => p.illustrationOutdated);
  const manualDraft = edit.mode === "write" && !!edit.copy && !edit.candidate;
  const aiPending = !!edit.candidate || (edit.mode === "rewrite" && !!edit.copy) || !!edit.error;
  const workingOnPage = manualDraft || aiPending || busy;
  const swipe = useRef<{x: number; y: number}>();
  const editionBook = book && { ...book, edition: design };
  return (
    <section ref={panel} className={styles.studio} aria-label={t("绘本工作台","Story workspace")} data-reading={reading}>
      <header className={styles.header}>
        {onBack && <button className={styles.back} onClick={onBack} aria-label={t("返回","Back")}><ArrowLeft /></button>}
        <div className={styles.title}>
          <small><BookOpenText weight="duotone" />{t("绘本工作台","Story workspace")}
            {book && <span role="status" data-error={saveState === "error"}>
              {saveState === "error" ? t("未保存","Save failed") : saveState === "saving" ? t("保存中","Saving") :
                <><Check weight="bold"/>{t("已存本机","Saved locally")}</>}
            </span>}
          </small>
          <h2>{book ? <button onClick={() => setTool("cover")} title={t("修改书名和署名","Change title and byline")}>
            {name}<PencilSimple/></button> : name}</h2>
        </div>
        {book && <div className={styles.toolbar}>
          <button aria-pressed={reading} onClick={toggleReading}>
            {reading ? <ArrowsInSimple/> : <ArrowsOutSimple/>}{reading ? t("返回编辑","Edit") : t("预览","Preview")}</button>
          <button aria-label={t("分享与导出","Share and export")} title={t("分享与导出","Share and export")} onClick={() => external("share")}><ShareNetwork/></button>
          <button className={styles.primary} onClick={() => setTool("cover")}><BookBookmark weight="duotone"/>{t("绘本成册","Make a book")}</button>
          <button className={styles.icon} aria-label={t("更多工具","More tools")} title={t("更多工具","More tools")} onClick={() => external("more")}><DotsThree weight="bold" /></button>
        </div>}
      </header>
      {!ready && <div className={styles.progress} aria-live="polite">
        <span>{t("正文","Text")} {textCount}/{totalPages}</span><span>{t("插图","Art")} {completed}/{totalPages}</span>
        <div className={styles.track}>{numbers.map(n => <i key={n} data-state={
          book?.pages[n - 1]?.imageStatus === "complete" ? "done" : n <= textCount ? "written" : ""} />)}</div>
        <button aria-pressed={paused} onClick={() => onPause(!paused)}>
          {paused ? <Play weight="fill"/> : <Pause weight="fill"/>}{paused ? t("继续配图","Resume art") : t("暂停配图","Pause art")}
        </button>
      </div>}
      <div className={styles.stage}>
        <button className={styles.turn} disabled={shown === (book ? 0 : 1)} aria-label={t("上一页","Previous page")} onClick={() => stepPage(-1)}><CaretLeft /></button>
        <div className={styles.canvas} data-zoom={zoom} data-precise={reading || isBoard || overprint || single}
          data-one={phoneReading && !!hasImage}
          data-board={isBoard} onTouchStart={e => {
          const finger = e.touches[0];
          swipe.current = !zoom && e.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : undefined;
        }} onTouchEnd={e => {
          const start = swipe.current; swipe.current = undefined;
          if (!start || !e.changedTouches.length) return;
          const dx = e.changedTouches[0].clientX-start.x, dy = e.changedTouches[0].clientY-start.y;
          if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy)*2) stepPage(dx < 0 ? 1 : -1);
        }}>
          {editionBook && (reading || isBoard || (page && hasImage)) ? <>
            <AlbumPage key="book-stage" book={editionBook} n={shown} en={en} animate zoomed={zoom}
              onFocusPage={!reading ? p => select(p) : undefined}
              onMove={!reading && !isBoard ? (number,lang,point) => onDesign?.(book!.coverTitle, moveCaption(design,number,lang,point)) : undefined}
              onPick={!reading && !isBoard ? (p,lang) => { select(p); setInitialLanguage(lang); setTool("design"); } : undefined}/>
            {reading && !zoom && <div className={styles.flipZones}>
              {shown > 0 && <button aria-label={t("向前翻","Turn back")} onClick={() => stepPage(-1)} />}
              {shown < backCover && <button aria-label={t("向后翻","Turn forward")} onClick={() => stepPage(1)} />}
            </div>}
            {!isBoard && page && hasImage && (phoneReading || (!reading && !overprint && !single)) && <article className={styles.portrait} data-layout={layout} style={{
              background: layout === "night" ? "#192a44" : theme.paper,
              color: layout === "night" ? "#fff8e6" : theme.ink,
            }}>
              <img src={hasImage} style={{objectPosition: "50% " + design.focusY[selected-1] + "%"}}
                alt={t("第 " + selected + " 页插图", "Illustration " + selected)} />
              <div className={styles.portraitText}>
                {bilingualPairs(page.zhText,page.enText).map((row,index) => <Fragment key={index}>
                  {row.zh && <p lang="zh" style={phoneCopy("zh")}>{row.zh}</p>}
                  {row.en && <p lang="en" style={phoneCopy("en")}>{row.en}</p>}
                </Fragment>)}
              </div>
            </article>}
          </> :
            <div className={styles.waiting}>
              <div className={styles.blank} data-state={blankState}>
                <BookOpenText weight="duotone"/><span>{status}</span>
                {page?.imageStatus === "failed" && <button onClick={() => onRetry?.(selected)}>{t("重试本页","Retry")}</button>}
              </div>
              <div className={styles.manuscript}>
                {copy ? bilingualPairs(copy.zhText,copy.enText).map((row,index) => <Fragment key={index}>
                  {row.zh && <p lang="zh">{row.zh}</p>}
                  {row.en && <p lang="en">{row.en}</p>}
                </Fragment>) : <div className={styles.lines}><i/><i/><i/></div>}
                <small>{pageNumber(selected)}</small>
              </div>
            </div>}
          {!reading && !isBoard && page && hasImage && !overprint && shownGroup.length === 1 && <div className={styles.hotspots}
            data-turning="true" data-single={single} data-side={single && layout !== "top" ? "bottom" : layout}>
            <button aria-label={t("调整本页插图","Edit illustration")} disabled={busy || manualDraft} onClick={() => openAi("redraw")}><ImageSquare/>{t("重画插图","Redraw")}</button>
            <button aria-label={t("直接修改本页正文","Edit page copy")} disabled={busy || !!edit.candidate} onClick={openText}><PencilSimple/>{t("修改正文","Edit")}</button>
          </div>}
        </div>
        <span className={styles.folio}>{pageRange(shownGroup,en,totalPages)}{shown > 0 && shown <= totalPages && ` / ${totalPages}`}</span>
        <button className={styles.turn} disabled={shown === (book ? backCover : totalPages)} aria-label={t("下一页","Next page")} onClick={() => stepPage(1)}><CaretRight /></button>
      </div>
      {book && <div className={styles.tools}>
        {!reading && isBoard ? <>
          <button onClick={() => setTool(board === 0 ? "cover" : "back")}>
            {board === 0 ? <><BookBookmark weight="duotone"/>{t("设计封面","Design cover")}</> : <><PencilSimple/>{t("编辑赠言","Edit dedication")}</>}
          </button>
          <button onClick={() => select(1)}>
            <BookOpenText/>{board === 0 ? t("翻开绘本","Open book") : t("再读一遍","Read again")}
          </button>
        </> : <>
          {!reading && page && <>
            <button onClick={openText} disabled={busy || !!edit.candidate}><PencilSimple/>{manualDraft ? t("继续改文字","Resume edit") : t("编辑文字","Edit text")}</button>
            <button className={styles.ai} disabled={manualDraft} onClick={() => openAi()}>
              {busy ? <SpinnerGap className={styles.spin}/> : <MagicWand weight="duotone"/>}
              {aiPending && !busy ? t("查看修改","Review") : t("AI 再生成","Regenerate")}</button>
            <button onClick={() => { setInitialLanguage(undefined); setTool("design"); }}><Layout/>{t("页面设计","Layout")}</button>
          </>}
          {reading && !isBoard && <button className={styles.zoom} aria-pressed={phoneReading}
            onClick={() => { setZoom(false); setReadOne(value => !value); }}>
            {phoneReading ? t("整书预览","Book view") : t("单页阅读","Read page")}
          </button>}
          {reading && !phoneReading && <button className={styles.zoom} onClick={() => setZoom(v => !v)}>{zoom ? t("缩小","Fit") : t("放大","Zoom")}</button>}
          {reading && isBoard ? <button onClick={() => select(1)}>
            <BookOpenText/>{board === 0 ? t("翻开绘本","Open book") : t("再读一遍","Read again")}
          </button> : <StudioVoice book={book} selected={selected} onSelect={select} en={en} stopKey={stopKey}/>}
        </>}
      </div>}
      {!reading && <nav className={styles.rail} ref={rail} aria-label={t("选择页面","Choose a page")}>
        {book && <button className={styles.railBoard} style={{background:theme.ink}}
          aria-label={pageName(0,en,totalPages)} aria-current={shown === 0 ? "page" : undefined} onClick={() => select(0)}>
          {book.pages[design.cover - 1]?.imageStatus === "complete" && book.pages[design.cover - 1]?.imageUrl
            ? <img src={book.pages[design.cover - 1].imageUrl} alt="" />
            : <span className={styles.mini}><BookBookmark weight="duotone"/></span>}
          <span className={styles.num}>{t("封面","Cover")}</span>
        </button>}
        {numbers.map(n => {
          const p = book?.pages[n-1];
          const painted = p?.imageStatus === "complete" && p.imageUrl;
          const pendingArt = edits[n]?.busy || (p && getInitialIllustrationAction(p) === "resume");
          const warning = p?.imageStatus === "failed" || p?.illustrationOutdated || edits[n]?.error;
          const compare = edits[n]?.candidate || edits[n]?.copy;
          const waitingArt = !painted && !paused && p?.imageStatus !== "failed";
          return <button key={n} aria-label={pageName(n,en,totalPages)} aria-current={!isBoard && selected === n ? "page" : undefined} onClick={() => select(n)}>
            {painted ? <img src={painted} alt="" onLoad={e => timing?.image(p,e.currentTarget)}/> :
              <span className={styles.mini} data-loading={waitingArt ? "true" : undefined}>{n <= textCount ? <TextT/> : "·"}</span>}
            <span className={styles.num}>{pageNumber(n)}</span>
            {(pendingArt || warning || compare) && <b>{pendingArt ? <SpinnerGap className={styles.spin}/> : compare ? <Sparkle weight="fill"/> : "!"}</b>}
          </button>;
        })}
        {book && <button className={styles.railBoard} style={{background:theme.ink}}
          aria-label={pageName(backCover,en,totalPages)} aria-current={shown === backCover ? "page" : undefined} onClick={() => select(backCover)}>
          <span className={styles.mini}><Sparkle weight="duotone"/></span>
          <span className={styles.num}>{t("封底","Back")}</span>
        </button>}
      </nav>}
      <div className={styles.guide}>
        {reading ? <span aria-live="polite">{pageRange(shownGroup,en,totalPages)} · {t("滑动书页或按左右键翻阅","Swipe or use arrow keys")}</span>
          : writing ? t("故事正在逐页写成，校对后就能编辑。","Read along as the draft arrives. Edit after the final check.")
          : board === 0 ? <button onClick={() => setTool("cover")}>{t("封面 · 点此切换封面版式、书名与署名，或向右翻开绘本","Cover · Customize layout, title & byline, or turn right to open")}</button>
          : board === backCover ? <button onClick={() => setTool("back")}>{t("封底 · 点此写一句留给未来的赠言","Back cover · Add a dedication note")}</button>
          : edit.busy ? t("正在准备新版，你可以继续翻页。","Preparing a new version. Keep browsing.")
          : workingOnPage ? <button onClick={() => manualDraft ? openText() : openAi()}>{edit.error || (manualDraft ? t("本页有一份文字草稿待确认，点击继续编辑","Resume your text draft on this page") : t("本页有一份修改待确认，点击查看","Review this page’s pending changes"))}</button>
          : page?.illustrationOutdated ? <>{t("文字已改，原图还合适吗？","Does the illustration still fit?")}
            <button onClick={() => apply({kind:"keep"})}>{t("保留原图","Keep art")}</button>
            <button onClick={() => openAi("redraw")}>{t("按新文字重画","Redraw")}</button></>
          : overprint && hasImage ? t("拖动文字调整位置，点按文字设置字体、字号和颜色。","Drag text to move it. Tap to adjust type, size and color.")
          : approved && !book?.edition ? <button onClick={() => setTool("cover")}>{t("给这本书签个名，写一句只有你们懂的话。","Sign your book and leave a note to remember.")}</button>
          : !ready ? t("先读读故事，等画的时候也能改文字。","You can edit the text as the art arrives.")
          : design.byline || t("左右滑动或使用方向键翻页","Swipe or use arrow keys to turn the page")}
      </div>
      {notice && !tool && <div role="status" className={styles.toast}>
        <CheckCircle weight="fill"/>
        {notice === "growth" && growth ? <>{t("已加入"+growth.name+"的成长记录","Added to "+growth.name+"’s moments")}
          <a href={growth.href}><ClockCounterClockwise/>{t("时间轴","Timeline")}</a></> :
          notice === "quality" && quality ? <>{quality.warning ? t(quality.warning+" 页建议复查","Check "+quality.warning+" pages") : t(totalPages+" 页插图检查通过","Illustrations checked")}
            <button onClick={() => external("more")}>{t("详情","Details")}</button></> : t("已应用设计","Design applied")}
        <button aria-label={t("关闭提示","Dismiss")} onClick={() => setNotice(null)}><X/></button>
      </div>}

      {book && (tool === "design" || tool === "cover" || tool === "back") && <AlbumStudio
        story={book} initial={tool === "design" ? selected : tool === "back" ? backCover : 0} initialLanguage={tool === "design" ? initialLanguage : undefined} en={en} onClose={() => setTool(null)}
        onSave={(title, edition, n) => { onDesign?.(title, edition); select(n); setNotice("saved"); }} />}
      {book && page && (tool === "ai" || tool === "text") && <StudioDialog
        title={pageName(selected,en,totalPages)+" · "+(tool === "text" ? t("编辑文字","Edit text") : t("AI 再生成","Regenerate"))}
        en={en} onClose={() => { if (tool === "text" && !busy && edit.mode === "write" &&
          edit.copy?.zhText === page.zhText && edit.copy.enText === page.enText) discard(); else setTool(null); }}
        locked={edit.busy === "apply"} wide={!!edit.candidate}>
        <div className={styles.form}>
          {tool === "ai" && !edit.candidate && !edit.copy && <div className={styles.segment}>
            <button aria-pressed={art} disabled={busy} onClick={() => setKind("redraw")}><ImageSquare/>{t("重画插图","Illustration")}</button>
            <button aria-pressed={!art} disabled={busy} onClick={() => setKind("rewrite")}><TextT/>{t("改写文字","Text")}</button>
          </div>}
          {edit.candidate ? <div className={styles.compare}>
            {hasImage && <figure><img alt={t("原图","Original")} src={hasImage}/><figcaption>{t("原图","Original")}</figcaption></figure>}
            <figure><img alt={t("新版插图","New illustration")} src={edit.candidate.url}/><figcaption>{t("新版插图","New illustration")}</figcaption></figure>
          </div> : edit.copy ? <>
            {edit.mode === "rewrite" && <blockquote>{page.zhText}<br/>{page.enText}</blockquote>}
            {(["zhText","enText"] as const).map(field =>
              (book.input.language === "zh" && field === "enText") || (book.input.language === "en" && field === "zhText") ? null :
                <label key={field}>{field === "zhText" ? "中文正文" : "English text"}
                  <textarea rows={3} disabled={busy} maxLength={2000} value={edit.copy![field]}
                    onChange={event => setEdit(selected, {copy:{...edit.copy!,[field]:event.target.value}})}/>
                </label>)}
          </> : <>
            <div className={styles.promptContext}>
              {hasImage && <img alt="" src={hasImage}/>}
              <p>{en ? page.enText || page.zhText : page.zhText || page.enText}</p>
            </div>
            <label>{art ? t("想让画面有什么变化？","How should the art change?") : t("想怎么讲这一页？","How should the story sound?")}
              <textarea rows={3} maxLength={500} value={activeDirection} onChange={e => setDirection(e.target.value)}
                placeholder={art ? t("比如，让窗外的星星再亮一点","Make the stars brighter") : t("比如，像妈妈在讲睡前故事","Tell it like a bedtime story")} />
            </label>
            <div className={styles.chips}>{examples.map(item => <button key={item} onClick={() => setDirection(item)}>{item}</button>)}</div>
            <p className={styles.hint}>{art && (pending || awaitingReference) ? status : t("只改这一页。先看新旧对比，再决定用哪一版。","Only this page changes. Compare before applying.")}</p>
            {edit.needsPhoto && art && <label>{t("重新绑定主角照片","Reconnect the character photo")}
              <input type="file" accept="image/png,image/webp,image/jpeg" onChange={e => {
                const file = e.target.files?.[0];
                if (file) void perform(selected, "upload", async () => {
                  referenceToken.current = await uploadReference(file);
                  return { needsPhoto: false };
                });
              }}/></label>}
          </>}
          {edit.error && <p role="alert" className={styles.warning}>{edit.error}</p>}
        </div>
        <footer className={styles.dialogActions}>
          {edit.candidate || edit.copy ? <>
            {tool === "text" && page.previousText && <button disabled={busy} onClick={() => apply({
              kind: "text",
              text: { zhText: page.previousText!.zhText, enText: page.previousText!.enText },
              restoreOutdated: Boolean(page.previousText!.illustrationOutdated),
            })}><ArrowCounterClockwise/>{t("撤销改文","Undo text")}</button>}
            <button disabled={busy} onClick={discard}>{t("放弃修改","Discard")}</button>
            <button className={styles.primary} disabled={busy} onClick={() => edit.candidate
              ? apply({kind:"image",candidateId:edit.candidate.candidateId})
              : apply({kind:"text",text:edit.copy!})}><Check/>{edit.candidate ? t("采用新版插图","Use new art") : t("采用文字","Use text")}</button>
          </> : <>
            {art && page.previousImage && <button disabled={busy} onClick={() => apply({kind:"undoImage"})}><ArrowCounterClockwise/>{t("撤销换图","Undo art")}</button>}
            {!art && page.previousText && <button disabled={busy} onClick={() => apply({
              kind: "text",
              text: { zhText: page.previousText!.zhText, enText: page.previousText!.enText },
              restoreOutdated: Boolean(page.previousText!.illustrationOutdated),
            })}><ArrowCounterClockwise/>{t("撤销改文","Undo text")}</button>}
            <button className={styles.primary} disabled={busy || (art && (!!pending || awaitingReference))}
              onClick={() => art ? redraw(selected) : rewrite()}>
              {busy ? <><SpinnerGap className={styles.spin}/>{t("正在生成","Working")}</> : <><Sparkle/>{art ? t("生成新版插图","Generate illustration") : t("生成新版文字","Generate text")}</>}
            </button>
          </>}
        </footer>
      </StudioDialog>}
    </section>
  );
}
