"use client";

import { useEffect, useMemo, useState } from "react";
import { useLibraryCatalog } from "@/hooks/useLibraryCatalog";
import { useFavorites } from "@/hooks/useFavorites";
import { createFavoriteKey } from "@/lib/favorites";
import type { LibraryBookSummary } from "@/lib/library/catalog";
import {
  listReadingProgress,
  READING_PROGRESS_CHANGED_EVENT,
  type ReadingProgressRecord,
} from "@/lib/reading-progress";
import LibraryScrollRestorer from "@/components/library/LibraryScrollRestorer";
import LibraryCatalogCard from "@/components/library/LibraryCatalogCard";

export default function BookshelfReadingSections() {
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

  const hasBooks = favoriteRecords.some(record => record.contentType === "library") ||
    progressRecords.some(record => record.contentType === "library");
  const { books, failed, retry } = useLibraryCatalog(hasBooks);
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
  const continueBooks = progressRecords
    .filter((record) => !record.completedAt && record.progressPercent > 0)
    .map((record) => bookMap.get(record.contentId))
    .filter((book): book is LibraryBookSummary => Boolean(book))
    .slice(0, 4);
  const continuingIds = new Set(continueBooks.map(book => book.contentId));
  const recentBooks = progressRecords
    .filter(record => !continuingIds.has(record.contentId))
    .map((record) => bookMap.get(record.contentId))
    .filter((book): book is LibraryBookSummary => Boolean(book))
    .slice(0, 4);
  const favoriteBooks = favoriteRecords
    .map((record) => bookMap.get(record.contentId))
    .filter((book): book is LibraryBookSummary => Boolean(book))
    .slice(0, 4);

  const section = (title: string, items: LibraryBookSummary[]) =>
    items.length ? (
      <section className="bookshelf-reading-section" aria-label={title}>
        <h2>{title}</h2>
        <div className="library-home-row">
          {items.map((book) => (
            <LibraryCatalogCard
              key={book.contentId}
              book={book}
              progress={progressMap.get(book.contentId)}
              favorite={keys.has(createFavoriteKey("library", book.contentId))}
              onToggleFavorite={() => toggle("library", book.contentId)}
              compact
            />
          ))}
        </div>
      </section>
    ) : null;

  return (
    <div className="bookshelf-reading-sections">
      {books && <LibraryScrollRestorer />}
      {hasBooks && !books && (failed
        ? <button type="button" onClick={retry}>书目加载失败，点击重试</button>
        : <p role="status">正在整理阅读记录…</p>)}
      {section("继续阅读", continueBooks)}
      {section("我的收藏", favoriteBooks)}
      {section("最近阅读", recentBooks)}
    </div>
  );
}
