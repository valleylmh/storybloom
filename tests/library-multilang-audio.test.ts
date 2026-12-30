import { afterEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_STUDIO_WORKER", "1");
  vi.stubEnv("NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL", "https://media.example.org");
});
import { getAllSeries, getBook, getPublishedBookCount, getSeriesBooks } from "@/lib/library";
import {
  computeLibraryBookAudioHash,
  expectedLocalLibraryAudioPath,
  getLibraryBilingualAudio,
  getLibraryBookAudio,
  getLibraryEnglishAudio,
  type LibraryMultilangAudioManifest,
} from "@/lib/library-book-audio";
import { libraryAssetUrl } from "@/lib/library-assets";
import {
  DEFAULT_FEATURED_AUDIO_LIMIT,
  getFeaturedAudioBooks,
  isFeaturedAudioBook,
  resolveLibraryAssetSeriesId,
} from "@/lib/library/featured-audio-books";
import { HOME_FEATURED_LIBRARY_BOOKS } from "@/lib/library/home-featured";
import {
  getBookAudioForMode,
  type SeriesPlaylistItem,
} from "@/lib/reader/continuous-playback";
import { SeriesAudioPlayer } from "@/lib/reader/series-audio-player";
import type { StoryPage } from "@/types";

function createFakeAudio() {
  const audio = {
    src: "",
    preload: "metadata",
    currentTime: 0,
    duration: 15,
    ended: false,
    paused: true,
    load: vi.fn(),
    pause: vi.fn(() => {
      audio.paused = true;
      audio.onpause?.();
    }),
    play: vi.fn(() => {
      audio.paused = false;
      audio.ended = false;
      audio.onplay?.();
      return Promise.resolve();
    }),
    onloadedmetadata: null as (() => void) | null,
    ontimeupdate: null as (() => void) | null,
    onplay: null as (() => void) | null,
    onpause: null as (() => void) | null,
    onended: null as (() => void) | null,
    onerror: null as (() => void) | null,
    oncanplay: null as (() => void) | null,
  };
  return audio;
}

function createPages(prefix: string): StoryPage[] {
  return [
    {
      page: 1,
      zhText: `${prefix}第一页中文。`,
      enText: `${prefix} page one in English.`,
      imageStatus: "complete",
    },
    {
      page: 2,
      zhText: `${prefix}第二页中文。`,
      enText: `${prefix} page two in English.`,
      imageStatus: "complete",
    },
    {
      page: 3,
      zhText: `${prefix}第三页中文。`,
      enText: `${prefix} page three in English.`,
      imageStatus: "complete",
    },
  ];
}

function createPlayerHarness(options: {
  hidden?: boolean;
  readyUrls?: Record<string, string>;
  fetchImpl?: typeof fetch;
} = {}) {
  const audio = createFakeAudio();
  const readyUrls = new Map(Object.entries(options.readyUrls ?? {}));
  const prefetchAnnouncement = vi.fn(async () => null);
  const prefetchNextBookBundle = vi.fn(async () => null);
  const updateMediaSession = vi.fn();
  const updateMediaSessionPosition = vi.fn();
  const clearMediaSession = vi.fn();
  const saveProgress = vi.fn(async () => undefined);

  const player = new SeriesAudioPlayer({
    getAudio: () => audio as unknown as HTMLAudioElement,
    isDocumentHidden: () => options.hidden ?? false,
    getReadyAnnouncementUrl: (book, mode) =>
      readyUrls.get(`${book.title}:${mode}`) ?? readyUrls.get(book.title) ?? null,
    prefetchAnnouncement,
    invalidateAnnouncement: vi.fn(),
    getPreparedNextBook: () => null,
    prefetchNextBookBundle,
    markPreparedBundleActive: vi.fn(),
    updateMediaSession:
      updateMediaSession as unknown as typeof import("@/lib/reader/shared-audio-element").updateMediaSession,
    updateMediaSessionPosition,
    clearMediaSession,
    getProgress: async () => null,
    saveProgress,
    fetchImpl: options.fetchImpl,
  });

  return {
    player,
    audio,
    prefetchAnnouncement,
    prefetchNextBookBundle,
    updateMediaSession,
    clearMediaSession,
    saveProgress,
  };
}

describe("featured multilingual audio book selection", () => {
  it("deterministically selects top 40 published books balanced across all series", () => {
    const first = getFeaturedAudioBooks();
    const second = getFeaturedAudioBooks({ limit: DEFAULT_FEATURED_AUDIO_LIMIT });

    expect(first).toHaveLength(40);
    expect(first.map((item) => item.contentKey)).toEqual(
      second.map((item) => item.contentKey),
    );
    expect(new Set(first.map((item) => item.contentKey)).size).toBe(40);

    // Homepage featured books always occupy the first slots.
    expect(first.slice(0, HOME_FEATURED_LIBRARY_BOOKS.length).map((b) => b.contentKey)).toEqual(
      HOME_FEATURED_LIBRARY_BOOKS.map((b) => `${b.seriesId}/${b.id}`),
    );

    const allSeriesIds = getAllSeries().map((series) => series.id).filter(id => getPublishedBookCount(id) > 0);
    const countsBySeries = new Map<string, number>();
    for (const item of first) {
      countsBySeries.set(item.seriesId, (countsBySeries.get(item.seriesId) ?? 0) + 1);
      expect(item.book.comingSoon).toBeFalsy();
      expect(item.enChars).toBeGreaterThan(0);
      expect(item.zhChars).toBeGreaterThan(0);
      expect(item.bilingualChars).toBe(item.zhChars + item.enChars);
    }
    const largestShare = Math.max(...countsBySeries.values());
    for (const seriesId of allSeriesIds) {
      const available = getPublishedBookCount(seriesId);
      expect(countsBySeries.get(seriesId)).toBeGreaterThanOrEqual(Math.min(available, largestShare - 1));
    }

    // `yanyu` books map asset paths to `chengyu` just like existing Chinese assets.
    const yanyuPick = first.find((item) => item.seriesId === "yanyu");
    expect(yanyuPick).toBeDefined();
    expect(yanyuPick!.assetSeriesId).toBe("chengyu");
    expect(resolveLibraryAssetSeriesId("yanyu", yanyuPick!.bookId)).toBe("chengyu");

    expect(isFeaturedAudioBook("chengyu", "shou-zhu-dai-tu")).toBe(true);
    expect(getFeaturedAudioBooks({ limit: 0 })).toEqual([]);
  });
});

describe("getLibraryBookAudio multilingual resolution and validation", () => {
  it("resolves verified local and remote englishAudio/bilingualAudio and rejects mismatched hashes or bad timings", () => {
    const book = getBook("chengyu", "shou-zhu-dai-tu")!;
    expect(book).toBeTruthy();

    const enHash = computeLibraryBookAudioHash(book.pages, "en");
    const bilingualHash = computeLibraryBookAudioHash(book.pages, "zh-en");
    const enLocalPath = expectedLocalLibraryAudioPath("chengyu", book.id, "en", enHash);
    const bilingualLocalPath = expectedLocalLibraryAudioPath(
      "chengyu",
      book.id,
      "zh-en",
      bilingualHash,
    );
    const pageStarts = book.pages.map((_, idx) => idx * 5);
    const duration = book.pages.length * 5 + 4;

    const syntheticManifest: LibraryMultilangAudioManifest = {
      version: 1,
      en: {
        [`chengyu/${book.id}`]: {
          url: enLocalPath,
          pageStarts,
          duration,
          contentHash: enHash,
          provider: "bailian",
          voice: "longanlufeng",
        },
      },
      "zh-en": {
        [`chengyu/${book.id}`]: {
          url: bilingualLocalPath,
          pageStarts,
          duration: duration * 1.8,
          contentHash: bilingualHash,
          provider: "edge",
        },
      },
    };

    const audioSet = getLibraryBookAudio("chengyu", book.id, book.pages, syntheticManifest);
    expect(audioSet.chineseAudio).toBeDefined();
    expect(audioSet.englishAudio).toEqual({
      url: libraryAssetUrl(enLocalPath),
      pageStarts,
      duration,
      contentHash: enHash,
    });
    expect(audioSet.bilingualAudio).toEqual({
      url: libraryAssetUrl(bilingualLocalPath),
      pageStarts,
      duration: duration * 1.8,
      contentHash: bilingualHash,
    });

    // Rejects changed English text for both `en` and `zh-en` while keeping `zh` unaffected.
    const editedEnPages = book.pages.map((page, index) =>
      index === 0 ? { ...page, enText: `${page.enText} (edited)` } : page,
    );
    expect(
      getLibraryEnglishAudio("chengyu", book.id, editedEnPages, syntheticManifest),
    ).toBeUndefined();
    expect(
      getLibraryBilingualAudio("chengyu", book.id, editedEnPages, syntheticManifest),
    ).toBeUndefined();

    // Rejects wrong local URL path or mismatched pageStarts length.
    const badManifest: LibraryMultilangAudioManifest = {
      version: 1,
      en: {
        [`chengyu/${book.id}`]: {
          url: `/library/chengyu/${book.id}/wrong-name.mp3`,
          pageStarts,
          duration,
          contentHash: enHash,
        },
      },
      "zh-en": {
        [`chengyu/${book.id}`]: {
          url: bilingualLocalPath,
          pageStarts: pageStarts.slice(1),
          duration,
          contentHash: bilingualHash,
        },
      },
    };
    expect(
      getLibraryEnglishAudio("chengyu", book.id, book.pages, badManifest),
    ).toBeUndefined();
    expect(
      getLibraryBilingualAudio("chengyu", book.id, book.pages, badManifest),
    ).toBeUndefined();

    // Accepts valid HTTPS public URLs as well (e.g. CDN / Supabase public bucket).
    const httpsManifest: LibraryMultilangAudioManifest = {
      version: 1,
      en: {
        [`chengyu/${book.id}`]: {
          url: `https://cdn.example.com/library/chengyu/${book.id}/en-${enHash.slice(0, 16)}.mp3`,
          pageStarts,
          duration,
          contentHash: enHash,
        },
      },
      "zh-en": {},
    };
    expect(
      getLibraryEnglishAudio("chengyu", book.id, book.pages, httpsManifest)?.url,
    ).toBe(`https://cdn.example.com/library/chengyu/${book.id}/en-${enHash.slice(0, 16)}.mp3`);

    // Maps `yanyu` series books to `chengyu/<bookId>` manifest keys cleanly.
    const yanyuBook = getSeriesBooks("yanyu").find((item) => !item.comingSoon)!;
    const yanyuEnHash = computeLibraryBookAudioHash(yanyuBook.pages, "en");
    const yanyuEnPath = expectedLocalLibraryAudioPath(
      "chengyu",
      yanyuBook.id,
      "en",
      yanyuEnHash,
    );
    const yanyuManifest: LibraryMultilangAudioManifest = {
      version: 1,
      en: {
        [`chengyu/${yanyuBook.id}`]: {
          url: yanyuEnPath,
          pageStarts: yanyuBook.pages.map((_, idx) => idx * 4),
          duration: yanyuBook.pages.length * 4 + 3,
          contentHash: yanyuEnHash,
        },
      },
      "zh-en": {},
    };
    expect(
      getLibraryEnglishAudio("yanyu", yanyuBook.id, yanyuBook.pages, yanyuManifest)?.url,
    ).toBe(libraryAssetUrl(yanyuEnPath));
  });
});

describe("SeriesAudioPlayer tiered multilingual whole-book playback and fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const featuredBook1: SeriesPlaylistItem = {
    id: "chengyu/book-1",
    title: "守株待兔",
    englishTitle: "Waiting by the Stump",
    href: "/library/chengyu/book-1",
    chineseAudio: {
      url: "https://cdn.example.com/book-1-zh.mp3",
      pageStarts: [0, 5, 10],
      duration: 15,
      contentHash: "zh-1",
    },
    englishAudio: {
      url: "https://cdn.example.com/book-1-en.mp3",
      pageStarts: [0, 6, 12],
      duration: 18,
      contentHash: "en-1",
    },
    bilingualAudio: {
      url: "https://cdn.example.com/book-1-zh-en.mp3",
      pageStarts: [0, 10, 20],
      duration: 30,
      contentHash: "zhen-1",
    },
    pages: createPages("第一本"),
    storyKey: "library-chengyu-book-1",
  };

  const featuredBook2: SeriesPlaylistItem = {
    id: "chengyu/book-2",
    title: "狐假虎威",
    englishTitle: "The Fox Borrowing the Tiger's Might",
    href: "/library/chengyu/book-2",
    chineseAudio: {
      url: "https://cdn.example.com/book-2-zh.mp3",
      pageStarts: [0, 5, 10],
      duration: 15,
      contentHash: "zh-2",
    },
    englishAudio: {
      url: "https://cdn.example.com/book-2-en.mp3",
      pageStarts: [0, 7, 14],
      duration: 21,
      contentHash: "en-2",
    },
    bilingualAudio: {
      url: "https://cdn.example.com/book-2-zh-en.mp3",
      pageStarts: [0, 11, 22],
      duration: 33,
      contentHash: "zhen-2",
    },
    pages: createPages("第二本"),
    storyKey: "library-chengyu-book-2",
  };

  const longTailBook3: SeriesPlaylistItem = {
    id: "chengyu/book-3",
    title: "画蛇添足",
    englishTitle: "Drawing Legs on a Snake",
    href: "/library/chengyu/book-3",
    chineseAudio: {
      url: "https://cdn.example.com/book-3-zh.mp3",
      pageStarts: [0, 5, 10],
      duration: 15,
      contentHash: "zh-3",
    },
    // No englishAudio or bilingualAudio (long-tail book).
    pages: createPages("第三本"),
    storyKey: "library-chengyu-book-3",
  };

  it("plays whole-book englishAudio via BookAudioTransport with instant seek and lock-screen continuous play without calling /api/audio", async () => {
    const fetchMock = vi.fn();
    const { player, audio, prefetchAnnouncement, prefetchNextBookBundle, saveProgress } =
      createPlayerHarness({
        hidden: true,
        readyUrls: {
          "狐假虎威:en": "https://cdn.example.com/announce-en-2.mp3",
        },
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

    expect(getBookAudioForMode(featuredBook1, "en")).toEqual(featuredBook1.englishAudio);
    expect(getBookAudioForMode(featuredBook1, "zh-en")).toEqual(featuredBook1.bilingualAudio);
    expect(getBookAudioForMode(longTailBook3, "en")).toBeUndefined();

    const started = player.startBook({
      book: featuredBook1,
      playlist: [featuredBook1, featuredBook2, longTailBook3],
      seriesTitle: "成语故事",
      mode: "en",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    expect(started).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(audio.src).toBe("https://cdn.example.com/book-1-en.mp3");
    expect(player.getState()).toMatchObject({
      bookId: featuredBook1.id,
      languageMode: "en",
      phase: "playing",
      pageIndex: 0,
      totalPages: 3,
      message: "英文连续朗读 · 已准备好",
    });
    expect(prefetchAnnouncement).toHaveBeenCalledWith(featuredBook2, "en");
    // Must not bundle Chinese-only next-book MP3 while in English mode.
    expect(prefetchNextBookBundle).not.toHaveBeenCalled();

    // Instant seek to page 2 without fetching /api/audio or reloading audio element.
    audio.onloadedmetadata?.();
    expect(player.selectPage(2)).toBe(true);
    expect(audio.currentTime).toBe(12);
    expect(audio.load).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    // Book 1 finishes while locked -> English announcement plays -> chains into Book 2's whole-book englishAudio.
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("https://cdn.example.com/announce-en-2.mp3");
    expect(player.getState()).toMatchObject({
      phase: "announcing",
      announcementMode: "en",
      announcementText: "Next story: The Fox Borrowing the Tiger's Might.",
      pendingTarget: featuredBook2,
    });

    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("https://cdn.example.com/book-2-en.mp3");
    expect(player.getState()).toMatchObject({
      bookId: featuredBook2.id,
      languageMode: "en",
      phase: "playing",
      pageIndex: 0,
    });

    await vi.waitFor(() => {
      expect(saveProgress).toHaveBeenCalledWith(
        expect.objectContaining({
          contentId: featuredBook1.id,
          languageMode: "en",
          progressPercent: 100,
        }),
      );
    });
  });

  it("plays whole-book bilingualAudio in zh-en mode and transparently upgrades startPerPageBook when no family voice is active", () => {
    const fetchMock = vi.fn();
    const { player, audio } = createPlayerHarness({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const started = player.startPerPageBook({
      book: featuredBook1,
      pages: featuredBook1.pages!,
      storyKey: featuredBook1.storyKey!,
      mode: "zh-en",
      playlist: [featuredBook1, featuredBook2],
      pageIndex: 1,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
      voiceConfig: null,
    });

    expect(started).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(audio.src).toBe("https://cdn.example.com/book-1-zh-en.mp3");
    expect(player.getState()).toMatchObject({
      bookId: featuredBook1.id,
      languageMode: "zh-en",
      phase: "playing",
      pageIndex: 1,
      totalPages: 3,
      message: "中英双语连续朗读 · 已准备好",
    });

    // Seek directly to page 0 via BookAudioTransport.
    audio.onloadedmetadata?.();
    expect(player.selectPage(0)).toBe(true);
    expect(audio.currentTime).toBe(0);
  });

  it("falls back seamlessly to per-page /api/audio when whole-book en/zh-en audio is absent or when a family voice is active", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push(payload);
      return new Response(
        JSON.stringify({
          audioUrl: `data:audio/mpeg;base64,${Buffer.from(String(payload.text || "tts")).toString("base64")}`,
          model: payload.familyCharacterId ? "mimo-v2.5-tts-voiceclone" : "mimo-v2.5-tts",
          format: "mp3",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const { player, audio } = createPlayerHarness({
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // 1. Long-tail book without englishAudio: startBook returns false; startPerPageBook falls back to /api/audio.
    expect(
      player.startBook({
        book: longTailBook3,
        playlist: [longTailBook3],
        mode: "en",
        pageIndex: 0,
        resumeFromMs: 0,
        autoAdvance: true,
        continuousPlayback: false,
      }),
    ).toBe(false);

    expect(
      player.startPerPageBook({
        book: longTailBook3,
        pages: longTailBook3.pages!,
        storyKey: longTailBook3.storyKey!,
        mode: "en",
        playlist: [longTailBook3],
        pageIndex: 0,
        resumeFromMs: 0,
        autoAdvance: true,
        continuousPlayback: false,
      }),
    ).toBe(true);

    await vi.waitFor(() => {
      expect(player.getState().phase).toBe("playing");
    });
    expect(player.getState()).toMatchObject({
      bookId: longTailBook3.id,
      languageMode: "en",
      phase: "playing",
    });
    expect(requests[0].mode).toBe("en");
    expect(requests[0]).not.toHaveProperty("model");
    expect(audio.src.startsWith("data:audio/mpeg;base64,")).toBe(true);

    // 2. Featured book WITH englishAudio, but family voice is active -> MUST use per-page family voice, NOT whole-book englishAudio.
    requests.length = 0;
    player.startPerPageBook({
      book: featuredBook1,
      pages: featuredBook1.pages!,
      storyKey: featuredBook1.storyKey!,
      mode: "en",
      playlist: [featuredBook1],
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: false,
      voiceConfig: {
        familyCharacterId: "22222222-2222-4222-8222-222222222222",
        accessToken: "family-token",
        label: "妈妈的声音",
      },
    });

    await vi.waitFor(() => {
      expect(player.getState().phase).toBe("playing");
      expect(player.getState().voiceLabel).toBe("妈妈的声音");
    });
    expect(requests[0].familyCharacterId).toBe("22222222-2222-4222-8222-222222222222");
    expect(audio.src).not.toBe(featuredBook1.englishAudio!.url);

    // 3. Clearing family voice retries using the pre-generated whole-book englishAudio!
    expect(player.clearFamilyVoiceAndRetry()).toBe(true);
    expect(audio.src).toBe(featuredBook1.englishAudio!.url);
    expect(player.getState()).toMatchObject({
      bookId: featuredBook1.id,
      languageMode: "en",
      familyCharacterId: null,
      phase: "playing",
    });
  });

  it("chains from a featured whole-book en book into a long-tail book via per-page fallback or route handoff", async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          audioUrl: `data:audio/mpeg;base64,${Buffer.from(String(payload.text || "tts")).toString("base64")}`,
          model: "qwen-audio-3.0-tts-plus",
          format: "mp3",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const { player, audio } = createPlayerHarness({
      hidden: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Playlist: featuredBook1 (has englishAudio) -> longTailBook3 (no englishAudio, has pages).
    player.startBook({
      book: featuredBook1,
      playlist: [featuredBook1, longTailBook3],
      mode: "en",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });
    expect(audio.src).toBe(featuredBook1.englishAudio!.url);

    audio.ended = true;
    audio.onended?.();
    await vi.waitFor(() => {
      expect(player.getState().bookId).toBe(longTailBook3.id);
      expect(player.getState().phase).toBe("playing");
    });
    expect(player.getState().languageMode).toBe("en");
    expect(audio.src.startsWith("data:audio/mpeg;base64,")).toBe(true);

    // When next long-tail book has neither englishAudio nor inline pages, invokes onBookFinished route handoff.
    const longTailRouteOnly: SeriesPlaylistItem = {
      id: "chengyu/book-4",
      title: "拔苗助长",
      href: "/library/chengyu/book-4",
      chineseAudio: {
        url: "https://cdn.example.com/book-4-zh.mp3",
        pageStarts: [0, 5],
        duration: 10,
        contentHash: "zh-4",
      },
    };
    const onBookFinished = vi.fn(() => true);
    player.claimBook(featuredBook1.id);
    player.startBook({
      book: featuredBook1,
      playlist: [featuredBook1, longTailRouteOnly],
      mode: "en",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
      onBookFinished,
    });
    audio.ended = true;
    audio.onended?.();
    expect(onBookFinished).toHaveBeenCalledTimes(1);
    // Must not silently switch to book-4's Chinese audio.
    expect(audio.src).not.toBe(longTailRouteOnly.chineseAudio!.url);
  });
});
