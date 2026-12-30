import type { LibraryBook, LibrarySeries } from "@/types/library";
import { CHENGYU_BOOKS, CHENGYU_SERIES } from "./chengyu";
import { HAOQI_BOOKS, HAOQI_SERIES } from "./haoqi";
import { englishBookSlug, englishSeriesSlug } from "./paths";
import { isPublishedLibraryBook } from "./status";
import { QINZI_BOOKS, QINZI_SERIES } from "./qinzi";
import { TANGSHI_BOOKS, TANGSHI_SERIES } from "./tangshi";
import { SHANHAIJING_BOOKS, SHANHAIJING_SERIES } from "./shanhaijing-series";
import { XIYOUJI_BOOKS, XIYOUJI_SERIES } from "./xiyouji";
import { YANYU_BOOKS, YANYU_SERIES } from "./yanyu";
import { QICHE_BOOKS, QICHE_SERIES } from "./qiche";
import { RICHANG_BOOKS, RICHANG_SERIES } from "./richang";

// 预告占位卡（/library 首页展示，不可点击、无路由）。
// 西游记与「好奇为什么」已建系列（见下），此处留空；后续新系列先在这里预告。
const UPCOMING_SERIES: LibrarySeries[] = [];

const BOOKS_BY_SERIES: Record<string, LibraryBook[]> = {
  [YANYU_SERIES.id]: sortBooks(YANYU_BOOKS),
  [CHENGYU_SERIES.id]: sortBooks(CHENGYU_BOOKS),
  [SHANHAIJING_SERIES.id]: sortBooks(SHANHAIJING_BOOKS),
  [XIYOUJI_SERIES.id]: sortBooks(XIYOUJI_BOOKS),
  [HAOQI_SERIES.id]: sortBooks(HAOQI_BOOKS),
  [TANGSHI_SERIES.id]: sortBooks(TANGSHI_BOOKS),
  [QINZI_SERIES.id]: sortBooks(QINZI_BOOKS),
  [QICHE_SERIES.id]: sortBooks(QICHE_BOOKS),
  [RICHANG_SERIES.id]: sortBooks(RICHANG_BOOKS),
};

const SERIES: LibrarySeries[] = [
  CHENGYU_SERIES,
  YANYU_SERIES,
  XIYOUJI_SERIES,
  SHANHAIJING_SERIES,
  HAOQI_SERIES,
  TANGSHI_SERIES,
  QINZI_SERIES,
  QICHE_SERIES,
  RICHANG_SERIES,
].map((series) => ({
  ...series,
  bookCount: (BOOKS_BY_SERIES[series.id] ?? []).filter(isPublishedLibraryBook)
    .length,
}));

function sortBooks(books: LibraryBook[]) {
  return [...books].sort((a, b) => a.order - b.order);
}

export function getAllSeries(): LibrarySeries[] {
  return SERIES;
}

export function getUpcomingSeries(): LibrarySeries[] {
  return UPCOMING_SERIES;
}

export function getSeries(seriesId: string): LibrarySeries | null {
  return SERIES.find((series) => series.id === seriesId) ?? null;
}

export function getSeriesByEnglishSlug(slug: string): LibrarySeries | null {
  return SERIES.find((series) => englishSeriesSlug(series.id) === slug) ?? null;
}

export function getSeriesBooks(seriesId: string): LibraryBook[] {
  return BOOKS_BY_SERIES[seriesId] ?? [];
}

export function getPublishedBooks(seriesId: string): LibraryBook[] {
  return getSeriesBooks(seriesId).filter(isPublishedLibraryBook);
}

export function getBookByEnglishSlug(seriesId: string, slug: string): LibraryBook | null {
  return getPublishedBooks(seriesId).find((book) => englishBookSlug(book) === slug) ?? null;
}

export function getPublishedBookCount(seriesId?: string): number {
  if (seriesId) {
    return getPublishedBooks(seriesId).length;
  }

  return Object.values(BOOKS_BY_SERIES).reduce(
    (total, books) => total + books.filter(isPublishedLibraryBook).length,
    0,
  );
}

export function getBook(seriesId: string, bookId: string): LibraryBook | null {
  return getSeriesBooks(seriesId).find((book) => book.id === bookId)
    ?? (seriesId === "chengyu" ? YANYU_BOOKS.find(book => book.id === bookId) : null)
    ?? null;
}

export function findAdjacentPublishedBooks(
  books: LibraryBook[],
  bookId: string,
): { previous: LibraryBook | null; next: LibraryBook | null } {
  const index = books.findIndex((book) => book.id === bookId);

  if (index === -1) {
    return { previous: null, next: null };
  }

  let previous: LibraryBook | null = null;
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    if (isPublishedLibraryBook(books[cursor])) {
      previous = books[cursor];
      break;
    }
  }

  let next: LibraryBook | null = null;
  for (let cursor = index + 1; cursor < books.length; cursor += 1) {
    if (isPublishedLibraryBook(books[cursor])) {
      next = books[cursor];
      break;
    }
  }

  return { previous, next };
}

export function getAdjacentBooks(
  seriesId: string,
  bookId: string,
): { previous: LibraryBook | null; next: LibraryBook | null } {
  return findAdjacentPublishedBooks(getSeriesBooks(seriesId), bookId);
}
