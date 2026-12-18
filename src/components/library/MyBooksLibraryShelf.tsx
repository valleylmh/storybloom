"use client";

import { useState } from "react";
import {
  ArrowRight,
  CaretDown,
  CaretUp,
  Headphones,
  Play,
  Sparkle,
} from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import LibraryLink from "@/components/library/LibraryLink";
import styles from "@/components/library/LibraryHome.module.css";
import { formatLocalizedSavedStorySubtitle } from "@/lib/i18n/locale";
import {
  getMyBookCover,
  getSavedStoryKey,
  MY_BOOKS_SERIES_ACCENT,
  MY_BOOKS_SERIES_ID,
  MY_BOOKS_SERIES_SUBTITLE,
  MY_BOOKS_SERIES_TITLE,
  myBookHref,
} from "@/lib/library/my-books";
import { rememberLibraryReturnPosition } from "@/lib/library/navigation";
import type { ReadingProgressRecord } from "@/lib/reading-progress";
import type { SavedStory } from "@/lib/repositories/story-repository";

const INITIAL_PREVIEW_COUNT = 4;

export default function MyBooksLibraryShelf({
  stories,
  progressByContent,
}: {
  stories: readonly SavedStory[];
  progressByContent: Map<string, ReadingProgressRecord>;
}) {
  const { locale, isEn, t } = useLocale();
  const [expanded, setExpanded] = useState(false);

  if (stories.length === 0) {
    return null;
  }

  const visibleStories = expanded
    ? stories
    : stories.slice(0, INITIAL_PREVIEW_COUNT);
  const firstStoryKey = getSavedStoryKey(stories[0]);
  const shelfId = `library-shelf-${MY_BOOKS_SERIES_ID}`;
  const sectionTitle = t(MY_BOOKS_SERIES_TITLE, "My Books");
  const sectionSubtitle = t(
    MY_BOOKS_SERIES_SUBTITLE,
    "Personalized picture books you created together, ready for bedtime autoplay",
  );

  return (
    <section
      id={`library-series-${MY_BOOKS_SERIES_ID}`}
      className="library-series-overview-item library-my-books-section"
      aria-labelledby={`library-series-title-${MY_BOOKS_SERIES_ID}`}
    >
      <header className="library-my-books-header">
        <div>
          <div className="library-my-books-title-row">
            <h3 id={`library-series-title-${MY_BOOKS_SERIES_ID}`}>
              {sectionTitle}
            </h3>
            <span className="library-my-books-count">
              <Sparkle aria-hidden="true" weight="fill" />
              {isEn
                ? `${stories.length} custom ${stories.length === 1 ? "book" : "books"}`
                : `${stories.length} 本专属作品`}
            </span>
          </div>
          <p>{sectionSubtitle}</p>
        </div>
        <div
          className={`library-my-books-actions ${styles.seriesActions}`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "10px 14px",
            flexWrap: "wrap",
          }}
        >
          {expanded && stories.length > INITIAL_PREVIEW_COUNT ? (
            <button
              type="button"
              aria-expanded="true"
              aria-controls={shelfId}
              onClick={() => setExpanded(false)}
            >
              {t("收起", "Collapse")} <CaretUp aria-hidden="true" />
            </button>
          ) : null}
          <LibraryLink
            href={myBookHref(firstStoryKey, { autoplay: true })}
            className="library-my-books-play-all"
            pendingLabel={
              isEn
                ? `Opening "${stories[0].result.coverTitle}"…`
                : `正在打开《${stories[0].result.coverTitle}》…`
            }
            beforeOpen={() => rememberLibraryReturnPosition(myBookHref(firstStoryKey))}
          >
            <Play aria-hidden="true" weight="fill" />
            <span>
              {stories.length > 1
                ? t("全部连播", "Play all")
                : t("开始听书", "Listen now")}
            </span>
          </LibraryLink>
          <LibraryLink href="/me/books" className="library-series-view-all">
            {t("管理绘本", "Manage books")} <ArrowRight aria-hidden="true" />
          </LibraryLink>
        </div>
      </header>

      <div id={shelfId} className="library-my-books-grid">
        {visibleStories.map((story) => {
          const key = getSavedStoryKey(story);
          const href = myBookHref(key);
          const cover = getMyBookCover(story);
          const title =
            story.result.coverTitle?.trim() || t("我的专属绘本", "My Picture Book");
          const progress = progressByContent.get(key);
          const statusLabel = progress?.completedAt
            ? t("已听完", "Finished")
            : progress && progress.progressPercent > 0
              ? isEn
                ? `Resume · Page ${progress.pageIndex + 1}`
                : `续听 · 第 ${progress.pageIndex + 1} 页`
              : null;

          return (
            <article key={key} className="library-my-book-card">
              <LibraryLink
                href={href}
                pendingLabel={
                  isEn ? `Opening "${title}"…` : `正在打开《${title}》…`
                }
                beforeOpen={() => rememberLibraryReturnPosition(href)}
                className="library-my-book-link"
              >
                <div
                  className="library-my-book-cover"
                  style={{ backgroundColor: `${MY_BOOKS_SERIES_ACCENT}18` }}
                >
                  {cover ? (
                    <img src={cover} alt="" loading="lazy" />
                  ) : (
                    <span className="library-my-book-fallback">{title.slice(0, 6)}</span>
                  )}
                  <span className="library-my-book-badge" aria-hidden="true">
                    <Headphones weight="fill" />
                  </span>
                </div>
                <div className="library-my-book-copy">
                  <h4>{title}</h4>
                  <p>
                    {statusLabel ? `${statusLabel} · ` : ""}
                    {formatLocalizedSavedStorySubtitle(story, locale)}
                  </p>
                </div>
              </LibraryLink>
            </article>
          );
        })}
      </div>

      {stories.length > INITIAL_PREVIEW_COUNT ? (
        <button
          type="button"
          className={styles.fold}
          aria-expanded={expanded}
          aria-controls={shelfId}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {!expanded ? (
            <span className={`library-home-row ${styles.peek}`} aria-hidden="true">
              {stories
                .slice(INITIAL_PREVIEW_COUNT, INITIAL_PREVIEW_COUNT + 4)
                .map((story) => {
                  const peekKey = getSavedStoryKey(story);
                  const peekCover = getMyBookCover(story);
                  return (
                    <span key={peekKey}>
                      {peekCover ? (
                        <img
                          src={peekCover}
                          alt=""
                          loading="lazy"
                          style={{ width: "100%", height: "100%", objectFit: "cover" }}
                        />
                      ) : null}
                    </span>
                  );
                })}
            </span>
          ) : null}
          <span className={styles.foldLabel}>
            {expanded ? (
              <>
                {t("收起系列", "Collapse series")} <CaretUp aria-hidden="true" />
              </>
            ) : (
              <>
                {isEn
                  ? `Show all ${stories.length} books`
                  : `展开全部 ${stories.length} 本`}{" "}
                <CaretDown aria-hidden="true" />
              </>
            )}
          </span>
        </button>
      ) : null}
    </section>
  );
}
