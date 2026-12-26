import {
  formatSleepTimerCompact,
  formatSleepTimerDuration,
  formatSleepTimerStatusText,
  type SleepTimerOption,
  type SleepTimerState,
} from "@/lib/reader/sleep-timer";
import type { SavedStory } from "@/lib/repositories/story-repository";

export type AppLocale = "zh" | "en";

export const DEFAULT_LOCALE: AppLocale = "zh";
export const LOCALE_COOKIE_NAME = "storybloom_locale";
export const LOCALE_STORAGE_KEY = "storybloom_locale";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function parseLocale(value: unknown): AppLocale | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "zh" || normalized.startsWith("zh-") || normalized.startsWith("zh_")) {
    return "zh";
  }
  if (normalized === "en" || normalized.startsWith("en-") || normalized.startsWith("en_")) {
    return "en";
  }
  return null;
}

export function isEnglishPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const cleanPath = pathname.split(/[?#]/, 1)[0].trim();
  const normalized = cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`;
  return normalized === "/en" || normalized.startsWith("/en/");
}

export function getLocaleFromPathname(
  pathname: string | null | undefined,
): AppLocale | null {
  return isEnglishPathname(pathname) ? "en" : null;
}

export function parseLocaleFromCookieString(
  cookieString: string | null | undefined,
): AppLocale | null {
  if (!cookieString) return null;
  const pairs = cookieString.split(";");
  for (const pair of pairs) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = pair.slice(0, separatorIndex).trim();
    if (key !== LOCALE_COOKIE_NAME) continue;
    const rawValue = pair.slice(separatorIndex + 1).trim();
    try {
      return parseLocale(decodeURIComponent(rawValue));
    } catch {
      return parseLocale(rawValue);
    }
  }
  return null;
}

export function buildLocaleCookieString(locale: AppLocale): string {
  return `${LOCALE_COOKIE_NAME}=${locale}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`;
}

function browserStorage() {
  try { return typeof window === "undefined" ? null : window.localStorage; }
  catch { return null; }
}

export function readStoredLocale(options?: {
  cookieString?: string | null;
  storage?: Pick<Storage, "getItem"> | null;
}): AppLocale | null {
  const storage =
    options?.storage !== undefined
      ? options.storage
      : browserStorage();

  if (storage) {
    try {
      const fromStorage = parseLocale(storage.getItem(LOCALE_STORAGE_KEY));
      if (fromStorage) return fromStorage;
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
  }

  const cookieString =
    options?.cookieString !== undefined
      ? options.cookieString
      : typeof document !== "undefined"
        ? document.cookie
        : null;

  return parseLocaleFromCookieString(cookieString);
}

export function persistLocale(
  locale: AppLocale,
  options?: {
    storage?: Pick<Storage, "setItem"> | null;
    writeCookie?: (cookie: string) => void;
  },
): void {
  const storage =
    options?.storage !== undefined
      ? options.storage
      : browserStorage();

  if (storage) {
    try {
      storage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Ignore storage write errors in private browsing or quota-full environments.
    }
  }

  const cookieString = buildLocaleCookieString(locale);
  if (options?.writeCookie) {
    options.writeCookie(cookieString);
    return;
  }

  if (typeof document !== "undefined") {
    try {
      document.cookie = cookieString;
    } catch {
      // Ignore cookie write failures in sandboxed frames.
    }
  }
}

export function resolveInitialLocale(options?: {
  pathname?: string | null;
  cookieString?: string | null;
  storage?: Pick<Storage, "getItem"> | null;
}): AppLocale {
  const fromPath = getLocaleFromPathname(options?.pathname);
  if (fromPath) return fromPath;
  return readStoredLocale(options) ?? DEFAULT_LOCALE;
}

export function translateLocale(
  locale: AppLocale,
  zh: string,
  en: string,
): string {
  return locale === "en" ? en : zh;
}

export function getLocalizedSleepTimerOptionLabel(
  option: SleepTimerOption,
  locale: AppLocale,
): string {
  if (locale !== "en") return option.label;
  if (option.mode === "books") {
    return (option.books ?? 1) <= 1
      ? "After this book"
      : `After ${option.books} books`;
  }
  return `${option.minutes ?? 15} min`;
}

export function formatLocalizedSleepTimerCompact(
  state: SleepTimerState,
  locale: AppLocale,
): string | null {
  if (locale !== "en") return formatSleepTimerCompact(state);
  if (state.mode === "duration") {
    return formatSleepTimerDuration(state.remainingMs);
  }
  if (state.mode === "books" && state.remainingBooks > 0) {
    return `${state.remainingBooks} left`;
  }
  return null;
}

export function formatLocalizedSleepTimerStatus(
  state: SleepTimerState,
  locale: AppLocale,
): string {
  if (locale !== "en") return formatSleepTimerStatusText(state);
  if (state.fading) {
    return "Fading out gently…";
  }
  if (state.mode === "duration") {
    return `Pauses gently in ${formatSleepTimerDuration(state.remainingMs)}`;
  }
  if (state.mode === "books") {
    return state.remainingBooks <= 1
      ? "Stops after this book"
      : `Stops after ${state.remainingBooks} books`;
  }
  return "Off";
}

export function formatLocalizedSavedStorySubtitle(
  story: SavedStory,
  locale: AppLocale,
): string {
  const parts: string[] = [];
  const protagonist = story.result.input?.childName?.trim();
  const pageCount = story.result.pages.length;

  if (locale === "en") {
    if (protagonist) {
      parts.push(`Starring ${protagonist}`);
    }
    parts.push(`${pageCount} ${pageCount === 1 ? "page" : "pages"}`);
    if (story.status !== "complete") {
      parts.push("Art in progress");
    }
    return parts.join(" · ");
  }

  if (protagonist) {
    parts.push(`主角：${protagonist}`);
  }
  parts.push(`${pageCount} 页`);
  if (story.status !== "complete") {
    parts.push("配图未完成");
  }
  return parts.join(" · ");
}
