import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GET as getLibraryCatalog } from "@/app/api/library/catalog/route";
import { getAllSeries, getPublishedBooks } from "@/lib/library";
import {
  createLibraryBookSummary,
  type LibraryBookSummary,
} from "@/lib/library/catalog";
import {
  formatLibraryLanguages,
  getLibraryBookCategoryLabel,
} from "@/lib/library/metadata";
import { getAllTopics, getTopicEnglishName } from "@/lib/library/topics";
import {
  buildLocaleCookieString,
  DEFAULT_LOCALE,
  formatLocalizedSavedStorySubtitle,
  formatLocalizedSleepTimerCompact,
  formatLocalizedSleepTimerStatus,
  getLocaleFromPathname,
  getLocalizedSleepTimerOptionLabel,
  isEnglishPathname,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  parseLocale,
  parseLocaleFromCookieString,
  persistLocale,
  readStoredLocale,
  resolveInitialLocale,
  translateLocale,
} from "@/lib/i18n/locale";
import { SLEEP_TIMER_OPTIONS, type SleepTimerState } from "@/lib/reader/sleep-timer";
import type { SavedStory } from "@/lib/repositories/story-repository";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

describe("ZH/EN locale parsing and pathname sync", () => {
  it("parses ZH and EN variants strictly and rejects unsupported 3rd languages", () => {
    expect(parseLocale("zh")).toBe("zh");
    expect(parseLocale("ZH-CN")).toBe("zh");
    expect(parseLocale("zh_Hans")).toBe("zh");
    expect(parseLocale(" en ")).toBe("en");
    expect(parseLocale("en-US")).toBe("en");
    expect(parseLocale("en_GB")).toBe("en");

    // ZH & EN only — no 3rd language
    expect(parseLocale("ja")).toBeNull();
    expect(parseLocale("fr-FR")).toBeNull();
    expect(parseLocale("es")).toBeNull();
    expect(parseLocale("ko")).toBeNull();
    expect(parseLocale("")).toBeNull();
    expect(parseLocale(null)).toBeNull();
    expect(parseLocale(undefined)).toBeNull();
    expect(parseLocale(123)).toBeNull();
  });

  it("detects /en and /en/* pathnames cleanly without false positives", () => {
    expect(isEnglishPathname("/en")).toBe(true);
    expect(isEnglishPathname("/en/")).toBe(true);
    expect(isEnglishPathname("/en/library")).toBe(true);
    expect(isEnglishPathname("/en/library/chengyu/book-1")).toBe(true);
    expect(isEnglishPathname("/en?mode=minimal#story-creation")).toBe(true);
    expect(getLocaleFromPathname("/en/about")).toBe("en");

    expect(isEnglishPathname("/")).toBe(false);
    expect(isEnglishPathname("/library")).toBe(false);
    expect(isEnglishPathname("/me/books")).toBe(false);
    expect(isEnglishPathname("/english")).toBe(false);
    expect(isEnglishPathname("/entry")).toBe(false);
    expect(getLocaleFromPathname("/me/books")).toBeNull();
    expect(getLocaleFromPathname(undefined)).toBeNull();
  });
});

describe("Locale cookie and storage persistence helpers", () => {
  it("builds and parses storybloom_locale cookies safely", () => {
    const cookie = buildLocaleCookieString("en");
    expect(cookie).toContain(`${LOCALE_COOKIE_NAME}=en`);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Lax");

    expect(parseLocaleFromCookieString(`theme=warm; ${LOCALE_COOKIE_NAME}=en; foo=bar`)).toBe("en");
    expect(parseLocaleFromCookieString(`${LOCALE_COOKIE_NAME}=zh`)).toBe("zh");
    expect(parseLocaleFromCookieString(`${LOCALE_COOKIE_NAME}=ja`)).toBeNull();
    expect(parseLocaleFromCookieString("other=1")).toBeNull();
    expect(parseLocaleFromCookieString("")).toBeNull();
  });

  it("persists to both localStorage and cookie, and reads with storage -> cookie fallback", () => {
    const storage = createMemoryStorage();
    let writtenCookie = "";

    persistLocale("en", {
      storage,
      writeCookie: (cookie) => {
        writtenCookie = cookie;
      },
    });

    expect(storage.dump()[LOCALE_STORAGE_KEY]).toBe("en");
    expect(writtenCookie).toContain(`${LOCALE_COOKIE_NAME}=en`);
    expect(readStoredLocale({ storage, cookieString: "" })).toBe("en");
    expect(readStoredLocale({ storage: null, cookieString: writtenCookie })).toBe("en");

    // Storage takes precedence when both exist
    const zhStorage = createMemoryStorage({ [LOCALE_STORAGE_KEY]: "zh" });
    expect(readStoredLocale({ storage: zhStorage, cookieString: `${LOCALE_COOKIE_NAME}=en` })).toBe("zh");

    // Graceful fallback when storage throws
    const brokenStorage = {
      getItem() {
        throw new Error("SecurityError");
      },
    };
    expect(
      readStoredLocale({ storage: brokenStorage, cookieString: `${LOCALE_COOKIE_NAME}=en` }),
    ).toBe("en");
  });

  it("resolves initial locale with /en pathname taking precedence over stored zh", () => {
    const zhStorage = createMemoryStorage({ [LOCALE_STORAGE_KEY]: "zh" });
    const enStorage = createMemoryStorage({ [LOCALE_STORAGE_KEY]: "en" });

    expect(resolveInitialLocale({ pathname: "/en/library", storage: zhStorage })).toBe("en");
    expect(resolveInitialLocale({ pathname: "/me/books", storage: enStorage })).toBe("en");
    expect(resolveInitialLocale({ pathname: "/me/books", storage: zhStorage })).toBe("zh");
    expect(resolveInitialLocale({ pathname: "/library", storage: null, cookieString: "" })).toBe(
      DEFAULT_LOCALE,
    );
  });
});

describe("translateLocale and localized UI formatters", () => {
  it("translates clean ZH and EN strings via translateLocale", () => {
    expect(translateLocale("zh", "绘本馆", "Library")).toBe("绘本馆");
    expect(translateLocale("en", "绘本馆", "Library")).toBe("Library");
  });

  it("formats sleep timer options and statuses cleanly in ZH and EN", () => {
    const book1 = SLEEP_TIMER_OPTIONS.find((item) => item.id === "book-1")!;
    const min30 = SLEEP_TIMER_OPTIONS.find((item) => item.id === "min-30")!;
    expect(getLocalizedSleepTimerOptionLabel(book1, "zh")).toBe("播完当前本");
    expect(getLocalizedSleepTimerOptionLabel(book1, "en")).toBe("After this book");
    expect(getLocalizedSleepTimerOptionLabel(min30, "en")).toBe("30 min");

    const booksState: SleepTimerState = {
      mode: "books",
      presetId: "book-2",
      endsAtMs: null,
      remainingMs: 0,
      remainingBooks: 2,
      fading: false,
      triggeredReason: null,
      triggeredAtMs: null,
    };
    expect(formatLocalizedSleepTimerCompact(booksState, "zh")).toBe("剩2本");
    expect(formatLocalizedSleepTimerCompact(booksState, "en")).toBe("2 left");
    expect(formatLocalizedSleepTimerStatus(booksState, "en")).toBe("Stops after 2 books");

    const durationState: SleepTimerState = {
      mode: "duration",
      presetId: "min-15",
      endsAtMs: Date.now() + 90_000,
      remainingMs: 90_000,
      remainingBooks: 0,
      fading: false,
      triggeredReason: null,
      triggeredAtMs: null,
    };
    expect(formatLocalizedSleepTimerCompact(durationState, "en")).toBe("1:30");
    expect(formatLocalizedSleepTimerStatus(durationState, "en")).toBe("Pauses gently in 1:30");
  });

  it("formats saved story subtitles in ZH and EN", () => {
    const story: SavedStory = {
      id: "story-1",
      clientStoryId: "story-1",
      status: "pending",
      createdAt: "2026-12-16T00:00:00Z",
      updatedAt: "2026-12-16T00:00:00Z",
      assetManifest: { version: 1, pages: [] },
      result: {
        storyId: "story-1",
        coverTitle: "小蜗牛的雨天",
        totalPages: 2,
        input: {
          childName: "Mia",
          theme: "custom",
          ageGroup: "4-5",
          style: "watercolor",
          language: "zh-en",
        },
        pages: [
          { page: 1, zhText: "第一页", enText: "Page 1", imagePrompt: "" },
          { page: 2, zhText: "第二页", enText: "Page 2", imagePrompt: "" },
        ],
      },
    };
    expect(formatLocalizedSavedStorySubtitle(story, "zh")).toBe("主角：Mia · 2 页 · 配图未完成");
    expect(formatLocalizedSavedStorySubtitle(story, "en")).toBe("Starring Mia · 2 pages · Art in progress");
  });
});

describe("Library English catalog coverage and single-toggle UI guard", () => {
  const CJK = /[\u3400-\u9fff]/;

  it("populates non-CJK enTitle, enSubtitle, enSeriesTitle, and enSubseriesTitle for 100% of published books across all 9 series", () => {
    const seriesList = getAllSeries();
    expect(seriesList).toHaveLength(9);
    expect(seriesList.map(series => series.id)).toContain("shanhaijing");

    let totalBooks = 0;
    for (const series of seriesList) {
      const books = getPublishedBooks(series.id);
      expect(books.length).toBeGreaterThan(0);
      for (const book of books) {
        totalBooks += 1;
        const summary = createLibraryBookSummary(series, book);
        expect(summary.enTitle.length).toBeGreaterThan(0);
        expect(CJK.test(summary.enTitle)).toBe(false);
        expect(summary.enSubtitle.length).toBeGreaterThan(0);
        expect(CJK.test(summary.enSubtitle)).toBe(false);
        expect(summary.enSeriesTitle.length).toBeGreaterThan(0);
        expect(CJK.test(summary.enSeriesTitle)).toBe(false);
        if (summary.subseries) {
          expect(summary.enSubseriesTitle).toBeTruthy();
          expect(CJK.test(summary.enSubseriesTitle!)).toBe(false);
        }
        expect(summary.searchText).toContain(summary.enTitle);
      }
    }
    expect(totalBooks).toBeGreaterThanOrEqual(390);
  });

  it("provides clean English names for 100% of library topics and metadata labels", () => {
    const topics = getAllTopics();
    expect(topics.length).toBeGreaterThan(0);
    for (const topic of topics) {
      const enName = getTopicEnglishName(topic.id, topic.name);
      expect(enName.length).toBeGreaterThan(0);
      expect(CJK.test(enName)).toBe(false);
    }

    expect(
      getLibraryBookCategoryLabel(
        {
          category: "idiom",
          ageRange: { min: 4, max: 8 },
          estimatedMinutes: 4,
          languages: ["zh", "en"],
          seriesId: "chengyu",
          seriesOrder: 1,
          personalizationEnabled: true,
          tags: ["成语"],
          featured: true,
          bedtimeSuitable: true,
        },
        "en",
      ),
    ).toBe("Idiom Story");
    expect(formatLibraryLanguages(["zh", "en"], "en")).toBe("ZH / EN");
    expect(formatLibraryLanguages(["zh", "en"], "zh")).toBe("中英双语");
  });

  it("exposes English fields from GET /api/library/catalog", async () => {
    const response = getLibraryCatalog();
    expect(response.status).toBe(200);
    const items = (await response.json()) as LibraryBookSummary[];
    expect(items.length).toBeGreaterThanOrEqual(390);
    for (const item of items.slice(0, 20)) {
      expect(item.enTitle).toBeTruthy();
      expect(CJK.test(item.enTitle)).toBe(false);
      expect(item.enSubtitle).toBeTruthy();
      expect(CJK.test(item.enSubtitle)).toBe(false);
      expect(item.enSeriesTitle).toBeTruthy();
      expect(CJK.test(item.enSeriesTitle)).toBe(false);
    }
  });

  it("keeps a single language control in LibraryCatalogExperience header and preserves the Book Agent search slot", () => {
    const source = readFileSync(
      path.join(process.cwd(), "src/components/library/LibraryCatalogExperience.tsx"),
      "utf8",
    );
    expect(source).toContain("<LocaleToggle");
    expect(source).toContain("styles.headerLocaleToggle");
    expect(source).not.toContain('href="/en/library"');
    expect(source).toContain('data-book-agent-slot="search"');
  });

  it("uses a 5-slot bottom nav with centered Book Finder orb, Moments, and Me without a language toggle", () => {
    const navSource = readFileSync(
      path.join(process.cwd(), "src/components/layout/FamilyPlatformNav.tsx"),
      "utf8",
    );
    expect(navSource).not.toContain('variant="nav"');
    expect(navSource).toContain('className="family-platform-nav-bot"');
    expect(navSource).toContain("BOOK_AGENT_OPEN_EVENT");
    expect(navSource).toContain('href: "/me"');
    expect(navSource).toContain('isEn ? "Moments" : "成长"');
    expect(navSource).toContain('href: "/me/settings"');
    expect(navSource).toContain('isEn ? "Me" : "我的"');
    expect(navSource).toContain("UserCircle");

    const globalsCss = readFileSync(
      path.join(process.cwd(), "src/app/globals.css"),
      "utf8",
    );
    expect(globalsCss).toContain("grid-template-columns: repeat(5, minmax(0, 1fr))");
    expect(globalsCss).toContain(".family-platform-nav-bot-orb");
  });

  it("mounts MyPreferencesHub with LocaleToggle and quick access links on /me/settings", () => {
    const settingsPage = readFileSync(
      path.join(process.cwd(), "src/app/me/settings/page.tsx"),
      "utf8",
    );
    expect(settingsPage).toContain("<MyPreferencesHub />");

    const hubSource = readFileSync(
      path.join(process.cwd(), "src/components/account/MyPreferencesHub.tsx"),
      "utf8",
    );
    expect(hubSource).toContain('<LocaleToggle variant="pill" />');
    expect(hubSource).toContain('href: "/me/books"');
    expect(hubSource).toContain('href: "/me/characters"');
    expect(hubSource).toContain('href: "/library/reading"');
    expect(hubSource).toContain('href: "/me/inspiration"');
    expect(hubSource).toContain('href: "/privacy"');
  });

  it("enables banner autoplay, horizontal swipe, and mobile dot pagination without arrows", () => {
    const spotlight = readFileSync(
      path.join(process.cwd(), "src/components/library/LibrarySpotlight.tsx"),
      "utf8",
    );
    expect(spotlight).toContain("AUTOPLAY_INTERVAL_MS = 6000");
    expect(spotlight).toContain("onPointerDown");
    expect(spotlight).toContain("onPointerMove");
    expect(spotlight).toContain("onDragStart");
    expect(spotlight).toContain("draggable={false}");
    expect(spotlight).toContain("onClickCapture");

    const libraryCss = readFileSync(
      path.join(process.cwd(), "src/components/library/LibraryHome.module.css"),
      "utf8",
    );
    expect(libraryCss).toContain("touch-action: pan-y");
    expect(libraryCss).not.toContain(".top nav .headerLocaleToggle { display: none; }");
    expect(libraryCss).toContain(".switcher .navArrow { display: none; }");
    expect(libraryCss).toContain(".switcher .dots { display: flex; }");
  });
});
