"use client";

import { useEffect, useState } from "react";
import type { LibraryBookSummary } from "@/lib/library/catalog";

// Share only the public catalog across client navigations. A return from a
// reader can then render the expanded shelf at its original height immediately.
let cached: LibraryBookSummary[] | undefined;
let request: Promise<LibraryBookSummary[]> | undefined;
function loadCatalog() {
  request ??= fetch("/api/library/catalog", { credentials: "omit", referrerPolicy: "no-referrer" })
    .then(async response => {
      if (!response.ok) throw new Error("Catalog unavailable");
      const books: LibraryBookSummary[] = await response.json();
      if (!Array.isArray(books)) throw new Error("Invalid catalog");
      cached = books;
      return books;
    }).catch(error => {
      request = undefined;
      throw error;
    });
  return request;
}

export function useLibraryCatalog(needed: boolean) {
  const [books, setBooks] = useState(cached);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed || books) return;
    let active = true;
    setFailed(false);
    loadCatalog().then(data => {
      if (active) setBooks(data);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [needed, books, attempt]);

  return { books, failed, retry: () => setAttempt(n => n + 1) };
}
