"use client";

import { libraryAssetCrossOrigin } from "@/lib/library-assets";
import { useLocale } from "@/components/i18n/LocaleProvider";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import type { BrowserNarrationMode } from "@/lib/browser-narration";
import type { Edition } from "@/lib/story-edition";
import type { StoryPage } from "@/types";
import LibraryAlbumReader, {
  type LibraryAlbumController,
} from "@/components/library/LibraryAlbumReader";

export type ReaderMode = "turn" | "album";

function getIllustrationStatusLabel(page: StoryPage) {
  if (page.imageStatus === "complete" && page.imageUrl) {
    return `第 ${page.page} 页插图已完成`;
  }
  if (page.imageStatus === "failed") {
    return `第 ${page.page} 页插图生成失败`;
  }
  if (page.imageStatus === "pending") {
    return `第 ${page.page} 页插图正在生成`;
  }
  return `第 ${page.page} 页插图等待生成`;
}

/**
 * 绘本馆翻页阅读器：像翻实体书一样一页一页阅读，
 * 点击插图可放大查看并左右轮播。
 */
export default function LibraryBookReader({
  title,
  seriesTitle,
  byline,
  dedication,
  initialEdition,
  pages,
  accent,
  pageIndex: controlledPageIndex,
  readerMode: controlledReaderMode,
  languageMode = "zh-en",
  narrationHighlight = null,
  playbackActive = false,
  playbackPositionMs = 0,
  playbackDurationMs = 0,
  showToolbar = true,
  optimizeShelfLoad = false,
  albumController,
  onRetryIllustration,
  isIllustrationRetryable,
  getIllustrationStatusDetail,
  retryingIllustrationPages = [],
  onPageIndexChange,
  onReaderModeChange,
}: {
  title: string;
  seriesTitle?: string;
  byline?: string;
  dedication?: string;
  initialEdition?: Partial<Edition>;
  pages: StoryPage[];
  accent: string;
  pageIndex?: number;
  readerMode?: ReaderMode;
  languageMode?: BrowserNarrationMode;
  narrationHighlight?: BrowserNarrationMode | null;
  playbackActive?: boolean;
  playbackPositionMs?: number;
  playbackDurationMs?: number;
  showToolbar?: boolean;
  optimizeShelfLoad?: boolean;
  albumController?: LibraryAlbumController;
  onRetryIllustration?: (pageNumber: number) => void;
  isIllustrationRetryable?: (page: StoryPage) => boolean;
  getIllustrationStatusDetail?: (page: StoryPage) => string | undefined;
  retryingIllustrationPages?: readonly number[];
  onPageIndexChange?: (pageIndex: number) => void;
  onReaderModeChange?: (mode: ReaderMode) => void;
}) {
  const { t, isEn } = useLocale();
  const [internalPageIndex, setInternalPageIndex] = useState(0);
  const [turnDirection, setTurnDirection] = useState<"next" | "prev">("next");
  const [turnKey, setTurnKey] = useState(0);
  const [internalReaderMode, setInternalReaderMode] =
    useState<ReaderMode>("turn");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const thumbnailsRef = useRef<HTMLDivElement>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const pageIndex = controlledPageIndex ?? internalPageIndex;
  const readerMode = controlledReaderMode ?? internalReaderMode;
  const previousPageIndexRef = useRef(pageIndex);
  const total = pages.length;
  const page = pages[pageIndex];

  useEffect(() => {
    const previousPageIndex = previousPageIndexRef.current;
    if (previousPageIndex === pageIndex) return;
    setTurnDirection(pageIndex > previousPageIndex ? "next" : "prev");
    setTurnKey((key) => key + 1);
    previousPageIndexRef.current = pageIndex;
  }, [pageIndex]);

  useEffect(() => {
    setLightboxIndex((currentIndex) =>
      currentIndex === null ? null : pageIndex,
    );
  }, [pageIndex]);

  useEffect(() => {
    if (readerMode !== "turn") return;
    const strip = thumbnailsRef.current;
    if (!strip) return;
    const activeThumbnail = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!optimizeShelfLoad) {
      activeThumbnail?.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
      return;
    }
    // Keep the active thumbnail in view without scrolling the entire document.
    if (!activeThumbnail) return;
    const bounds = strip.getBoundingClientRect();
    const item = activeThumbnail.getBoundingClientRect();
    if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
  }, [pageIndex, readerMode, optimizeShelfLoad]);

  useEffect(() => {
    const strip = thumbnailsRef.current;
    if (!optimizeShelfLoad || readerMode !== "turn" || !strip) return;
    const images = strip.querySelectorAll<HTMLImageElement>("img[data-thumb]");
    if (typeof IntersectionObserver === "undefined") {
      images.forEach(image => { if (image.dataset.thumb) image.src = image.dataset.thumb; });
      return;
    }
    // Native lazy loading can eagerly download the whole horizontal strip.
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !(target instanceof HTMLImageElement)) continue;
        if (target.dataset.thumb) target.src = target.dataset.thumb;
        observer.unobserve(target);
      }
    }, { root: strip, rootMargin: "0px 64px" });
    images.forEach(img => observer.observe(img));
    return () => observer.disconnect();
  }, [readerMode, pages, optimizeShelfLoad]);

  const goToPage = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= total) {
        return;
      }
      if (nextIndex === pageIndex) return;
      if (controlledPageIndex === undefined) {
        setInternalPageIndex(nextIndex);
      }
      onPageIndexChange?.(nextIndex);
    },
    [controlledPageIndex, onPageIndexChange, pageIndex, total],
  );

  const changeReaderMode = useCallback(
    (nextMode: ReaderMode) => {
      if (nextMode === readerMode) return;
      if (controlledReaderMode === undefined) {
        setInternalReaderMode(nextMode);
      }
      onReaderModeChange?.(nextMode);
    },
    [controlledReaderMode, onReaderModeChange, readerMode],
  );

  const goToLightbox = useCallback(
    (nextIndex: number) => {
      setLightboxIndex(((nextIndex % total) + total) % total);
    },
    [total],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (lightboxIndex !== null) {
        if (event.key === "Escape") {
          setLightboxIndex(null);
        } else if (event.key === "ArrowLeft") {
          goToLightbox(lightboxIndex - 1);
        } else if (event.key === "ArrowRight") {
          goToLightbox(lightboxIndex + 1);
        }
        return;
      }

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (readerMode === "turn" && event.key === "ArrowLeft") {
        goToPage(pageIndex - 1);
      } else if (readerMode === "turn" && event.key === "ArrowRight") {
        goToPage(pageIndex + 1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [lightboxIndex, pageIndex, readerMode, goToPage, goToLightbox]);

  useEffect(() => {
    if (lightboxIndex === null) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [lightboxIndex]);

  function handleTouchStart(event: React.TouchEvent) {
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  }

  function handleTouchEnd(event: React.TouchEvent) {
    const startX = touchStartXRef.current;
    const startY = touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    const endX = event.changedTouches[0]?.clientX;
    const endY = event.changedTouches[0]?.clientY;
    if (
      startX === null ||
      startY === null ||
      endX === undefined ||
      endY === undefined
    ) {
      return;
    }

    const deltaX = endX - startX;
    const deltaY = endY - startY;
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) {
      return;
    }

    goToPage(deltaX < 0 ? pageIndex + 1 : pageIndex - 1);
  }

  const lightboxPage = lightboxIndex !== null ? pages[lightboxIndex] : null;
  const statusLabel = (item: StoryPage) => isEn
    ? `Page ${item.page} illustration: ${item.imageStatus || "pending"}`
    : getIllustrationStatusLabel(item);
  const illustrationStatusAnnouncement = statusLabel(page);

  function renderIllustrationControls(item: StoryPage) {
    if (!onRetryIllustration) return null;

    const retrying = retryingIllustrationPages.includes(item.page);
    const retryable = isIllustrationRetryable?.(item) || false;
    const statusDetail = getIllustrationStatusDetail?.(item);

    return (
      <>
        {item.imageStatus !== "complete" ? (
          <div
            className={
              item.imageStatus === "failed"
                ? "image-error-badge"
                : "image-loading-badge"
            }
          >
            {statusDetail || statusLabel(item)}
          </div>
        ) : null}
        {retryable ? (
          <button
            type="button"
            className="image-retry-btn"
            onClick={() => onRetryIllustration(item.page)}
            disabled={retrying}
          >
            {retrying ? "正在重新生成…" : "重新生成本页"}
          </button>
        ) : item.imageStatus === "complete" ? (
          <button
            type="button"
            className="image-refresh-btn"
            aria-label={`重新生成第 ${item.page} 页插图`}
            title="重新生成本页"
            onClick={() => onRetryIllustration(item.page)}
            disabled={retrying}
          >
            ↻
          </button>
        ) : null}
      </>
    );
  }

  return (
    <section className="library-reader" aria-label={t("绘本正文", "Story")}>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {illustrationStatusAnnouncement}
      </p>
      {showToolbar ? (
        <div className="library-reader-toolbar">
          <div className="library-reader-toolbar-copy">
            <strong>{t("阅读方式", "Reading mode")}</strong>
            <span>
              {readerMode === "turn"
                ? t("点击下方缩略图、使用键盘方向键或滑动翻页；点击插图可放大。", "Swipe, use the arrow keys or select a thumbnail. Tap the picture to zoom.")
                : t("精装阅读：含封面、封底与 3D 纸页翻动，可切换纸张配色与导出 PDF。", "Read with 3D page turns, choose a paper theme or export a PDF.")}
            </span>
          </div>
          <div
            className="library-reader-mode-switch"
            role="group"
            aria-label={t("切换阅读方式", "Reading mode")}
          >
            <button
              type="button"
              className={`library-reader-mode-btn ${
                readerMode === "turn" ? "library-reader-mode-btn-active" : ""
              }`}
              aria-pressed={readerMode === "turn"}
              onClick={() => changeReaderMode("turn")}
            >
              {t("翻页阅读", "Pages")}
            </button>
            <button
              type="button"
              className={`library-reader-mode-btn ${
                readerMode === "album" ? "library-reader-mode-btn-active" : ""
              }`}
              aria-pressed={readerMode === "album"}
              onClick={() => changeReaderMode("album")}
            >
              {t("精装阅读", "Album")}
            </button>
          </div>
        </div>
      ) : null}

      {readerMode === "turn" ? (
        <>
          <div
            className="book-stage"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={() => {
              touchStartXRef.current = null;
              touchStartYRef.current = null;
            }}
          >
            <button
              type="button"
              className="book-nav-btn book-nav-prev"
              hidden={playbackActive}
              onClick={() => goToPage(pageIndex - 1)}
              disabled={pageIndex === 0}
              aria-label={t("上一页", "Previous page")}
            >
              <CaretLeft aria-hidden="true" />
            </button>

            <article
              key={turnKey}
              className={`book-spread book-turn-${turnDirection} ${
                narrationHighlight ? "book-spread-narrating" : ""
              }`}
              aria-label={t(`第 ${page.page} 页，共 ${total} 页，${statusLabel(page)}`, `Page ${page.page} of ${total}. ${statusLabel(page)}`)}
            >
              {playbackDurationMs > 0 ? (
                <progress
                  className="book-page-audio-progress"
                  aria-label={t(`第 ${page.page} 页音频播放进度`, `Playback progress for page ${page.page}`)}
                  max={playbackDurationMs}
                  value={Math.min(playbackPositionMs, playbackDurationMs)}
                />
              ) : null}
              <div
                className={`book-page book-page-left ${
                  page.imageStatus === "pending" || page.imageStatus === "failed"
                    ? "page-image-frame-loading"
                    : ""
                }`}
              >
                {page.imageUrl && page.imageStatus === "complete" ? (
                  <button
                    type="button"
                    className="book-image-btn"
                    onClick={() => setLightboxIndex(pageIndex)}
                    aria-label={t(`放大查看第 ${page.page} 页插图，${statusLabel(page)}`, `Zoom in. ${statusLabel(page)}`)}
                    title={t("点击放大查看", "Tap to zoom")}
                  >
                    <img
                      crossOrigin={libraryAssetCrossOrigin(page.imageUrl)}
                      src={page.imageUrl}
                      alt={t(`${title} 第 ${page.page} 页插图`, `${title}, page ${page.page}`)}
                      fetchPriority={optimizeShelfLoad ? "high" : undefined}
                      className="book-image"
                    />
                  </button>
                ) : (
                  <div
                    className="book-image-fallback"
                    style={{ backgroundColor: `${accent}18`, color: accent }}
                    role="img"
                    aria-label={statusLabel(page)}
                  >
                    <span>{page.page}</span>
                  </div>
                )}
                {renderIllustrationControls(page)}
              </div>
              <div className="book-page book-page-right">
                <p className="book-page-number" style={{ color: accent }}>
                  {page.page} / {total}
                </p>
                <p
                  className={`page-zh ${
                    narrationHighlight === "zh" ||
                    narrationHighlight === "zh-en"
                      ? "book-text-narrating"
                      : ""
                  }`}
                >
                  {page.zhText}
                </p>
                <p
                  className={`page-en ${
                    narrationHighlight === "en" ||
                    narrationHighlight === "zh-en"
                      ? "book-text-narrating"
                      : ""
                  }`}
                >
                  {page.enText}
                </p>
              </div>
            </article>

            <button
              type="button"
              className="book-nav-btn book-nav-next"
              hidden={playbackActive}
              onClick={() => goToPage(pageIndex + 1)}
              disabled={pageIndex === total - 1}
              aria-label={t("下一页", "Next page")}
            >
              <CaretRight aria-hidden="true" />
            </button>
          </div>

          <div
            ref={thumbnailsRef}
            className="book-thumbs"
            role="tablist"
            aria-label={t("页面导航", "Page navigation")}
          >
            {pages.map((item, index) => (
              <button
                key={item.page}
                type="button"
                role="tab"
                aria-selected={index === pageIndex}
                className={`book-thumb ${index === pageIndex ? "book-thumb-active" : ""}`}
                onClick={() => goToPage(index)}
                aria-label={t(`跳到第 ${item.page} 页，${statusLabel(item)}`, `Go to page ${item.page}. ${statusLabel(item)}`)}
              >
                {item.imageUrl && item.imageStatus === "complete" ? (
                  <img
                    key={item.imageUrl}
                    crossOrigin={libraryAssetCrossOrigin(item.imageUrl)}
                    src={optimizeShelfLoad ? undefined : item.imageUrl}
                    data-thumb={optimizeShelfLoad ? item.imageUrl : undefined}
                    alt=""
                    loading="lazy"
                    fetchPriority={optimizeShelfLoad ? "low" : undefined}
                  />
                ) : (
                  <span
                    className="book-thumb-fallback"
                    style={{ backgroundColor: `${accent}18`, color: accent }}
                  >
                    {item.page}
                  </span>
                )}
              </button>
            ))}
          </div>
        </>
      ) : (
        <LibraryAlbumReader
          title={title}
          seriesTitle={seriesTitle}
          byline={byline}
          dedication={dedication}
          initialEdition={initialEdition}
          accent={accent}
          pages={pages}
          pageIndex={pageIndex}
          languageMode={languageMode}
          playbackActive={playbackActive}
          narrationHighlight={narrationHighlight}
          playbackPositionMs={playbackPositionMs}
          playbackDurationMs={playbackDurationMs}
          albumController={albumController}
          onPageIndexChange={goToPage}
        />
      )}

      {typeof document !== "undefined" && lightboxPage
        ? createPortal(
            <div
              className="lightbox-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={t(`第 ${lightboxPage.page} 页插图放大预览`, `Preview of page ${lightboxPage.page}`)}
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setLightboxIndex(null);
                }
              }}
            >
              <button
                type="button"
                className="lightbox-close"
                aria-label={t("关闭放大预览", "Close preview")}
                onClick={() => setLightboxIndex(null)}
              >
                <X aria-hidden="true" />
              </button>
              <figure className="lightbox-figure">
                <div className="lightbox-media">
                  <button
                    type="button"
                    className="lightbox-nav lightbox-nav-prev"
              hidden={playbackActive}
                    aria-label={t("上一张", "Previous picture")}
                    onClick={() => goToLightbox((lightboxIndex ?? 0) - 1)}
                  >
                    <CaretLeft aria-hidden="true" />
                  </button>
                  {lightboxPage.imageUrl &&
                  lightboxPage.imageStatus === "complete" ? (
                    <img
                      crossOrigin={libraryAssetCrossOrigin(lightboxPage.imageUrl)}
                      src={lightboxPage.imageUrl}
                      alt={t(`${title} 第 ${lightboxPage.page} 页插图`, `${title}, page ${lightboxPage.page}`)}
                    />
                  ) : (
                    <div
                      className="book-image-fallback lightbox-fallback"
                      style={{
                        backgroundColor: `${accent}30`,
                        color: "#fffaf4",
                      }}
                      role="img"
                      aria-label={statusLabel(lightboxPage)}
                    >
                      <span>{lightboxPage.page}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    className="lightbox-nav lightbox-nav-next"
              hidden={playbackActive}
                    aria-label={t("下一张", "Next picture")}
                    onClick={() => goToLightbox((lightboxIndex ?? 0) + 1)}
                  >
                    <CaretRight aria-hidden="true" />
                  </button>
                </div>
                <figcaption>
                  <span className="lightbox-counter">
                    {lightboxPage.page} / {total}
                  </span>
                  <span className="lightbox-caption-zh">
                    {isEn ? lightboxPage.enText : lightboxPage.zhText}
                  </span>
                </figcaption>
              </figure>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
