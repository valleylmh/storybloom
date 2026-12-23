import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMyBooksPlaylist,
  findSavedStoryByRouteId,
  getMyBookCover,
  sortPlayableSavedStories,
} from "@/lib/library/my-books";
import { SeriesAudioPlayer } from "@/lib/reader/series-audio-player";
import {
  SLEEP_TIMER_BOOKS_DONE_MESSAGE,
  SleepTimerController,
} from "@/lib/reader/sleep-timer";
import type { SavedStory } from "@/lib/repositories/story-repository";
import type { ReadingProgressRecord } from "@/lib/reading-progress";

class MockAudioElement {
  src = "";
  preload = "auto";
  currentTime = 0;
  duration = 8;
  paused = true;
  ended = false;
  muted = false;
  volume = 1;
  onloadedmetadata: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onplay: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  oncanplay: (() => void) | null = null;

  load() {}

  play() {
    this.paused = false;
    this.ended = false;
    this.onplay?.();
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.onpause?.();
  }

  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}

function makeSavedStory(
  id: string,
  title: string,
  updatedAt: string,
  options?: { pages?: SavedStory["result"]["pages"]; cover?: string },
): SavedStory {
  return {
    id,
    clientStoryId: id,
    status: "complete",
    createdAt: updatedAt,
    updatedAt,
    assetManifest: { version: 1, pages: [] },
    result: {
      storyId: id,
      coverTitle: title,
      totalPages: options?.pages?.length ?? 2,
      input: {
        childName: "童童",
        theme: "custom",
        customTheme: `${title}的故事`,
        ageGroup: "4-5",
        style: "watercolor",
        language: "zh-en",
      },
      pages: options?.pages ?? [
        {
          page: 1,
          zhText: `${title}第一页。`,
          enText: `${title} page one.`,
          imagePrompt: "",
          imageUrl: options?.cover ?? `https://cdn.example/${id}-1.webp`,
          imageStatus: "complete",
        },
        {
          page: 2,
          zhText: `${title}第二页。`,
          enText: `${title} page two.`,
          imagePrompt: "",
          imageUrl: `https://cdn.example/${id}-2.webp`,
          imageStatus: "complete",
        },
      ],
    },
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 1000,
) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for async player state.");
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

describe("My Books library adapter", () => {
  it("deduplicates, filters empty drafts, sorts by updatedAt desc, and resolves encoded ids", () => {
    const older = makeSavedStory("story-1", "旧版本", "2026-12-10T10:00:00Z");
    const newer = makeSavedStory("story-1", "窗帘后的捉迷藏", "2026-12-15T10:00:00Z");
    const second = makeSavedStory("story 2", "雨天的小蜗牛", "2026-12-16T08:00:00Z", {
      cover: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    });
    const emptyDraft = makeSavedStory("empty", "空草稿", "2026-12-16T09:00:00Z", {
      pages: [],
    });

    const sorted = sortPlayableSavedStories([older, second, newer, emptyDraft]);
    expect(sorted.map((s) => s.result.coverTitle)).toEqual([
      "雨天的小蜗牛",
      "窗帘后的捉迷藏",
    ]);
    // SVG placeholder on page 1 is skipped in favor of page 2 real illustration
    expect(getMyBookCover(second)).toBe("https://cdn.example/story 2-2.webp");

    const playlist = buildMyBooksPlaylist(sorted);
    expect(playlist).toHaveLength(2);
    expect(playlist[0].contentType).toBe("personalized");
    expect(playlist[0].pages).toHaveLength(2);
    expect(playlist[0].href).toBe("/library/my-books/story%202");

    expect(findSavedStoryByRouteId(sorted, "story%202")?.result.coverTitle).toBe(
      "雨天的小蜗牛",
    );
  });
});

describe("SeriesAudioPlayer per-page continuous playback and family voice", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("chains across user-generated books without chineseAudio, saves personalized progress, and respects sleep timer", async () => {
    const audio = new MockAudioElement();
    const savedProgress: ReadingProgressRecord[] = [];
    const timer = new SleepTimerController({
      now: () => Date.now(),
      getAudio: () => audio as unknown as HTMLAudioElement,
      fadeDurationMs: 0,
    });

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          audioUrl: `https://audio.example/tts/${encodeURIComponent(payload.text)}.mp3`,
          model: "qwen-audio-3.0-tts-plus",
          format: "mp3",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const story1 = makeSavedStory("my-1", "窗帘后的捉迷藏", "2026-12-16T08:00:00Z");
    const story2 = makeSavedStory("my-2", "雨天的小蜗牛", "2026-12-15T08:00:00Z");
    const playlist = buildMyBooksPlaylist([story1, story2]);

    const player = new SeriesAudioPlayer({
      getAudio: () => audio as unknown as HTMLAudioElement,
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
      saveProgress: async (record) => {
        savedProgress.push(record);
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleepTimer: timer,
    });

    player.startPerPageBook({
      book: playlist[0],
      pages: playlist[0].pages!,
      storyKey: playlist[0].storyKey!,
      mode: "zh",
      playlist,
      seriesTitle: "我的绘本",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });
    await waitForCondition(() => player.getState().phase === "playing");

    expect(player.getState().phase).toBe("playing");
    expect(player.getState().bookId).toBe("my-1");
    expect(player.getState().hasNextBook).toBe(true);
    expect(player.getState().hasPreviousBook).toBe(false);

    // Finish page 1 -> auto-advances to page 2
    audio.ended = true;
    audio.onended?.();
    await waitForCondition(
      () => player.getState().bookId === "my-1" && player.getState().pageIndex === 1 && player.getState().phase === "playing",
    );
    expect(player.getState().bookId).toBe("my-1");
    expect(player.getState().pageIndex).toBe(1);

    // Finish page 2 (last page of book 1) -> automatically chains to book 2!
    audio.ended = true;
    audio.onended?.();
    await waitForCondition(
      () => player.getState().bookId === "my-2" && player.getState().phase === "playing",
    );
    expect(player.getState().bookId).toBe("my-2");
    expect(player.getState().pageIndex).toBe(0);
    expect(player.getState().phase).toBe("playing");
    expect(player.getState().hasPreviousBook).toBe(true);
    expect(player.getState().hasNextBook).toBe(false);

    // Reading progress saved under "personalized"
    await waitForCondition(() =>
      savedProgress.some((r) => r.contentType === "personalized" && r.contentId === "my-1"),
    );
    expect(savedProgress.some((r) => r.contentType === "personalized" && r.contentId === "my-1")).toBe(true);

    // Adjacent skip back to book 1 works without chineseAudio
    expect(player.skipToAdjacentBook(-1)).toBe(true);
    await waitForCondition(
      () => player.getState().bookId === "my-1" && player.getState().phase === "playing",
    );
    expect(player.getState().bookId).toBe("my-1");

    // Sleep timer "book-1" stops at end of book 1 instead of chaining to book 2
    timer.setPreset("book-1");
    player.selectPage(1);
    await waitForCondition(
      () => player.getState().pageIndex === 1 && player.getState().phase === "playing",
    );
    audio.ended = true;
    audio.onended?.();
    await waitForCondition(() => player.getState().phase === "ended");
    expect(player.getState().bookId).toBe("my-1");
    expect(player.getState().phase).toBe("ended");
    expect(player.getState().message).toBe(SLEEP_TIMER_BOOKS_DONE_MESSAGE);
  });

  it("uses MiMo family voice when configured and falls back cleanly to standard voice on failure", async () => {
    const audio = new MockAudioElement();
    const requests: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    let failFamilyVoice = true;

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push({ headers, body });

      if (body.familyCharacterId && failFamilyVoice) {
        return new Response(
          JSON.stringify({ error: "MiMo 旁白请求较多，请稍后重试。" }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          audioUrl: body.familyCharacterId
            ? "data:audio/mpeg;base64,SUQz"
            : "https://audio.example/standard.mp3",
          model: body.familyCharacterId ? "mimo-v2-tts" : "qwen-audio-3.0-tts-plus",
          format: "mp3",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const story = makeSavedStory("my-voice-1", "爸爸讲故事", "2026-12-16T08:00:00Z");
    const playlist = buildMyBooksPlaylist([story]);
    const player = new SeriesAudioPlayer({
      getAudio: () => audio as unknown as HTMLAudioElement,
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
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    player.startPerPageBook({
      book: playlist[0],
      pages: playlist[0].pages!,
      storyKey: playlist[0].storyKey!,
      mode: "zh",
      playlist,
      seriesTitle: "我的绘本",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: false,
      voiceConfig: {
        familyCharacterId: "11111111-1111-4111-8111-111111111111",
        familyVoiceRevision: "2026-12-16T00:00:00Z",
        accessToken: "test-token",
        label: "爸爸的声音",
      },
    });
    await waitForCondition(() => player.getState().phase === "error");

    // First attempt sent Authorization + familyCharacterId without forcing Bailian model
    expect(requests[0].headers.Authorization).toBe("Bearer test-token");
    expect(requests[0].body.familyCharacterId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(requests[0].body.model).toBeUndefined();
    expect(player.getState().phase).toBe("error");
    expect(player.getState().familyVoiceFailed).toBe(true);

    // One-click fallback to standard narration succeeds
    expect(player.clearFamilyVoiceAndRetry()).toBe(true);
    await waitForCondition(() => player.getState().phase === "playing");
    expect(player.getState().phase).toBe("playing");
    expect(player.getState().familyCharacterId).toBeNull();
    expect(player.getState().familyVoiceFailed).toBe(false);
    expect(requests[1].body.familyCharacterId).toBeUndefined();
    // Standard narration follows the same server configuration as the studio.
    expect(requests[1].body.model).toBeUndefined();

    // Re-enabling family voice succeeds when MiMo responds OK
    failFamilyVoice = false;
    player.startPerPageBook({
      book: playlist[0],
      pages: playlist[0].pages!,
      storyKey: playlist[0].storyKey!,
      mode: "zh",
      playlist,
      seriesTitle: "我的绘本",
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: false,
      voiceConfig: {
        familyCharacterId: "11111111-1111-4111-8111-111111111111",
        familyVoiceRevision: "2026-12-16T00:00:00Z",
        accessToken: "test-token",
        label: "爸爸的声音",
      },
    });
    await waitForCondition(
      () => player.getState().phase === "playing" && player.getState().voiceLabel === "爸爸的声音",
    );
    expect(player.getState().phase).toBe("playing");
    expect(player.getState().voiceLabel).toBe("爸爸的声音");
    expect(player.getState().message).toContain("爸爸的声音");
  });
});
