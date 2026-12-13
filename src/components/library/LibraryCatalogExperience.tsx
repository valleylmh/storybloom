"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLibraryCatalog } from "@/hooks/useLibraryCatalog";
import LibraryLink, { useCatalogEntryScroll } from "./LibraryLink";
import Image from "next/image";
import {
  ArrowRight, BookOpenText, CaretDown, CaretUp, CarProfile, ClockCounterClockwise, Feather, Heart, HouseLine,
  MagnifyingGlass, Mountains, Planet, Plant, Scroll, SquaresFour, X,
} from "@phosphor-icons/react";
import { useFavorites } from "@/hooks/useFavorites";
import { createFavoriteKey, FAVORITES_CHANGED_EVENT } from "@/lib/favorites";
import type { LibraryBookSummary } from "@/lib/library/catalog";
import {
  listReadingProgress,
  READING_PROGRESS_CHANGED_EVENT,
  type ReadingProgressRecord,
} from "@/lib/reading-progress";
import { matchesSearchText } from "@/lib/library/discovery";
import LibrarySpotlight, { type LibraryPick } from "./LibrarySpotlight";
import styles from "./LibraryHome.module.css";
import LibraryCatalogCard from "@/components/library/LibraryCatalogCard";
import LibraryBookGroups from "@/components/library/LibraryBookGroups";
import LibraryScrollRestorer from "@/components/library/LibraryScrollRestorer";
import { rememberLibraryReturnPosition } from "@/lib/library/navigation";

const seriesIcons: Record<string, typeof BookOpenText> = {
  chengyu: Scroll, yanyu: BookOpenText, xiyouji: Mountains, haoqi: Planet,
  tangshi: Feather, sanzijing: Plant, qiche: CarProfile, richang: HouseLine,
};
const previewCount = 4;
const mobileShortcuts = new Set(["chengyu", "xiyouji", "haoqi", "sanzijing"]);
type Panel = "search" | "topics" | "favorites";
const panelNames = { search: "搜索绘本", topics: "全部分类", favorites: "我的收藏" };

type SeriesSummary = {
  id: string;
  title: string;
  subtitle: string;
  bookCount: number;
};

function readingMap(records: ReadingProgressRecord[]) {
  return new Map(
    records.map((record) => [record.contentId, record] as const),
  );
}

export default function LibraryCatalogExperience({
  books,
  series,
  highlights,
  topics,
}: {
  highlights: LibraryPick[];
  topics: { name: string; group: string; href: string }[];
  books: LibraryBookSummary[];
  series: SeriesSummary[];
}) {
  useCatalogEntryScroll();
  const [panel, setPanel] = useState<Panel>("topics");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  function openPanel(next: Panel) {
    flushSync(() => {
      setQuery("");
      setLimit(12);
      setPanel(next);
    });
    const element = dialog.current!;
    element.showModal();
    if (results.current) results.current.scrollTop = 0;
    // Keep the gesture that opened search so Safari can present the keyboard.
    if (next === "search") search.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const element = dialog.current!;
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport) return;
      element.style.setProperty("--viewport", viewport.height + "px");
      element.style.setProperty("--offset", viewport.offsetTop + "px");
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
    };
  }, []);
  const [progressRecords, setProgressRecords] = useState<
    ReadingProgressRecord[]
  >([]);
  const [activeSeriesId, setActiveSeriesId] = useState(series[0]?.id ?? "");
  const [expandedSeries, setExpandedSeries] = useState<string[]>([]);
  const [restoringShelf, setRestoringShelf] = useState(true);

  // Restore the shelf height when coming back from a book opened below the fold.
  useEffect(() => {
    const restore = () => {
      const ids = window.history.state?.libraryExpandedSeries;
      setExpandedSeries(Array.isArray(ids) ? ids : []);
      setRestoringShelf(Array.isArray(ids) && ids.length > 0);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const { records: favoriteRecords, keys: favoriteKeys, toggle } =
    useFavorites();

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listReadingProgress().then((records) => {
        if (active) setProgressRecords(records);
      });
    };
    refresh();
    window.addEventListener(READING_PROGRESS_CHANGED_EVENT, refresh);
    window.addEventListener(FAVORITES_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener(READING_PROGRESS_CHANGED_EVENT, refresh);
      window.removeEventListener(FAVORITES_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    let frame = 0;
    const updateActiveSeries = () => {
      frame = 0;
      const activationLine = 160;
      let activeId = series[0]?.id ?? "";
      series.forEach((item) => {
        const section = document.getElementById(`library-series-${item.id}`);
        if (section && section.getBoundingClientRect().top <= activationLine) {
          activeId = item.id;
        }
      });
      setActiveSeriesId(activeId);
    };
    const handleScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(updateActiveSeries);
    };
    updateActiveSeries();
    const settleTimer = window.setTimeout(updateActiveSeries, 300);
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [series]);

  useEffect(() => {
    const activeTab = document.querySelector<HTMLAnchorElement>(
      `[data-library-series-tab="${activeSeriesId}"]`,
    );
    const tabList = activeTab?.closest<HTMLElement>(".library-series-tabs");
    if (!activeTab || !tabList) return;
    const centeredLeft =
      activeTab.offsetLeft - (tabList.clientWidth - activeTab.offsetWidth) / 2;
    tabList.scrollTo({ left: Math.max(0, centeredLeft), behavior: "auto" });
  }, [activeSeriesId]);

  const previewIds = useMemo(() => new Set(books.map(book => book.contentId)), [books]);
  const needsRecords = favoriteRecords.some(record =>
    record.contentType === "library" && !previewIds.has(record.contentId),
  ) || progressRecords.some(record =>
    record.contentType === "library" && !record.completedAt && record.progressPercent > 0 && !previewIds.has(record.contentId),
  );
  const { books: catalog, failed, retry } = useLibraryCatalog(
    panel === "search" || expandedSeries.length > 0 || needsRecords,
  );
  const publishedBooks = catalog ?? books;
  const catalogStatus = failed
    ? <button className={styles.catalogStatus} type="button" onClick={retry}>书目加载失败，点击重试</button>
    : <span className={styles.catalogStatus} role="status">正在加载书目…</span>;
  const progressByContent = useMemo(
    () => readingMap(progressRecords),
    [progressRecords],
  );
  const bookByContent = useMemo(
    () => new Map(publishedBooks.map((book) => [book.contentId, book] as const)),
    [publishedBooks],
  );
  const recentBooks = progressRecords
    .filter(record => !record.completedAt && record.progressPercent > 0)
    .map((record) => bookByContent.get(record.contentId))
    .filter((book): book is LibraryBookSummary => Boolean(book))
    .slice(0, 1);
  const favoriteBooks = favoriteRecords
    .map((record) => bookByContent.get(record.contentId))
    .filter((book): book is LibraryBookSummary => Boolean(book));
  const quickPanelCount = Number(recentBooks.length > 0) + Number(favoriteBooks.length > 0);

  const term = query.trim();
  const matches = useMemo(() => {
    if (!term || !catalog) return [];
    const found = catalog.filter(book => matchesSearchText(
      [book.title, book.subtitle, book.seriesTitle, book.searchText, ...book.metadata.tags].join(" "), term,
    ));
    return found.sort((a, b) => Number(b.title.includes(term)) - Number(a.title.includes(term)));
  }, [catalog, term]);
  const shown = panel === "favorites" ? favoriteBooks : matches;

  function toggleSeries(id: string, keyboard: boolean) {
    const closing = expandedSeries.includes(id);
    const next = closing ? expandedSeries.filter(item => item !== id) : [...expandedSeries, id];
    const section = document.getElementById(`library-series-${id}`);
    if (!section) return;
    const top = section.getBoundingClientRect().top;
    flushSync(() => {
      setRestoringShelf(false);
      setExpandedSeries(next);
    });
    try {
      window.history.replaceState({ ...window.history.state, libraryExpandedSeries: next }, "");
    } catch {
      // History may be unavailable in embedded browsers. Keep the local toggle usable.
    }

    if (closing && top < 0) {
      // A long shelf can occupy many screens. Keep its heading below the sticky tabs.
      scrollToSeries(section);
    }
    const firstNewBook = section.querySelectorAll<HTMLElement>("article a")[previewCount];
    if (!closing && firstNewBook) {
      const rect = firstNewBook.getBoundingClientRect();
      const nav = document.querySelector<HTMLElement>(".family-platform-nav");
      const lowerEdge = nav && getComputedStyle(nav).position === "fixed"
        ? nav.getBoundingClientRect().top : window.innerHeight;
      const shift = Math.min(rect.bottom - lowerEdge + 16, rect.top - 130);
      if (shift > 0) window.scrollBy({ top: shift, behavior: "instant" });
    }
    if (keyboard) {
      const focus = closing ? section.querySelector<HTMLElement>(".library-series-view-all") : firstNewBook;
      focus?.focus({ preventScroll: true });
    }
  }

  function scrollToSeries(section: HTMLElement) {
    const bar = document.querySelector<HTMLElement>(".library-series-tabs");
    const inset = bar ? parseFloat(getComputedStyle(bar).top) || 0 : 0;
    const offset = inset + (bar?.getBoundingClientRect().height ?? 76) + 14;
    window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top - offset, behavior: "instant" });
  }

  function jumpToSeries(id: string) {
    const section = document.getElementById(`library-series-${id}`);
    if (!section) return;
    dialog.current?.close();
    const hash = `#library-series-${id}`;
    if (window.location.hash !== hash) window.history.pushState(window.history.state, "", hash);
    scrollToSeries(section);
    setActiveSeriesId(id);
  }

  const renderCard = (
    book: LibraryBookSummary,
    compact = false,
    minimal = false,
  ) => (
    <LibraryCatalogCard
      key={book.contentId}
      book={book}
      progress={progressByContent.get(book.contentId)}
      favorite={favoriteKeys.has(createFavoriteKey("library", book.contentId))}
      onToggleFavorite={() => toggle("library", book.contentId)}
      compact={compact}
      minimal={minimal}
    />
  );

  const renderQuickItem = (
    book: LibraryBookSummary,
    showFavoriteAction = false,
  ) => {
    const progress = progressByContent.get(book.contentId);
    const status = progress?.completedAt
      ? "已读"
      : progress && progress.progressPercent > 0
        ? `当前 · 第 ${progress.pageIndex + 1} 页`
        : null;
    const title = book.episodeNumber
      ? `第 ${book.episodeNumber} 回 · ${book.title}`
      : book.title;
    const favorite = favoriteKeys.has(
      createFavoriteKey("library", book.contentId),
    );

    return (
      <article key={book.contentId} className="library-quick-list-item">
        <LibraryLink
          href={book.href}
          pendingLabel={`正在打开《${book.title}》…`}
          beforeOpen={() => rememberLibraryReturnPosition(book.href)}
        >
          <div
            className="library-quick-list-cover"
            style={{ backgroundColor: `${book.seriesAccent}22` }}
          >
            {book.coverImage ? (
              <Image src={book.coverImage} alt="" fill sizes="72px" />
            ) : (
              <span style={{ color: book.seriesAccent }}>
                {book.title.slice(0, 2)}
              </span>
            )}
          </div>
          <div className="library-quick-list-copy">
            <h3>{title}</h3>
            <div className="library-quick-list-meta">
              {status ? <span>{status}</span> : null}
              <p>{book.subtitle}</p>
            </div>
          </div>
        </LibraryLink>
        {showFavoriteAction ? (
          <button
            type="button"
            className={`library-quick-list-favorite ${
              favorite ? "library-quick-list-favorite-active" : ""
            }`}
            aria-label={
              favorite ? `取消收藏《${book.title}》` : `收藏《${book.title}》`
            }
            aria-pressed={favorite}
            onClick={() => toggle("library", book.contentId)}
          >
            <Heart aria-hidden="true" weight={favorite ? "fill" : "regular"} />
          </button>
        ) : null}
      </article>
    );
  };

  return (
    <>
      {(!restoringShelf || catalog || failed) && <LibraryScrollRestorer />}
      <header className={styles.top}>
        <div className={styles.brand}>
          <LibraryLink href="/" aria-label="StoryBloom 首页">StoryBloom</LibraryLink>
          <h1>绘本馆</h1>
        </div>
        <nav aria-label="页面导航">
          <button type="button" className={styles.searchButton} aria-label="搜索绘本" onClick={() => openPanel("search")}>
            <MagnifyingGlass /><span>搜索绘本、系列或主题</span>
          </button>
          <button type="button" aria-label="我的收藏" onClick={() => openPanel("favorites")}>
            <Heart /><span>我的收藏</span>
          </button>
          <LibraryLink href="/library/reading" aria-label="阅读记录与收藏"><ClockCounterClockwise /><span>阅读记录</span></LibraryLink>
          <LibraryLink preload={false} href="/en/library" hrefLang="en" lang="en" aria-label="English" className={styles.language}>EN</LibraryLink>
        </nav>
      </header>
      <LibrarySpotlight picks={highlights} />

      <dialog className={styles.dialog} data-panel={panel} ref={dialog} aria-labelledby="library-panel-title"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className={styles.panel}>
          <header>
            <h2 id="library-panel-title">{panelNames[panel]}</h2>
            <button type="button" aria-label="关闭" onClick={() => dialog.current?.close()}><X /></button>
          </header>
          {panel === "search" && <label className={styles.searchField}>
            <MagnifyingGlass aria-hidden="true" />
            <input ref={search} type="search" placeholder="搜索绘本、系列或主题" aria-label="搜索绘本、系列或主题"
              value={query} onChange={event => {
                setQuery(event.target.value);
                setLimit(12);
                if (results.current) results.current.scrollTop = 0;
              }} />
          </label>}
          <div ref={results} className={styles.panelBody}>
            {panel === "topics" || (panel === "search" && !term) ? <>
              <h3>绘本系列</h3>
              <div className={styles.directory}>
                {series.map(item => {
                  const Icon = seriesIcons[item.id] ?? BookOpenText;
                  return <button key={item.id} type="button" onClick={() => jumpToSeries(item.id)}>
                    <Icon weight="duotone" aria-hidden="true" />{item.title}
                  </button>;
                })}
              </div>
              {["parenting","theme"].map(group => <section key={group}>
                <h3>{group === "parenting" ? "成长场景" : "阅读主题"}</h3>
                <div className={styles.directory}>
                  {topics.filter(topic => topic.group === group).map(topic =>
                    <LibraryLink key={topic.href} href={topic.href} preload={topic === topics[0]} pendingLabel={`正在打开「${topic.name}」…`}>{topic.name}</LibraryLink>)}
                </div>
              </section>)}
              <LibraryLink href="/library/topics" preload className={styles.allTopics} pendingLabel="正在打开全部专题…">全部专题 <ArrowRight /></LibraryLink>
            </> : !catalog && (panel === "search" || needsRecords) ? catalogStatus : <>
              <p className={styles.report} role="status">
                {shown.length ? `共 ${shown.length} 本绘本` : panel === "favorites"
                  ? "还没有收藏。点一下封面上的爱心，就能把喜欢的绘本放到这里。"
                  : "没有找到相关绘本，试试其他书名或主题。"}
              </p>
              <div className={styles.results}>
                {shown.slice(0, limit).map(book => renderCard(book, true, true))}
              </div>
              {shown.length > limit && <button type="button" className={styles.more} onClick={() => setLimit(n => n + 12)}>查看更多</button>}
            </>}
          </div>
        </div>
      </dialog>

      {failed && needsRecords && !catalog && !expandedSeries.length && catalogStatus}
      {quickPanelCount > 0 ? (
        <div
          className={`library-quick-panels ${
            quickPanelCount === 1 ? "library-quick-panels-single" : ""
          }`}
        >
          {recentBooks.length > 0 ? (
            <section
              className="library-quick-panel"
              aria-labelledby="recent-reading-title"
            >
              <header>
                <h2 id="recent-reading-title">继续阅读</h2>
                <LibraryLink href="/library/reading">全部记录 <ArrowRight /></LibraryLink>
              </header>
              <div className="library-quick-list">
                {recentBooks.map((book) => renderQuickItem(book))}
              </div>
            </section>
          ) : null}

          {favoriteBooks.length > 0 ? (
            <section
              className="library-quick-panel"
              aria-labelledby="favorite-books-title"
            >
              <header>
                <h2 id="favorite-books-title">我的收藏</h2>
                <button type="button" onClick={() => openPanel("favorites")}>查看全部 <ArrowRight /></button>
              </header>
              <div className="library-quick-list">
                {favoriteBooks.slice(0, 1).map((book) => renderQuickItem(book, true))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <section
        className="library-home-section"
        aria-labelledby="series-stories-title"
      >
        <header className="library-home-section-header library-series-home-header sr-only">
          <h2 id="series-stories-title">系列故事</h2>
        </header>
        <nav className="library-series-tabs" aria-label="系列故事导航">
          <div className="library-series-tabs-track">
            {series.map(item => {
              const Icon = seriesIcons[item.id] ?? BookOpenText;
              return <a
                key={item.id}
                href={`#library-series-${item.id}`}
                data-library-series-tab={item.id}
                data-shortcut={mobileShortcuts.has(item.id)}
                aria-current={activeSeriesId === item.id ? "true" : undefined}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  jumpToSeries(item.id);
                }}
              >
                <span className={styles.icon}><Icon weight="duotone" aria-hidden="true" /></span>
                {item.title}
              </a>;
            })}
            <button type="button" className={styles.categories} data-current={!mobileShortcuts.has(activeSeriesId)} onClick={() => openPanel("topics")}>
              <span className={styles.icon}><SquaresFour weight="duotone" aria-hidden="true" /></span>全部分类
            </button>
          </div>
        </nav>
        <div className="library-series-overview">
          {series.map((item) => {
            const allSeriesBooks = publishedBooks.filter(
              (book) => book.seriesId === item.id,
            );
            const expanded = expandedSeries.includes(item.id);
            const shelfId = `library-shelf-${item.id}`;
            return (
              <section
                key={item.id}
                id={`library-series-${item.id}`}
                className="library-series-overview-item"
                aria-labelledby={`library-series-title-${item.id}`}
              >
                <header>
                  <div>
                    <h3 id={`library-series-title-${item.id}`}>
                      {item.title}
                    </h3>
                    <p>{item.subtitle}</p>
                  </div>
                  <span className={styles.seriesActions}>
                    {expanded && <button type="button" aria-expanded="true" aria-controls={shelfId}
                      onClick={event => toggleSeries(item.id, event.detail === 0)}>
                      收起 <CaretUp aria-hidden="true" />
                    </button>}
                    <LibraryLink href={`/library/${item.id}`} preload={item === series[0]} className="library-series-view-all">
                      系列详情 <ArrowRight aria-hidden="true" />
                    </LibraryLink>
                  </span>
                </header>
                <div id={shelfId}>
                  <LibraryBookGroups
                    books={expanded ? allSeriesBooks : allSeriesBooks.slice(0, previewCount)}
                    renderBook={(book) => renderCard(book, true, true)}
                    headingLevel="h4"
                  />
                </div>
                {expanded && !catalog && item.bookCount > allSeriesBooks.length && catalogStatus}
                {item.bookCount > previewCount && (
                  <button type="button" className={styles.fold}
                    aria-expanded={expanded} aria-controls={shelfId}
                    onClick={event => toggleSeries(item.id, event.detail === 0)}>
                    {!expanded && (
                      <span className={`library-home-row ${styles.peek}`} aria-hidden="true">
                        {allSeriesBooks.slice(previewCount, previewCount + 4).map(book => (
                          <span key={book.contentId}>
                            {book.coverImage && <Image src={book.coverImage} alt="" fill sizes="(max-width: 580px) 44vw, 280px" />}
                          </span>
                        ))}
                      </span>
                    )}
                    <span className={styles.foldLabel}>
                      {expanded ? <>收起系列 <CaretUp aria-hidden="true" /></>
                        : <>展开全部 {item.bookCount} 本 <CaretDown aria-hidden="true" /></>}
                    </span>
                  </button>
                )}
              </section>
            );
          })}
        </div>
      </section>
    </>
  );
}
