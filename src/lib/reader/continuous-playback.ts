import type { BrowserNarrationMode } from "@/lib/browser-narration";
import type { BookAudio } from "@/lib/reader/book-audio-transport";
import type { StoryPage } from "@/types";

export const CONTINUOUS_PLAYBACK_STORAGE_KEY = "storybloom.continuous-playback";
export const PLAYBACK_ORDER_MODE_STORAGE_KEY = "storybloom.playback-order-mode";
export const NEXT_BOOK_COUNTDOWN_SECONDS = 3;

export type PlaybackOrderMode = "list" | "single" | "shuffle";

export function parsePlaybackOrderMode(
  raw: string | null | undefined,
): PlaybackOrderMode {
  if (raw === "single" || raw === "shuffle" || raw === "list") {
    return raw;
  }
  return "list";
}

export function cyclePlaybackOrderMode(
  mode: PlaybackOrderMode,
): PlaybackOrderMode {
  if (mode === "list") return "single";
  if (mode === "single") return "shuffle";
  return "list";
}

export type SeriesPlaylistItem = {
  id: string;
  title: string;
  englishTitle?: string;
  announcements?: Partial<Record<"en" | "zh", string>>;
  href: string;
  cover?: string;
  chineseAudio?: BookAudio;
  englishAudio?: BookAudio;
  bilingualAudio?: BookAudio;
  /** Optional pages for per-page streaming playback (e.g. user-generated books). */
  pages?: StoryPage[];
  /** Stable cache key prefix for per-page audio caching. */
  storyKey?: string;
  /** Progress persistence namespace; defaults to "library". */
  contentType?: "library" | "personalized";
};

export function getBookAudioForMode(
  book:
    | Pick<SeriesPlaylistItem, "chineseAudio" | "englishAudio" | "bilingualAudio">
    | undefined
    | null,
  mode: BrowserNarrationMode,
): BookAudio | undefined {
  if (!book) return undefined;
  if (mode === "zh") return book.chineseAudio;
  if (mode === "en") return book.englishAudio;
  return book.bilingualAudio;
}

export function parseContinuousPlaybackPreference(raw: string | null): boolean {
  return raw !== "false";
}

export function formatNextBookAnnouncement(
  book: { title: string; englishTitle?: string },
  mode: BrowserNarrationMode,
): { text: string; ttsMode: "zh" | "en"; lang: "zh-CN" | "en-US" } {
  const zhTitle = book.title.trim();
  const enTitle = book.englishTitle?.trim();
  if (mode === "en" && enTitle && enTitle !== zhTitle) {
    const end = /[.!?]$/.test(enTitle) ? "" : ".";
    return {
      text: `Next story: ${enTitle}${end}`,
      ttsMode: "en",
      lang: "en-US",
    };
  }
  const end = /[。！？!?]$/.test(zhTitle) ? "" : "。";
  return {
    text: `接下来播放下一本故事，${zhTitle}${end}`,
    ttsMode: "zh",
    lang: "zh-CN",
  };
}

export function startNextBookCountdown(onTick: (seconds: number) => void, onComplete: () => void): () => void {
  let seconds = NEXT_BOOK_COUNTDOWN_SECONDS;
  onTick(seconds);
  const timer = setInterval(() => {
    seconds -= 1;
    if (seconds === 0) {
      clearInterval(timer);
      onComplete();
    } else {
      onTick(seconds);
    }
  }, 1000);
  return () => clearInterval(timer);
}

export function nextSeriesBook<T extends { id: string }>(books: readonly T[], currentId: string): T | undefined {
  const index = books.findIndex(book => book.id === currentId);
  return index < 0 ? undefined : books[index + 1];
}

export function previousSeriesBook<T extends { id: string }>(books: readonly T[], currentId: string): T | undefined {
  const index = books.findIndex(book => book.id === currentId);
  return index > 0 ? books[index - 1] : undefined;
}

export function resolveNextSeriesBook<T extends { id: string }>(
  books: readonly T[],
  currentId: string,
  mode: PlaybackOrderMode,
  options?: {
    playedIds?: ReadonlySet<string>;
    random?: () => number;
    manual?: boolean;
  },
): T | undefined {
  const index = books.findIndex((book) => book.id === currentId);
  if (index < 0) return undefined;

  if (mode === "single" && !options?.manual) {
    return books[index];
  }

  if (books.length <= 1) {
    return undefined;
  }

  if (mode === "shuffle") {
    const others = books.filter((book) => book.id !== currentId);
    const unplayed = options?.playedIds
      ? others.filter((book) => !options.playedIds!.has(book.id))
      : others;
    const pool = unplayed.length > 0 ? unplayed : others;
    const rand = options?.random ?? Math.random;
    const raw = rand();
    const normalized = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0;
    return pool[Math.floor(normalized * pool.length)];
  }

  return books[(index + 1) % books.length];
}

export function resolvePreviousSeriesBook<T extends { id: string }>(
  books: readonly T[],
  currentId: string,
  mode: PlaybackOrderMode,
  options?: {
    historyIds?: readonly string[];
  },
): T | undefined {
  const index = books.findIndex((book) => book.id === currentId);
  if (index < 0 || books.length <= 1) return undefined;

  if (mode === "shuffle" && options?.historyIds?.length) {
    for (let i = options.historyIds.length - 1; i >= 0; i -= 1) {
      const candidateId = options.historyIds[i];
      if (candidateId === currentId) continue;
      const found = books.find((book) => book.id === candidateId);
      if (found) return found;
    }
  }

  return books[(index - 1 + books.length) % books.length];
}

export function parsePlaybackHandoff(raw: string | null, contentId: string, now = Date.now()): { id: string; language: BrowserNarrationMode } | null {
  try {
    const value = JSON.parse(raw || "null");
    if (!value || value.id !== contentId || typeof value.at !== "number" || now < value.at || now - value.at >= 60_000) return null;
    if (!["zh", "en", "zh-en"].includes(value.language)) return null;
    return value;
  } catch { return null; }
}
