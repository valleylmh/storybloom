"use client";

import { saveLibraryDownload } from "@/lib/library/download-client";
import { useAuth } from "@/hooks/useAuth";
import { useLocale } from "@/components/i18n/LocaleProvider";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookBookmark,
  CaretLeft,
  CaretRight,
  Sparkle,
} from "@phosphor-icons/react";
import { createAlbumPlayback, type AlbumPlayback } from "@/lib/reader/album-playback";
import { AlbumPage } from "@/components/book/AlbumPage";
import type { BrowserNarrationMode } from "@/lib/browser-narration";
import {
  albumOpenings,
  normalizeEdition,
  paperThemes,
  type Album,
  type Edition,
  type PaperTheme,
} from "@/lib/story-edition";
import { downloadAlbum } from "@/lib/story-edition-canvas";
import type { StoryPage } from "@/types";
import styles from "./LibraryAlbumReader.module.css";

export type LibraryAlbumSettings = {
  playback: AlbumPlayback;
  theme: PaperTheme;
  onThemeChange: (theme: PaperTheme) => void;
  allImagesReady: boolean;
  pdfPage: number | null;
  totalOpenings: number;
  pdfError: string | null;
  onExportPdf: () => void;
};

export type LibraryAlbumController = {
  album: Album;
  theme: PaperTheme;
  activeTheme: (typeof paperThemes)[PaperTheme];
  settings: LibraryAlbumSettings;
};

function pickDefaultTheme(existing?: PaperTheme): PaperTheme {
  if (existing && Object.hasOwn(paperThemes, existing)) return existing;
  return "cocoa";
}

function formatLanguagePages(
  pages: StoryPage[],
  languageMode: BrowserNarrationMode,
): StoryPage[] {
  // Keep bilingual ZH + EN printed by default (matching turn mode) when reading in zh or zh-en;
  // switch to English-only pages when the user explicitly selects English narration.
  if (languageMode !== "en") return pages;
  return pages.map((item) => ({
    ...item,
    zhText: "",
  }));
}

export function useLibraryAlbumControls({
  publicBookId,
  title,
  seriesTitle,
  byline,
  dedication,
  initialEdition,
  pages,
  languageMode,
}: {
  publicBookId?: string;
  title: string;
  seriesTitle?: string;
  byline?: string;
  dedication?: string;
  initialEdition?: Partial<Edition>;
  accent?: string;
  pages: StoryPage[];
  languageMode: BrowserNarrationMode;
}): LibraryAlbumController {
  const { session } = useAuth();
  const totalPages = pages.length;
  const en = languageMode === "en";
  const [theme, setTheme] = useState<PaperTheme>(() =>
    pickDefaultTheme(initialEdition?.theme),
  );
  const [pdfPage, setPdfPage] = useState<number | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    setTheme(pickDefaultTheme(initialEdition?.theme));
    setPdfError(null);
  }, [title, initialEdition?.theme]);

  const edition = useMemo<Edition>(() => {
    const fallbackByline =
      byline?.trim() ||
      (seriesTitle ? `StoryBloom · ${seriesTitle}` : "StoryBloom");
    const fallbackDedication =
      dedication?.trim() || "StoryBloom · 亲子共读的美好时光";
    return normalizeEdition(
      {
        ...initialEdition,
        byline: initialEdition?.byline || fallbackByline,
        dedication: initialEdition?.dedication || fallbackDedication,
        theme,
      },
      fallbackDedication,
      totalPages,
    );
  }, [byline, dedication, initialEdition, seriesTitle, theme, totalPages]);

  const visiblePages = useMemo(
    () => formatLanguagePages(pages, languageMode),
    [pages, languageMode],
  );

  const album = useMemo<Album>(
    () => ({
      coverTitle: title,
      pages: visiblePages,
      edition,
    }),
    [title, visiblePages, edition],
  );

  const allImagesReady =
    totalPages > 0 &&
    pages.every((item) => item.imageStatus === "complete" && Boolean(item.imageUrl));
  const totalOpenings = useMemo(() => albumOpenings(edition).length, [edition]);

  const onExportPdf = useCallback(() => {
    if (pdfPage !== null || !allImagesReady) return;
    setPdfError(null);
    setPdfPage(1);
    void downloadAlbum(album, en, setPdfPage, publicBookId
      ? save => saveLibraryDownload(publicBookId, "pdf", session?.access_token, en, save)
      : undefined)
      .catch((error: unknown) => {
        setPdfError(
          error instanceof Error
            ? error.message
            : "精装 PDF 导出失败，请稍后重试。",
        );
      })
      .finally(() => {
        setPdfPage(null);
      });
  }, [album, allImagesReady, en, pdfPage, publicBookId, session?.access_token]);

  const [playback] = useState(createAlbumPlayback);
  const settings = useMemo<LibraryAlbumSettings>(
    () => ({
      theme,
      playback,
      onThemeChange: setTheme,
      allImagesReady,
      pdfPage,
      totalOpenings,
      pdfError,
      onExportPdf,
    }),
    [allImagesReady, onExportPdf, pdfError, pdfPage, theme, totalOpenings, playback],
  );

  return {
    album,
    theme,
    activeTheme: paperThemes[theme],
    settings,
  };
}

export default function LibraryAlbumReader({
  title,
  seriesTitle,
  byline,
  dedication,
  initialEdition,
  accent,
  pages,
  pageIndex,
  languageMode,
  playbackActive = false,
  narrationHighlight = null,
  playbackPositionMs = 0,
  playbackDurationMs = 0,
  albumController,
  onPageIndexChange,
}: {
  title: string;
  seriesTitle?: string;
  byline?: string;
  dedication?: string;
  initialEdition?: Partial<Edition>;
  accent?: string;
  pages: StoryPage[];
  pageIndex: number;
  languageMode: BrowserNarrationMode;
  playbackActive?: boolean;
  narrationHighlight?: BrowserNarrationMode | null;
  playbackPositionMs?: number;
  playbackDurationMs?: number;
  albumController?: LibraryAlbumController;
  onPageIndexChange: (pageIndex: number) => void;
}) {
  const { t } = useLocale();
  const totalPages = pages.length;
  const backCover = totalPages + 1;
  const en = languageMode === "en";
  const [board, setBoard] = useState<number | null>(null);
  const swipeRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const railRef = useRef<HTMLElement>(null);
  const prevPageIndexRef = useRef(pageIndex);

  const fallbackController = useLibraryAlbumControls({
    title,
    seriesTitle,
    byline,
    dedication,
    initialEdition,
    accent,
    pages,
    languageMode,
  });
  const activeController = albumController ?? fallbackController;
  const { album, activeTheme } = activeController;

  // Reset cover board state when switching books.
  useEffect(() => {
    setBoard(null);
  }, [title]);

  // Auto-open to page 1..N when playback starts or external pageIndex changes while viewing a cover board.
  useEffect(() => {
    if (playbackActive && board !== null) {
      setBoard(null);
    }
  }, [playbackActive, board]);

  useEffect(() => {
    if (prevPageIndexRef.current !== pageIndex) {
      prevPageIndexRef.current = pageIndex;
      if (board !== null) setBoard(null);
    }
  }, [pageIndex, board]);

  const shown = board !== null ? board : pageIndex + 1;
  const isBoard = board !== null;
  const playback = activeController.settings.playback;
  useEffect(() => {
    if (playbackActive && !isBoard) playback.prepare?.(shown + 1);
  }, [playbackActive, isBoard, shown, playback]);

  const selectLeaf = useCallback(
    (nextLeaf: number) => {
      if (nextLeaf <= 0) {
        setBoard(0);
        return;
      }
      if (nextLeaf >= backCover) {
        setBoard(backCover);
        return;
      }
      setBoard(null);
      const nextIndex = nextLeaf - 1;
      if (nextIndex !== pageIndex) {
        prevPageIndexRef.current = nextIndex;
        onPageIndexChange(nextIndex);
      }
    },
    [backCover, onPageIndexChange, pageIndex],
  );

  const stepLeaf = useCallback(
    (delta: -1 | 1) => {
      const target = Math.max(0, Math.min(backCover, shown + delta));
      if (target !== shown) selectLeaf(target);
    },
    [backCover, selectLeaf, shown],
  );

  // Keyboard navigation in album mode.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepLeaf(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepLeaf(1);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [stepLeaf]);

  // Keep active leaf centered inside the thumbnail rail without scrolling the page.
  useEffect(() => {
    const strip = railRef.current;
    const item = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !item || strip.scrollWidth <= strip.clientWidth) return;
    const targetLeft =
      strip.scrollLeft +
      item.getBoundingClientRect().left -
      strip.getBoundingClientRect().left -
      (strip.clientWidth - item.offsetWidth) / 2;
    strip.scrollLeft = Math.max(0, targetLeft);
  }, [shown]);

  const coverThumbUrl =
    pages[album.edition.cover - 1]?.imageStatus === "complete"
      ? pages[album.edition.cover - 1]?.imageUrl
      : pages[0]?.imageUrl;

  const readingSweep = useMemo(() => {
    if (isBoard) return null;
    if (!narrationHighlight && !(playbackActive && playbackDurationMs > 0)) {
      return null;
    }
    return {
      page: shown,
      mode: narrationHighlight ?? languageMode,
      playing: playbackActive,
      positionMs: playbackPositionMs,
      durationMs: playbackDurationMs,
    };
  }, [
    isBoard,
    languageMode,
    narrationHighlight,
    playbackActive,
    playbackDurationMs,
    playbackPositionMs,
    shown,
  ]);

  return (
    <div className={styles.albumShell} aria-label={t("精装阅读视图", "Album view")}>
      <div className={styles.stageWrap}>
        {playbackDurationMs > 0 && !isBoard ? (
          <progress
            className={`book-page-audio-progress ${styles.audioProgress}`}
            aria-label={t(`第 ${shown} 页音频播放进度`, `Playback progress for page ${shown}`)}
            max={playbackDurationMs}
            value={Math.min(playbackPositionMs, playbackDurationMs)}
          />
        ) : null}

        <div className={styles.stage}>
          <button
            type="button"
            className={styles.turnBtn}
            onClick={() => stepLeaf(-1)}
            disabled={shown <= 0}
            aria-label={t("上一页", "Previous page")}
          >
            <CaretLeft aria-hidden="true" />
          </button>

          <div
            className={styles.canvasHost}
            data-board={isBoard}
            onTouchStart={(event) => {
              const finger = event.touches[0];
              swipeRef.current =
                event.touches.length === 1 && finger
                  ? { x: finger.clientX, y: finger.clientY }
                  : undefined;
            }}
            onTouchEnd={(event) => {
              const start = swipeRef.current;
              swipeRef.current = undefined;
              const end = event.changedTouches[0];
              if (!start || !end) return;
              const dx = end.clientX - start.x;
              const dy = end.clientY - start.y;
              if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                stepLeaf(dx < 0 ? 1 : -1);
              }
            }}
          >
            <AlbumPage
              key={`album-${title}`}
              playback={activeController.settings.playback}
              readingSweep={readingSweep}
              book={album}
              n={shown}
              en={en}
              animate
            />
            <div className={styles.flipZones} aria-hidden="true">
              {shown > 0 ? (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => stepLeaf(-1)}
                />
              ) : (
                <span />
              )}
              {shown < backCover ? (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => stepLeaf(1)}
                />
              ) : (
                <span />
              )}
            </div>
          </div>

          <button
            type="button"
            className={styles.turnBtn}
            onClick={() => stepLeaf(1)}
            disabled={shown >= backCover}
            aria-label={t("下一页", "Next page")}
          >
            <CaretRight aria-hidden="true" />
          </button>
        </div>
      </div>

      <nav className={styles.rail} ref={railRef} aria-label={t("精装书页导航", "Album navigation")}>
        <button
          type="button"
          className={styles.railBoard}
          style={{ background: activeTheme.ink }}
          aria-label={t("封面", "Cover")}
          aria-current={shown === 0 ? "page" : undefined}
          onClick={() => selectLeaf(0)}
        >
          {coverThumbUrl ? (
            <img src={coverThumbUrl} alt="" loading="lazy" />
          ) : (
            <span className={styles.railIcon}>
              <BookBookmark weight="duotone" aria-hidden="true" />
            </span>
          )}
          <span className={styles.railNum}>{t("封面", "Cover")}</span>
        </button>

        {pages.map((item) => {
          const leafNumber = item.page;
          const active = !isBoard && shown === leafNumber;
          return (
            <button
              key={leafNumber}
              type="button"
              className={styles.railPage}
              aria-label={t(`第 ${leafNumber} 页`, `Page ${leafNumber}`)}
              aria-current={active ? "page" : undefined}
              onClick={() => selectLeaf(leafNumber)}
            >
              {item.imageUrl && item.imageStatus === "complete" ? (
                <img src={item.imageUrl} alt="" loading="lazy" />
              ) : (
                <span className={styles.railFallback}>{leafNumber}</span>
              )}
              <span className={styles.railNum}>
                {String(leafNumber).padStart(2, "0")}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          className={styles.railBoard}
          style={{ background: activeTheme.ink }}
          aria-label={t("封底", "Back")}
          aria-current={shown === backCover ? "page" : undefined}
          onClick={() => selectLeaf(backCover)}
        >
          <span className={styles.railIcon}>
            <Sparkle weight="duotone" aria-hidden="true" />
          </span>
          <span className={styles.railNum}>{t("封底", "Back")}</span>
        </button>
      </nav>
    </div>
  );
}
