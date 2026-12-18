"use client";

import Link from "./LibraryLink";
import Image from "next/image";
import { Heart, Play } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import type { LibraryBookSummary } from "@/lib/library/catalog";
import { rememberLibraryReturnPosition } from "@/lib/library/navigation";
import {
  formatLibraryLanguages,
  getLibraryBookCategoryLabel,
} from "@/lib/library/metadata";
import type { ReadingProgressRecord } from "@/lib/reading-progress";

export default function LibraryCatalogCard({
  book,
  progress,
  favorite,
  onToggleFavorite,
  compact = false,
  minimal = false,
}: {
  book: LibraryBookSummary;
  progress?: ReadingProgressRecord;
  favorite: boolean;
  onToggleFavorite: () => void;
  compact?: boolean;
  minimal?: boolean;
}) {
  const { locale, isEn, t } = useLocale();
  const metadata = book.metadata;
  const displayTitle = isEn ? book.enTitle : book.title;
  const displaySubtitle = isEn ? book.enSubtitle : book.subtitle;
  const progressLabel = progress?.completedAt
    ? t("已读完", "Done")
    : progress && progress.pageIndex > 0
      ? isEn
        ? `Continue p. ${progress.pageIndex + 1}`
        : `继续第 ${progress.pageIndex + 1} 页`
      : null;
  const seriesTitle = book.episodeNumber
    ? isEn
      ? `Ep. ${book.episodeNumber} · ${displayTitle}`
      : `第 ${book.episodeNumber} 回 · ${displayTitle}`
    : displayTitle;
  const seriesProgressLabel = progress?.completedAt
    ? t("已读", "Read")
    : progress && progress.progressPercent > 0
      ? isEn
        ? `Page ${progress.pageIndex + 1}`
        : `当前 · 第 ${progress.pageIndex + 1} 页`
      : null;

  return (
    <article
      className={`library-catalog-card ${
        compact ? "library-catalog-card-compact" : ""
      } ${minimal ? "library-catalog-card-minimal" : ""}`}
    >
      <Link
        href={book.href}
        className="library-catalog-card-link"
        pendingLabel={
          isEn ? `Opening "${displayTitle}"…` : `正在打开《${book.title}》…`
        }
        beforeOpen={() => rememberLibraryReturnPosition(book.href)}
      >
        <div
          className="library-catalog-cover"
          style={{ backgroundColor: `${book.seriesAccent}22` }}
        >
          {book.coverImage ? (
            <Image
              src={book.coverImage}
              alt={isEn ? `${displayTitle} cover` : `${book.title}封面`}
              fill
              sizes={compact ? "(max-width: 580px) 44vw, 220px" : "(max-width: 580px) 44vw, 280px"}
            />
          ) : (
            <span style={{ color: book.seriesAccent }}>
              {displayTitle.slice(0, 4)}
            </span>
          )}
        </div>
        <div className="library-catalog-card-copy">
          {!minimal || metadata.tags.some(tag => tag === "谚语故事" || tag === "八字成语") ? (
            <span className="library-catalog-category">
              {getLibraryBookCategoryLabel(metadata, locale)}
            </span>
          ) : null}
          <h3>{minimal ? seriesTitle : displayTitle}</h3>
          {minimal ? (
            <>
              <p className="library-catalog-minimal-subtitle">
                {displaySubtitle}
              </p>
              {seriesProgressLabel ? (
                <strong
                  className={`library-catalog-minimal-progress ${
                    progress?.completedAt
                      ? "library-catalog-minimal-progress-complete"
                      : "library-catalog-minimal-progress-current"
                  }`}
                >
                  {seriesProgressLabel}
                </strong>
              ) : null}
            </>
          ) : (
            <>
              <p>{displaySubtitle}</p>
              <div className="library-catalog-facts">
                <span>
                  {metadata.ageRange.min}-{metadata.ageRange.max} {t("岁", "yrs")}
                </span>
                <span>
                  {isEn
                    ? `~${metadata.estimatedMinutes} min`
                    : `约 ${metadata.estimatedMinutes} 分钟`}
                </span>
                <span>{formatLibraryLanguages(metadata.languages, locale)}</span>
              </div>
              {progress ? (
                <div className="library-card-progress">
                  <span style={{ width: `${progress.progressPercent}%` }} />
                </div>
              ) : null}
              <strong className="library-catalog-open">
                <Play aria-hidden="true" weight="fill" />
                {progressLabel || t("打开播放", "Read & Listen")}
              </strong>
            </>
          )}
        </div>
      </Link>
      <button
        type="button"
        className={`library-card-favorite ${
          favorite ? "library-card-favorite-active" : ""
        }`}
        aria-label={
          favorite
            ? isEn
              ? `Remove "${displayTitle}" from favorites`
              : `取消收藏《${book.title}》`
            : isEn
              ? `Add "${displayTitle}" to favorites`
              : `收藏《${book.title}》`
        }
        aria-pressed={favorite}
        onClick={onToggleFavorite}
      >
        <Heart aria-hidden="true" weight={favorite ? "fill" : "regular"} />
      </button>
    </article>
  );
}
