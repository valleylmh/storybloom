import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeriesPlaylistItem } from "@/lib/reader/continuous-playback";
import { concatenateMp3WithPause, parseMp3Stream } from "@/lib/reader/mp3-concat";
import {
  getReadyAnnouncementUrl,
  invalidateAnnouncementAudio,
  prefetchAnnouncementAudio,
  resetAnnouncementMemoryCache,
} from "@/lib/reader/next-book-announcement";
import {
  getPreparedNextBookAudio,
  prefetchNextBookAudioBundle,
  resetPreparedNextBookBundles,
  type PreparedNextBookAudio,
} from "@/lib/reader/next-book-bundle";
import {
  isLibraryBookDetailPath,
  SeriesAudioPlayer,
  STORYBLOOM_MINI_PLAYER_STORAGE_KEY,
  shouldShowMiniAudioPlayer,
} from "@/lib/reader/series-audio-player";
import type { MediaSessionHandlers } from "@/lib/reader/shared-audio-element";

function createBook(id: string, title: string, url: string): SeriesPlaylistItem {
  return {
    id,
    title,
    href: `/library/chengyu/${id.split("/")[1]}`,
    cover: `/library/chengyu/${id.split("/")[1]}/cover.webp`,
    chineseAudio: {
      url,
      pageStarts: [0, 5, 10],
      duration: 15,
      contentHash: `hash-${id}`,
    },
  };
}

function createFakeAudio() {
  const audio = {
    src: "",
    preload: "metadata",
    currentTime: 0,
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
  };
  return audio;
}

describe("next-book announcement cache and prefetcher", () => {
  afterEach(() => {
    resetAnnouncementMemoryCache();
    vi.restoreAllMocks();
  });

  it("prefetches once, caches synchronously in memory, and evicts expired or invalidated URLs", async () => {
    const futureExpiry = new Date(Date.now() + 3_600_000).toISOString();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          audioUrl: "https://cdn.example.com/announce-2.mp3",
          model: "qwen-audio-3.0-tts-plus",
          voice: "longanlingxin",
          signedUrlExpiresAt: futureExpiry,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const book = { title: "狐假虎威" };

    expect(getReadyAnnouncementUrl(book, "zh")).toBeNull();
    const [first, second] = await Promise.all([
      prefetchAnnouncementAudio(book, "zh", { fetchImpl: fetchMock as unknown as typeof fetch }),
      prefetchAnnouncementAudio(book, "zh", { fetchImpl: fetchMock as unknown as typeof fetch }),
    ]);

    expect(first).toBe("https://cdn.example.com/announce-2.mp3");
    expect(second).toBe("https://cdn.example.com/announce-2.mp3");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getReadyAnnouncementUrl(book, "zh")).toBe("https://cdn.example.com/announce-2.mp3");

    invalidateAnnouncementAudio(book, "zh");
    expect(getReadyAnnouncementUrl(book, "zh")).toBeNull();
  });

  it("treats nearly-expired signed announcement URLs as unusable and returns null on network error", async () => {
    const expiredSoon = new Date(Date.now() + 10_000).toISOString();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          audioUrl: "https://cdn.example.com/expiring.mp3",
          signedUrlExpiresAt: expiredSoon,
        }),
        { status: 200 },
      ),
    );
    const book = { title: "画蛇添足" };
    await prefetchAnnouncementAudio(book, "zh", { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(getReadyAnnouncementUrl(book, "zh")).toBeNull();

    const failingFetch = vi.fn(async () => new Response("error", { status: 503 }));
    expect(
      await prefetchAnnouncementAudio({ title: "拔苗助长" }, "zh", {
        fetchImpl: failingFetch as unknown as typeof fetch,
      }),
    ).toBeNull();
  });
});

describe("SeriesAudioPlayer continuous screen-off playback and voice prompts", () => {
  const book1 = createBook("chengyu/book-1", "守株待兔", "https://cdn.example.com/book-1.mp3");
  const book2 = createBook("chengyu/book-2", "狐假虎威", "https://cdn.example.com/book-2.mp3");
  const book3 = createBook("chengyu/book-3", "画蛇添足", "https://cdn.example.com/book-3.mp3");
  const playlist = [book1, book2, book3];

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup(options: {
    hidden?: boolean;
    readyUrls?: Record<string, string>;
    preparedBundles?: Record<string, PreparedNextBookAudio>;
    fetchImpl?: typeof fetch;
    announcementWatchdogMs?: number;
  } = {}) {
    let hidden = options.hidden ?? false;
    const readyUrls = new Map(Object.entries(options.readyUrls ?? {}));
    const preparedBundles = new Map(Object.entries(options.preparedBundles ?? {}));
    const audio = createFakeAudio();
    const prefetchAnnouncement = vi.fn(async () => null);
    const prefetchNextBookBundle = vi.fn(async () => null);
    const markPreparedBundleActive = vi.fn();
    const invalidateAnnouncement = vi.fn((book: { title: string }) => {
      readyUrls.delete(book.title);
    });
    let latestHandlers: MediaSessionHandlers = {};
    const updateMediaSession = vi.fn((input: { handlers?: MediaSessionHandlers }) => {
      if (input.handlers) {
        latestHandlers = { ...latestHandlers, ...input.handlers };
      }
    });
    const updateMediaSessionPosition = vi.fn();
    const clearMediaSession = vi.fn();
    const getProgress = vi.fn(async () => null);
    const saveProgress = vi.fn(async () => undefined);

    const player = new SeriesAudioPlayer({
      getAudio: () => audio as unknown as HTMLAudioElement,
      isDocumentHidden: () => hidden,
      getReadyAnnouncementUrl: (book) => readyUrls.get(book.title) ?? null,
      prefetchAnnouncement,
      invalidateAnnouncement,
      getPreparedNextBook: (book) => preparedBundles.get(book.id) ?? null,
      prefetchNextBookBundle,
      markPreparedBundleActive,
      updateMediaSession: updateMediaSession as unknown as typeof import("@/lib/reader/shared-audio-element").updateMediaSession,
      updateMediaSessionPosition,
      clearMediaSession,
      getProgress,
      saveProgress,
      fetchImpl: options.fetchImpl,
      announcementWatchdogMs: options.announcementWatchdogMs ?? 6_000,
    });

    return {
      player,
      audio,
      setHidden: (value: boolean) => {
        hidden = value;
      },
      readyUrls,
      prefetchAnnouncement,
      prefetchNextBookBundle,
      markPreparedBundleActive,
      invalidateAnnouncement,
      updateMediaSession,
      clearMediaSession,
      saveProgress,
      getHandlers: () => latestHandlers,
    };
  }

  it("chains synchronously through spoken prompts across multiple books while screen is locked", async () => {
    const { player, audio, prefetchAnnouncement, updateMediaSession, clearMediaSession, saveProgress } = setup({
      hidden: true,
      readyUrls: {
        "狐假虎威": "https://cdn.example.com/prompt-2.mp3",
        "画蛇添足": "https://cdn.example.com/prompt-3.mp3",
      },
    });

    player.claimBook(book1.id);
    player.startBook({
      book: book1,
      playlist,
      seriesTitle: "成语故事",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    expect(audio.src).toBe(book1.chineseAudio!.url);
    expect(player.getState().phase).toBe("playing");
    expect(prefetchAnnouncement).toHaveBeenCalledWith(book2, "zh");

    // Book 1 finishes while locked -> speaks Book 2 prompt synchronously without pausing.
    audio.ended = true;
    audio.onended?.();

    expect(audio.pause).not.toHaveBeenCalled();
    expect(audio.src).toBe("https://cdn.example.com/prompt-2.mp3");
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "announcing",
      announcementPlaying: true,
      announcementText: "接下来播放下一本故事，狐假虎威。",
      pendingTarget: book2,
    });
    expect(updateMediaSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "即将播放：狐假虎威", playbackState: "playing" }),
    );

    // Announcement ends -> synchronously plays Book 2 on the same audio element & prefetches Book 3.
    audio.ended = true;
    audio.onended?.();

    expect(audio.pause).not.toHaveBeenCalled();
    expect(audio.src).toBe(book2.chineseAudio!.url);
    expect(player.getState()).toMatchObject({
      bookId: book2.id,
      phase: "playing",
      pageIndex: 0,
      pendingTarget: null,
    });
    expect(prefetchAnnouncement).toHaveBeenCalledWith(book3, "zh");

    // Book 2 finishes while still locked -> speaks Book 3 prompt -> plays Book 3.
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("https://cdn.example.com/prompt-3.mp3");
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe(book3.chineseAudio!.url);
    expect(player.getState().bookId).toBe(book3.id);

    // Book 3 (last book) finishes in default list-loop mode -> wraps cleanly back to Book 1.
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe(book1.chineseAudio!.url);
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "playing",
      pendingTarget: null,
    });

    // Disabling continuous playback stops cleanly at book end.
    player.setContinuousPlayback(false);
    audio.ended = true;
    audio.onended?.();
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "ended",
      pendingTarget: null,
    });
    expect(clearMediaSession).toHaveBeenCalled();

    await vi.waitFor(() => {
      expect(saveProgress).toHaveBeenCalledWith(
        expect.objectContaining({ contentId: book1.id, progressPercent: 100 }),
      );
      expect(saveProgress).toHaveBeenCalledWith(
        expect.objectContaining({ contentId: book2.id, progressPercent: 100 }),
      );
      expect(saveProgress).toHaveBeenCalledWith(
        expect.objectContaining({ contentId: book3.id, progressPercent: 100 }),
      );
    });
  });

  it("chains straight into the next book while locked when announcement audio is not ready", () => {
    const { player, audio } = setup({ hidden: true, readyUrls: {} });
    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    audio.ended = true;
    audio.onended?.();

    expect(audio.pause).not.toHaveBeenCalled();
    expect(audio.src).toBe(book2.chineseAudio!.url);
    expect(player.getState()).toMatchObject({
      bookId: book2.id,
      phase: "playing",
      pageIndex: 0,
    });
  });

  it("recovers from announcement audio errors and watchdog timeouts by continuing to the next book", () => {
    vi.useFakeTimers();
    const { player, audio, invalidateAnnouncement } = setup({
      hidden: false,
      readyUrls: {
        "狐假虎威": "https://cdn.example.com/broken-prompt.mp3",
        "画蛇添足": "https://cdn.example.com/stalled-prompt.mp3",
      },
      announcementWatchdogMs: 5_000,
    });

    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    // Book 1 ends -> announcement errors -> invalidates & immediately plays Book 2.
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("https://cdn.example.com/broken-prompt.mp3");
    audio.onerror?.();
    expect(invalidateAnnouncement).toHaveBeenCalledWith(book2, "zh");
    expect(audio.src).toBe(book2.chineseAudio!.url);
    expect(player.getState().bookId).toBe(book2.id);

    // Book 2 ends -> announcement hangs without firing onplay -> watchdog advances to Book 3.
    audio.play.mockImplementationOnce(() => Promise.resolve());
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("https://cdn.example.com/stalled-prompt.mp3");
    vi.advanceTimersByTime(5_000);
    expect(audio.src).toBe(book3.chineseAudio!.url);
    expect(player.getState().bookId).toBe(book3.id);
  });

  it("supports foreground immediate skip, cancel continuous playback, and stops in bedtime mode", () => {
    const { player, audio } = setup({
      hidden: false,
      readyUrls: {
        "狐假虎威": "https://cdn.example.com/prompt-2.mp3",
        "画蛇添足": "https://cdn.example.com/prompt-3.mp3",
      },
    });

    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    // Book 1 ends -> user clicks "立即播放" mid-announcement.
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().phase).toBe("announcing");
    expect(player.playPendingTargetNow()).toBe(true);
    expect(player.getState().bookId).toBe(book2.id);
    expect(audio.src).toBe(book2.chineseAudio!.url);

    // Book 2 ends -> user clicks "取消连播" mid-announcement.
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().phase).toBe("announcing");
    player.cancelPendingTarget();
    expect(player.getState()).toMatchObject({
      phase: "ended",
      continuousPlayback: false,
      pendingTarget: null,
      announcementPlaying: false,
    });

    // Bedtime mode (continuousPlayback: false) stops at end of Book 1 without announcing.
    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: false,
    });
    audio.ended = true;
    audio.onended?.();
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "ended",
      pendingTarget: null,
    });
  });

  it("keeps playing, paused, and ended states across Back navigation and supports playlist selection", () => {
    const { player, audio, prefetchAnnouncement } = setup({ hidden: false });

    player.claimBook(book1.id);
    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: false,
    });

    // Playlist is exposed in player state for the mini player drawer.
    expect(player.getState().playlist).toHaveLength(3);

    // Enabling continuous playback from the mini player drawer prefetches the next announcement.
    player.setContinuousPlayback(true);
    expect(player.getState().continuousPlayback).toBe(true);
    expect(prefetchAnnouncement).toHaveBeenCalledWith(book2, "zh");

    // User presses Back to /library/chengyu -> Book 1 detail unmounts, playback keeps running for mini player!
    player.releaseBook(book1.id);
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "playing",
      hasPreviousBook: true,
      hasNextBook: true,
    });

    // User picks Book 3 directly from the mini player playlist -> plays immediately!
    expect(player.playPlaylistBook(book3.id)).toBe(true);
    expect(audio.src).toBe(book3.chineseAudio!.url);
    expect(player.getState()).toMatchObject({
      bookId: book3.id,
      phase: "playing",
      hasPreviousBook: true,
      hasNextBook: true,
    });

    // User pauses Book 3 -> clicking Book 3 again in playlist resumes it.
    player.pause();
    expect(player.getState().phase).toBe("paused");
    expect(player.playPlaylistBook(book3.id)).toBe(true);
    expect(player.getState().phase).toBe("playing");

    // User opens Book 2 to browse without pressing Play -> Book 3 stays playing in the mini player!
    player.claimBook(book2.id);
    expect(player.getState()).toMatchObject({
      bookId: book3.id,
      phase: "playing",
    });

    // With continuous playback off, Book 3 finishes cleanly -> ended state stays visible in the mini player/bubble.
    player.setContinuousPlayback(false);
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().phase).toBe("ended");
    player.releaseBook(book3.id);
    expect(player.getState()).toMatchObject({
      bookId: book3.id,
      phase: "ended",
    });

    // Picking ended Book 3 in playlist replays it from page 0.
    expect(player.playPlaylistBook(book3.id)).toBe(true);
    expect(player.getState()).toMatchObject({
      bookId: book3.id,
      phase: "playing",
      pageIndex: 0,
    });

    // User closes the mini player -> playback stops cleanly.
    player.stop();
    expect(player.getState().phase).toBe("idle");
    expect(audio.pause).toHaveBeenCalled();
  });

  it("prefers the matching whole-book MP3 without requesting page synthesis", () => {
    const fetchImpl = vi.fn();
    const { player, audio } = setup({ fetchImpl });
    expect(player.startPerPageBook({
      book: book1, playlist: [book1], storyKey: book1.id, mode: "zh",
      pages: [{ page: 1, zhText: "第一页", imageStatus: "complete" }],
      pageIndex: 0, resumeFromMs: 0, autoAdvance: true, continuousPlayback: false,
    })).toBe(true);
    expect(audio.src).toBe(book1.chineseAudio?.url);
    expect(fetchImpl).not.toHaveBeenCalled();
    player.stop();
  });

  it("keeps per-page English/bilingual library playback running across Back navigation", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body || "{}")) as { text?: string };
      return new Response(
        JSON.stringify({
          audioUrl: `data:audio/mpeg;base64,${Buffer.from(payload.text || "page").toString("base64")}`,
          model: "qwen-audio-3.0-tts-plus",
          voice: "longanlufeng",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const { player, audio } = setup({
      hidden: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const pages = [
      { page: 1, zhText: "第一页", enText: "Page one.", imageStatus: "complete" as const },
      { page: 2, zhText: "第二页", enText: "Page two.", imageStatus: "complete" as const },
    ];

    player.claimBook(book1.id);
    player.startPerPageBook({
      book: book1,
      pages,
      storyKey: "library-chengyu-book-1",
      mode: "en",
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    await vi.waitFor(() => {
      expect(player.getState()).toMatchObject({
        bookId: book1.id,
        languageMode: "en",
        pageIndex: 0,
        totalPages: 2,
        phase: "playing",
      });
    });

    // User presses Back while English page 1 is playing -> keeps playing and auto-advances to page 2!
    player.releaseBook(book1.id);
    expect(player.getState().phase).toBe("playing");

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    audio.ended = true;
    audio.onended?.();
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      pageIndex: 1,
      phase: "playing",
    });

    // Page 2 ends -> completes cleanly and supports replay from mini player.
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().phase).toBe("ended");
    expect(player.replayCurrentBook(0, 0)).toBe(true);
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      pageIndex: 0,
      phase: "playing",
    });
  });

  it("shows the bottom mini player on other routes and hides it on the playing book detail page", () => {
    const active = {
      phase: "playing" as const,
      bookId: book1.id,
      bookHref: "/library/chengyu/book-1",
      handoffOnly: false,
    };

    expect(shouldShowMiniAudioPlayer(active, "/library/chengyu")).toBe(true);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "paused" }, "/library/chengyu")).toBe(true);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "ended" }, "/library/chengyu")).toBe(true);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "announcing" }, "/library/chengyu")).toBe(true);
    expect(shouldShowMiniAudioPlayer(active, "/library")).toBe(true);
    expect(shouldShowMiniAudioPlayer(active, "/")).toBe(true);
    expect(shouldShowMiniAudioPlayer(active, "/library/chengyu/book-2")).toBe(true);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "paused" }, "/library/chengyu/book-2")).toBe(false);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "ended" }, "/library/chengyu/book-2")).toBe(false);
    expect(shouldShowMiniAudioPlayer(active, "/library/chengyu/book-1")).toBe(false);
    expect(shouldShowMiniAudioPlayer(active, "/library/chengyu/book-1/")).toBe(false);
    expect(shouldShowMiniAudioPlayer(active, "/login")).toBe(false);
    expect(shouldShowMiniAudioPlayer(active, "/auth/callback")).toBe(false);
    expect(shouldShowMiniAudioPlayer({ ...active, phase: "idle" }, "/library")).toBe(false);
    expect(shouldShowMiniAudioPlayer({ ...active, bookHref: "" }, "/library")).toBe(false);
  });

  it("handles lock-screen MediaSession next/previous track controls and en/zh-en handoff announcements", () => {
    const { player, audio, getHandlers } = setup({ hidden: true });

    player.claimBook(book1.id);
    player.startBook({
      book: book1,
      playlist,
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    getHandlers().nexttrack?.();
    expect(player.getState().bookId).toBe(book2.id);
    expect(audio.src).toBe(book2.chineseAudio!.url);

    getHandlers().previoustrack?.();
    expect(player.getState().bookId).toBe(book1.id);
    expect(audio.src).toBe(book1.chineseAudio!.url);

    // Per-page en/zh-en handoff announcement bridges route mount and triggers Book 2 start on end.
    player.stop();
    const book2Start = vi.fn();
    expect(
      player.startHandoffAnnouncement({
        fromBookId: book1.id,
        target: book2,
        mode: "en",
        announcementUrl: "https://cdn.example.com/en-prompt.mp3",
      }),
    ).toBe(true);
    expect(player.isPlayingHandoffFor(book2.id)).toBe(true);
    // Book 1 unmounts & Book 2 mounts while announcement is playing.
    player.releaseBook(book1.id);
    player.claimBook(book2.id);
    expect(player.isPlayingHandoffFor(book2.id)).toBe(true);
    player.whenHandoffAnnouncementEnds(book2.id, book2Start);
    expect(book2Start).not.toHaveBeenCalled();

    audio.ended = true;
    audio.onended?.();
    expect(book2Start).toHaveBeenCalledTimes(1);
    expect(player.getState().phase).toBe("idle");
  });

  it("plays a preloaded combined announcement+book blob MP3 with zero src swap after the prompt", async () => {
    const combinedBook2: PreparedNextBookAudio = {
      kind: "combined",
      key: `${book2.id}::${book2.chineseAudio!.contentHash}`,
      blobUrl: "blob:https://storybloom.ai/combined-book-2",
      introDurationSec: 3.2,
      asset: {
        ...book2.chineseAudio!,
        url: "blob:https://storybloom.ai/combined-book-2",
        pageStarts: [3.2, 8.2, 13.2],
        duration: 18.2,
      },
      revokeUrls: ["blob:https://storybloom.ai/combined-book-2"],
    };
    const combinedBook3: PreparedNextBookAudio = {
      kind: "combined",
      key: `${book3.id}::${book3.chineseAudio!.contentHash}`,
      blobUrl: "blob:https://storybloom.ai/combined-book-3",
      introDurationSec: 2.8,
      asset: {
        ...book3.chineseAudio!,
        url: "blob:https://storybloom.ai/combined-book-3",
        pageStarts: [2.8, 7.8, 12.8],
        duration: 17.8,
      },
      revokeUrls: ["blob:https://storybloom.ai/combined-book-3"],
    };

    const { player, audio, prefetchNextBookBundle, updateMediaSession, saveProgress } = setup({
      hidden: true,
      preparedBundles: {
        [book2.id]: combinedBook2,
        [book3.id]: combinedBook3,
      },
    });

    player.claimBook(book1.id);
    player.startBook({
      book: book1,
      playlist,
      seriesTitle: "成语故事",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });
    expect(prefetchNextBookBundle).toHaveBeenCalledWith(book2, true);

    // Book 1 finishes while locked -> swaps ONCE to the combined RAM blob (no remote network wait!).
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("blob:https://storybloom.ai/combined-book-2");
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "announcing",
      announcementPlaying: true,
      pendingTarget: book2,
    });
    // Immediately prefetches Book 3 while Book 2's combined stream plays (no reliance on ontimeupdate).
    expect(prefetchNextBookBundle).toHaveBeenCalledWith(book3, true);

    // Metadata arrives & playback moves across the intro boundary (3.2s) into Book 2 Page 1 without any src swap.
    audio.currentTime = 1.0;
    audio.onloadedmetadata?.();
    audio.ontimeupdate?.();
    expect(player.getState().phase).toBe("announcing");

    audio.currentTime = 3.5;
    audio.ontimeupdate?.();
    expect(audio.src).toBe("blob:https://storybloom.ai/combined-book-2");
    expect(player.getState()).toMatchObject({
      bookId: book2.id,
      phase: "playing",
      pageIndex: 0,
      pendingTarget: null,
    });
    expect(updateMediaSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: book2.title, playbackState: "playing" }),
    );

    // Even if ontimeupdate is throttled through the rest of Book 2, Book 2's onended chains straight into Book 3!
    audio.ended = true;
    audio.onended?.();
    expect(audio.src).toBe("blob:https://storybloom.ai/combined-book-3");
    expect(player.getState()).toMatchObject({
      bookId: book2.id,
      phase: "announcing",
      pendingTarget: book3,
    });

    // Clicking "立即播放" during a combined intro seeks straight to Page 1 with zero reload.
    audio.onloadedmetadata?.();
    expect(player.playPendingTargetNow()).toBe(true);
    expect(audio.currentTime).toBe(2.8);
    expect(audio.src).toBe("blob:https://storybloom.ai/combined-book-3");
    expect(player.getState()).toMatchObject({
      bookId: book3.id,
      phase: "playing",
      pageIndex: 0,
    });

    await vi.waitFor(() => {
      expect(saveProgress).toHaveBeenCalledWith(
        expect.objectContaining({ contentId: book2.id, progressPercent: 100 }),
      );
    });
  });
});

describe("MP3 concatenation and next-book local blob preloading", () => {
  afterEach(() => {
    resetPreparedNextBookBundles();
    resetAnnouncementMemoryCache();
    vi.restoreAllMocks();
  });

  it("strips ID3/Xing frames and concatenates compatible library MP3 streams with exact duration", () => {
    const first = readFileSync(
      "public/library/chengyu/ba-xian-guo-hai/zh-2e066046e3a4cc40.mp3",
    );
    const second = readFileSync(
      "public/library/chengyu/ban-tu-er-fei/zh-8fc1cd2589e8c0c3.mp3",
    );
    const parsedFirst = parseMp3Stream(first);
    const parsedSecond = parseMp3Stream(second);
    expect(parsedFirst).not.toBeNull();
    expect(parsedSecond).not.toBeNull();

    const combined = concatenateMp3WithPause(first, second, 0.35);
    expect(combined).not.toBeNull();
    expect(combined!.introDurationSec).toBeCloseTo(parsedFirst!.durationSec + 0.36, 1);
    expect(combined!.totalDurationSec).toBeCloseTo(
      combined!.introDurationSec + parsedSecond!.durationSec,
      3,
    );
    // Re-parsing the combined output confirms frame continuity from start to end.
    const reparsed = parseMp3Stream(combined!.bytes);
    expect(reparsed).not.toBeNull();
    expect(reparsed!.durationSec).toBeCloseTo(combined!.totalDurationSec, 3);
  });

  it("preloads announcement + next book MP3 into a single local blob URL bundle", async () => {
    const sampleMp3 = readFileSync(
      "public/library/chengyu/ba-xian-guo-hai/zh-2e066046e3a4cc40.mp3",
    );
    const smallSlice = sampleMp3.subarray(0, 6_000);
    const book = createBook("chengyu/ba-xian-guo-hai", "八仙过海", "/library/chengyu/ba-xian-guo-hai/zh.mp3");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/library/chengyu/ba-xian-guo-hai/zh.mp3") {
        return new Response(sampleMp3, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      }
      return new Response(smallSlice, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    });

    const prepared = await prefetchNextBookAudioBundle(book, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      prefetchAnnouncementImpl: async () => "https://cdn.example.com/announce.mp3",
    });

    expect(prepared?.kind).toBe("combined");
    if (prepared?.kind === "combined") {
      expect(prepared.blobUrl.startsWith("blob:")).toBe(true);
      expect(prepared.introDurationSec).toBeGreaterThan(0.3);
      expect(prepared.asset.pageStarts[0]).toBeCloseTo(prepared.introDurationSec, 3);
      expect(getPreparedNextBookAudio(book)).toBe(prepared);
    }
  });
});

describe("SeriesAudioPlayer persistence across reloads", () => {
  it("persists the last played book, hydrates on reload for the homepage mini player, resumes playback, and clears on stop", async () => {
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    } as unknown as Storage;

    const book1 = createBook("chengyu/book-1", "第一本", "/audio/1.mp3");
    const book2 = createBook("chengyu/book-2", "第二本", "/audio/2.mp3");
    const book3 = createBook("chengyu/book-3", "第三本", "/audio/3.mp3");
    const playlist = [book1, book2, book3];

    const audio1 = createFakeAudio();
    const player1 = new SeriesAudioPlayer({
      getAudio: () => audio1 as unknown as HTMLAudioElement,
      getStorage: () => memoryStorage,
      isDocumentHidden: () => false,
      getReadyAnnouncementUrl: () => null,
      prefetchAnnouncement: async () => null,
      invalidateAnnouncement: () => undefined,
      getPreparedNextBook: () => null,
      prefetchNextBookBundle: async () => null,
      markPreparedBundleActive: () => undefined,
      updateMediaSession: () => undefined,
      updateMediaSessionPosition: () => undefined,
      clearMediaSession: () => undefined,
      getProgress: async () => null,
      saveProgress: async () => undefined,
    });

    player1.startBook({
      book: book2,
      playlist,
      seriesTitle: "成语故事",
      mode: "zh",
      pageIndex: 1,
      resumeFromMs: 1200,
      autoAdvance: true,
      continuousPlayback: true,
      preferCloudTts: true,
    });
    audio1.onloadedmetadata?.();
    audio1.onplay?.();

    expect(store.has(STORYBLOOM_MINI_PLAYER_STORAGE_KEY)).toBe(true);

    // Simulate a fresh page load (new SeriesAudioPlayer instance with empty audio element).
    const audio2 = createFakeAudio();
    const player2 = new SeriesAudioPlayer({
      getAudio: () => audio2 as unknown as HTMLAudioElement,
      getStorage: () => memoryStorage,
      isDocumentHidden: () => false,
      getReadyAnnouncementUrl: () => null,
      prefetchAnnouncement: async () => null,
      invalidateAnnouncement: () => undefined,
      getPreparedNextBook: () => null,
      prefetchNextBookBundle: async () => null,
      markPreparedBundleActive: () => undefined,
      updateMediaSession: () => undefined,
      updateMediaSessionPosition: () => undefined,
      clearMediaSession: () => undefined,
      getProgress: async () => null,
      saveProgress: async () => undefined,
    });

    expect(player2.hydratePersistedSession()).toBe(true);
    const hydrated = player2.getState();
    expect(hydrated.phase).toBe("paused");
    expect(hydrated.bookId).toBe("chengyu/book-2");
    expect(hydrated.pageIndex).toBe(1);
    expect(hydrated.hasPreviousBook).toBe(true);
    expect(hydrated.hasNextBook).toBe(true);
    expect(shouldShowMiniAudioPlayer(hydrated, "/")).toBe(true);
    expect(shouldShowMiniAudioPlayer(hydrated, "/library/chengyu/book-2")).toBe(false);

    // Clicking Play on the restored mini player starts playback immediately.
    const resumed = await player2.resume();
    expect(resumed).toBe(true);
    expect(audio2.src).toBe("/audio/2.mp3");

    // Explicit stop removes persisted session so future reloads stay idle.
    player2.stop();
    expect(store.has(STORYBLOOM_MINI_PLAYER_STORAGE_KEY)).toBe(false);

    const player3 = new SeriesAudioPlayer({
      getAudio: () => createFakeAudio() as unknown as HTMLAudioElement,
      getStorage: () => memoryStorage,
    });
    expect(player3.hydratePersistedSession()).toBe(false);
    expect(player3.getState().phase).toBe("idle");
  });

  it("supports list loop, single-book repeat, shuffle with history, persistence, and detail path detection", () => {
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    } as unknown as Storage;

    const book1 = createBook("chengyu/book-1", "第一本", "/audio/1.mp3");
    const book2 = createBook("chengyu/book-2", "第二本", "/audio/2.mp3");
    const book3 = createBook("chengyu/book-3", "第三本", "/audio/3.mp3");
    const playlist = [book1, book2, book3];

    const audio = createFakeAudio();
    // Deterministic random returning 0.99 so it picks the last candidate in the pool.
    const player = new SeriesAudioPlayer({
      getAudio: () => audio as unknown as HTMLAudioElement,
      getStorage: () => memoryStorage,
      isDocumentHidden: () => true,
      getReadyAnnouncementUrl: () => null,
      prefetchAnnouncement: async () => null,
      invalidateAnnouncement: () => undefined,
      getPreparedNextBook: () => null,
      prefetchNextBookBundle: async () => null,
      markPreparedBundleActive: () => undefined,
      updateMediaSession: () => undefined,
      updateMediaSessionPosition: () => undefined,
      clearMediaSession: () => undefined,
      getProgress: async () => null,
      saveProgress: async () => undefined,
      random: () => 0.99,
    });

    player.startBook({
      book: book1,
      playlist,
      seriesTitle: "成语故事",
      mode: "zh",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });

    // 1) Cycle list -> single: book end replays book1 from page 0 without switching.
    expect(player.cyclePlaybackOrderMode()).toBe("single");
    audio.ended = true;
    audio.onended?.();
    expect(player.getState()).toMatchObject({
      bookId: book1.id,
      phase: "playing",
      pageIndex: 0,
      playbackOrderMode: "single",
    });
    // Manual skip still moves to book2 in single mode.
    expect(player.skipToAdjacentBook(1)).toBe(true);
    expect(player.getState().bookId).toBe(book2.id);

    // 2) Cycle single -> shuffle: picks unplayed book3 (0.99 of [book1, book3] -> book3),
    //    then book1 (only unplayed left), and skip back walks history to book3!
    expect(player.cyclePlaybackOrderMode()).toBe("shuffle");
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().bookId).toBe(book3.id);

    audio.ended = true;
    audio.onended?.();
    expect(player.getState().bookId).toBe(book1.id);

    expect(player.skipToAdjacentBook(-1)).toBe(true);
    expect(player.getState().bookId).toBe(book3.id);

    // 3) Mode persists across fresh player instances.
    const fresh = new SeriesAudioPlayer({
      getAudio: () => createFakeAudio() as unknown as HTMLAudioElement,
      getStorage: () => memoryStorage,
    });
    expect(fresh.hydratePlaybackOrderMode()).toBe("shuffle");

    // 4) Cycle shuffle -> list wraps back to list.
    expect(player.cyclePlaybackOrderMode()).toBe("list");

    // 5) Detail path detection for cross-book mini player bubble yielding.
    expect(isLibraryBookDetailPath("/library/chengyu/ba-xian-guo-hai")).toBe(true);
    expect(isLibraryBookDetailPath("/en/library/chengyu/eight-immortals")).toBe(true);
    expect(isLibraryBookDetailPath("/library/my-books/abc-123")).toBe(true);
    expect(isLibraryBookDetailPath("/")).toBe(false);
    expect(isLibraryBookDetailPath("/library")).toBe(false);
    expect(isLibraryBookDetailPath("/library/chengyu")).toBe(false);
    expect(isLibraryBookDetailPath("/library/topics/courage")).toBe(false);
    expect(isLibraryBookDetailPath("/library/my-books")).toBe(false);
  });
});
