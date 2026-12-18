"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpenText,
  ClockCounterClockwise,
  CloudArrowUp,
  Heart,
} from "@phosphor-icons/react";
import Link from "@/components/library/LibraryLink";
import LibraryCatalogCard from "@/components/library/LibraryCatalogCard";
import LibraryScrollRestorer from "@/components/library/LibraryScrollRestorer";
import ReadingSyncControl from "@/components/library/ReadingSyncControl";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { useFavorites } from "@/hooks/useFavorites";
import { useLibraryCatalog } from "@/hooks/useLibraryCatalog";
import { createFavoriteKey } from "@/lib/favorites";
import type { LibraryBookSummary } from "@/lib/library/catalog";
import {
  listReadingProgress,
  READING_PROGRESS_CHANGED_EVENT,
  type ReadingProgressRecord,
} from "@/lib/reading-progress";
import styles from "./ReadingHistory.module.css";

type ActiveTab = "history" | "favorites";

export default function ReadingHistoryExperience() {
  const router = useRouter();
  const { isEn, t } = useLocale();
  const [activeTab, setActiveTab] = useState<ActiveTab>("history");
  const [progressRecords, setProgressRecords] = useState<
    ReadingProgressRecord[]
  >([]);
  const { records: favoriteRecords, keys, toggle } = useFavorites();

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listReadingProgress().then((records) => {
        if (active) setProgressRecords(records);
      });
    };
    refresh();
    window.addEventListener(READING_PROGRESS_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener(READING_PROGRESS_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const hasLibraryRecords =
    favoriteRecords.some((record) => record.contentType === "library") ||
    progressRecords.some((record) => record.contentType === "library");
  const { books, failed, retry } = useLibraryCatalog(hasLibraryRecords);

  const bookMap = useMemo(
    () => new Map(books?.map((book) => [book.contentId, book] as const)),
    [books],
  );
  const progressMap = useMemo(
    () =>
      new Map(
        progressRecords.map((record) => [record.contentId, record] as const),
      ),
    [progressRecords],
  );

  const continueBooks = useMemo(
    () =>
      progressRecords
        .filter((record) => !record.completedAt && record.progressPercent > 0)
        .map((record) => bookMap.get(record.contentId))
        .filter((book): book is LibraryBookSummary => Boolean(book)),
    [bookMap, progressRecords],
  );

  const recentBooks = useMemo(() => {
    const continuingIds = new Set(continueBooks.map((book) => book.contentId));
    return progressRecords
      .filter((record) => !continuingIds.has(record.contentId))
      .map((record) => bookMap.get(record.contentId))
      .filter((book): book is LibraryBookSummary => Boolean(book));
  }, [bookMap, continueBooks, progressRecords]);

  const favoriteBooks = useMemo(
    () =>
      favoriteRecords
        .map((record) => bookMap.get(record.contentId))
        .filter((book): book is LibraryBookSummary => Boolean(book)),
    [bookMap, favoriteRecords],
  );

  const historyCount = progressRecords.filter(
    (record) => record.contentType === "library",
  ).length;
  const favoriteCount = favoriteRecords.filter(
    (record) => record.contentType === "library",
  ).length;

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(isEn ? "/en/library" : "/library");
  };

  const renderGrid = (items: LibraryBookSummary[]) => (
    <div className={styles.bookGrid}>
      {items.map((book) => (
        <LibraryCatalogCard
          key={book.contentId}
          book={book}
          progress={progressMap.get(book.contentId)}
          favorite={keys.has(createFavoriteKey("library", book.contentId))}
          onToggleFavorite={() => toggle("library", book.contentId)}
          compact
          minimal
        />
      ))}
    </div>
  );

  const renderEmpty = (tab: ActiveTab) => (
    <div className={styles.emptyCard}>
      <span className={styles.emptyIcon} aria-hidden="true">
        {tab === "favorites" ? (
          <Heart size={24} weight="duotone" />
        ) : (
          <BookOpenText size={24} weight="duotone" />
        )}
      </span>
      <strong>
        {tab === "favorites"
          ? t("还没有收藏绘本", "No favorite books yet")
          : t("还没有阅读记录", "No reading history yet")}
      </strong>
      <p>
        {tab === "favorites"
          ? t(
              "在绘本馆遇到孩子喜欢的故事，点一下红心就会收进这里。",
              "Tap the heart on any book your child loves to keep it handy here.",
            )
          : t(
              "打开绘本馆里的任意一本绘本，阅读进度会自动记录在这里。",
              "Open any picture book in the library and your reading progress will show up here.",
            )}
      </p>
      <Link href={isEn ? "/en/library" : "/library"} className={styles.emptyCta}>
        {t("去绘本馆逛逛", "Browse Library")}
      </Link>
    </div>
  );

  const isLoadingCatalog = hasLibraryRecords && !books;

  return (
    <main className={styles.page} lang={isEn ? "en" : "zh-CN"}>
      {books ? <LibraryScrollRestorer /> : null}

      {/* Mobile sticky 52px native App top bar */}
      <header className={styles.mobileBar}>
        <button
          type="button"
          className={styles.mobileBackBtn}
          onClick={handleBack}
          aria-label={t("返回", "Back")}
        >
          <ArrowLeft size={20} weight="bold" aria-hidden="true" />
        </button>
        <h1 className={styles.mobileTitle}>
          {t("阅读记录与收藏", "History & Favorites")}
        </h1>
      </header>

      {/* Desktop clean header */}
      <div className={styles.shell}>
        <header className={styles.desktopHeader}>
          <Link
            href={isEn ? "/en/library" : "/library"}
            className={styles.desktopBackLink}
          >
            <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            <span>{t("返回绘本馆", "Back to Library")}</span>
          </Link>
          <div className={styles.desktopTitleRow}>
            <div>
              <h1>{t("阅读记录与收藏", "Reading History & Favorites")}</h1>
              <p>
                {t(
                  "继续上次没读完的绘本，或随时翻开孩子收藏的故事。",
                  "Pick up where you left off or revisit your saved favorites.",
                )}
              </p>
            </div>
          </div>
        </header>

        {/* Segmented tabs */}
        <div
          className={styles.tabBar}
          role="tablist"
          aria-label={t("阅读分类", "Reading sections")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            className={`${styles.tabBtn} ${
              activeTab === "history" ? styles.tabBtnActive : ""
            }`}
            onClick={() => setActiveTab("history")}
          >
            <ClockCounterClockwise size={16} weight="bold" aria-hidden="true" />
            <span>{t("阅读记录", "History")}</span>
            <em className={styles.tabCount}>{historyCount}</em>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "favorites"}
            className={`${styles.tabBtn} ${
              activeTab === "favorites" ? styles.tabBtnActive : ""
            }`}
            onClick={() => setActiveTab("favorites")}
          >
            <Heart
              size={16}
              weight={activeTab === "favorites" ? "fill" : "bold"}
              aria-hidden="true"
            />
            <span>{t("我的收藏", "Favorites")}</span>
            <em className={styles.tabCount}>{favoriteCount}</em>
          </button>
        </div>

        {/* Loading / error state */}
        {isLoadingCatalog ? (
          <div className={styles.statusBox}>
            {failed ? (
              <button
                type="button"
                className={styles.retryBtn}
                onClick={retry}
              >
                {t("书目加载失败，点击重试", "Failed to load catalog. Tap to retry")}
              </button>
            ) : (
              <p role="status">
                {t("正在整理阅读记录…", "Loading reading records…")}
              </p>
            )}
          </div>
        ) : activeTab === "history" ? (
          continueBooks.length === 0 && recentBooks.length === 0 ? (
            renderEmpty("history")
          ) : (
            <div className={styles.sectionStack}>
              {continueBooks.length > 0 ? (
                <section className={styles.group}>
                  <div className={styles.groupHeader}>
                    <h2>{t("继续阅读", "Continue Reading")}</h2>
                    <span>{continueBooks.length}</span>
                  </div>
                  {renderGrid(continueBooks)}
                </section>
              ) : null}
              {recentBooks.length > 0 ? (
                <section className={styles.group}>
                  <div className={styles.groupHeader}>
                    <h2>{t("最近读过", "Recently Read")}</h2>
                    <span>{recentBooks.length}</span>
                  </div>
                  {renderGrid(recentBooks)}
                </section>
              ) : null}
            </div>
          )
        ) : favoriteBooks.length === 0 ? (
          renderEmpty("favorites")
        ) : (
          <div className={styles.sectionStack}>
            <section className={styles.group}>
              <div className={styles.groupHeader}>
                <h2>{t("收藏书单", "Saved Favorites")}</h2>
                <span>{favoriteBooks.length}</span>
              </div>
              {renderGrid(favoriteBooks)}
            </section>
          </div>
        )}

        <details className={styles.syncDetails}>
          <summary>
            <CloudArrowUp size={17} weight="duotone" aria-hidden="true" />
            <span>{t("阅读进度与收藏同步", "Sync progress & favorites")}</span>
          </summary>
          <div className={styles.syncBody}>
            <ReadingSyncControl />
          </div>
        </details>
      </div>
    </main>
  );
}
