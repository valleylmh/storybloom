"use client";

import { useEffect, useState } from "react";
import LibraryCatalogCard from "@/components/library/LibraryCatalogCard";
import { useFavorites } from "@/hooks/useFavorites";
import { createFavoriteKey } from "@/lib/favorites";
import type { LibraryBookSummary } from "@/lib/library/catalog";
import { listReadingProgress, READING_PROGRESS_CHANGED_EVENT, type ReadingProgressRecord } from "@/lib/reading-progress";
import styles from "./Topics.module.css";

export default function TopicShelf({ books }: { books: LibraryBookSummary[] }) {
  const { keys, toggle } = useFavorites();
  const [records, setRecords] = useState<ReadingProgressRecord[]>([]);
  useEffect(() => {
    let active = true;
    const load = () => {
      void listReadingProgress().then(items => {
        if (active) setRecords(items.filter(item => item.contentType === "library"));
      });
    };
    load();
    window.addEventListener(READING_PROGRESS_CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener(READING_PROGRESS_CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);

  return (
    <div className={`library-home-row ${styles.shelf}`}>
      {books.map(book => (
        <LibraryCatalogCard key={book.contentId} book={book} compact minimal
          progress={records.find(item => item.contentId === book.contentId)}
          favorite={keys.has(createFavoriteKey("library", book.contentId))}
          onToggleFavorite={() => toggle("library", book.contentId)} />
      ))}
    </div>
  );
}
