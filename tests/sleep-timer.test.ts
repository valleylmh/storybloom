import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatSleepTimerCompact,
  formatSleepTimerStatusText,
  SLEEP_TIMER_BOOKS_DONE_MESSAGE,
  SLEEP_TIMER_TRIGGERED_MESSAGE,
  sleepTimerAllowsBedtimeContinuous,
  SleepTimerController,
} from "@/lib/reader/sleep-timer";
import { SeriesAudioPlayer } from "@/lib/reader/series-audio-player";
import type { SeriesPlaylistItem } from "@/lib/reader/continuous-playback";

class MockAudioElement {
  src = "";
  preload = "auto";
  currentTime = 0;
  duration = 10;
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

function makeBook(id: string, title: string): SeriesPlaylistItem {
  return {
    id,
    title,
    href: `/library/series/${id}`,
    chineseAudio: {
      url: `https://audio.example/${id}.mp3`,
      duration: 10,
      pageStarts: [0, 5],
    },
  };
}

describe("SleepTimerController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T14:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts down by wall clock, fades volume over 3 seconds, pauses, and restores volume", () => {
    const audio = new MockAudioElement();
    audio.paused = false;
    audio.volume = 0.8;

    const timer = new SleepTimerController({
      now: () => Date.now(),
      getAudio: () => audio as unknown as HTMLAudioElement,
    });
    const onExpired = vi.fn(() => {
      audio.pause();
    });
    timer.onDurationExpired(onExpired);

    timer.setPreset("min-15");
    expect(formatSleepTimerCompact(timer.getState())).toBe("15:00");
    expect(sleepTimerAllowsBedtimeContinuous(timer.getState())).toBe(true);

    vi.advanceTimersByTime(14 * 60_000 + 59_000);
    expect(formatSleepTimerCompact(timer.getState())).toBe("0:01");
    expect(onExpired).not.toHaveBeenCalled();

    // Reach 15:00 -> fade begins, not paused yet
    vi.advanceTimersByTime(1_000);
    expect(timer.getState().fading).toBe(true);
    expect(onExpired).not.toHaveBeenCalled();

    // Midway through 3s fade -> volume reduced
    vi.advanceTimersByTime(1_500);
    expect(audio.volume).toBeLessThan(0.8);
    expect(audio.volume).toBeGreaterThan(0);
    expect(onExpired).not.toHaveBeenCalled();

    // Complete 3s fade -> pauses and restores original volume for future playback
    vi.advanceTimersByTime(1_600);
    expect(onExpired).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
    expect(audio.volume).toBeCloseTo(0.8, 3);
    expect(timer.getState().mode).toBe("off");
    expect(timer.getState().triggeredReason).toBe("duration");
  });

  it("gracefully expires without throwing when audio volume is read-only", () => {
    const audio = new MockAudioElement();
    audio.paused = false;
    Object.defineProperty(audio, "volume", {
      get: () => 1,
      set: () => {
        throw new Error("read-only volume");
      },
    });

    const timer = new SleepTimerController({
      now: () => Date.now(),
      getAudio: () => audio as unknown as HTMLAudioElement,
    });
    const onExpired = vi.fn(() => audio.pause());
    timer.onDurationExpired(onExpired);

    timer.setPreset("min-15");
    vi.advanceTimersByTime(15 * 60_000 + 3_200);
    expect(onExpired).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
  });

  it("pauses immediately without a fresh 3s fade when the page wakes 20s past the deadline", () => {
    const audio = new MockAudioElement();
    audio.paused = false;
    audio.volume = 0.6;
    let currentNow = Date.now();

    const timer = new SleepTimerController({
      now: () => currentNow,
      getAudio: () => audio as unknown as HTMLAudioElement,
    });
    const onExpired = vi.fn(() => {
      audio.pause();
    });
    timer.onDurationExpired(onExpired);

    timer.setPreset("min-15");

    // Simulate suspended page waking up 20s after the 15-minute deadline
    currentNow += 15 * 60_000 + 20_000;
    timer.syncClock();

    expect(onExpired).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
    expect(timer.getState().fading).toBe(false);
    expect(timer.getState().mode).toBe("off");
    expect(timer.getState().triggeredReason).toBe("duration");
    // Volume was never faded and must remain at the user's 0.6 (not reset to 1)
    expect(audio.volume).toBeCloseTo(0.6, 5);
  });

  it("only fades the remaining window when waking slightly after the deadline", () => {
    const audio = new MockAudioElement();
    audio.paused = false;
    audio.volume = 0.8;
    let currentNow = Date.now();

    const timer = new SleepTimerController({
      now: () => currentNow,
      getAudio: () => audio as unknown as HTMLAudioElement,
    });
    const onExpired = vi.fn(() => {
      audio.pause();
    });
    timer.onDurationExpired(onExpired);

    timer.setPreset("min-15");

    // Wake 1.5s past the deadline (halfway through the 3s fade window)
    currentNow += 15 * 60_000 + 1_500;
    timer.syncClock();

    expect(timer.getState().fading).toBe(true);
    expect(onExpired).not.toHaveBeenCalled();
    expect(audio.volume).toBeCloseTo(0.4, 3);

    // Remaining 1.5s finishes the fade rather than running a full 3s
    currentNow += 1_500;
    timer.syncClock();
    expect(onExpired).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
    expect(audio.volume).toBeCloseTo(0.8, 3);
  });

  it("never raises volume above 0 when volume is already 0 or audio is muted", () => {
    const audio = new MockAudioElement();
    audio.paused = false;
    let observedMaxVolume = 0;
    let backingVolume = 0;
    Object.defineProperty(audio, "volume", {
      get: () => backingVolume,
      set: (value: number) => {
        backingVolume = value;
        observedMaxVolume = Math.max(observedMaxVolume, value);
      },
    });

    const timer = new SleepTimerController({
      now: () => Date.now(),
      getAudio: () => audio as unknown as HTMLAudioElement,
    });
    const onExpired = vi.fn(() => {
      audio.pause();
    });
    timer.onDurationExpired(onExpired);

    timer.setPreset("min-15");
    vi.advanceTimersByTime(15 * 60_000);

    expect(onExpired).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
    expect(audio.volume).toBe(0);
    expect(observedMaxVolume).toBe(0);
    expect(timer.getState().fading).toBe(false);
    expect(timer.getState().triggeredReason).toBe("duration");
  });

  it("tracks single-book and multi-book completion counts and bedtime continuous rules", () => {
    const timer = new SleepTimerController({ now: () => Date.now(), getAudio: () => null });

    expect(sleepTimerAllowsBedtimeContinuous(timer.getState())).toBe(false);

    timer.setPreset("book-1");
    expect(formatSleepTimerCompact(timer.getState())).toBe("剩1本");
    expect(sleepTimerAllowsBedtimeContinuous(timer.getState())).toBe(false);
    expect(timer.consumeBookCompleted()).toBe(true);
    expect(timer.getState().mode).toBe("off");
    expect(timer.getState().triggeredReason).toBe("books");

    timer.setPreset("book-2");
    expect(formatSleepTimerCompact(timer.getState())).toBe("剩2本");
    expect(formatSleepTimerStatusText(timer.getState())).toBe("播完 2 本后停止");
    expect(sleepTimerAllowsBedtimeContinuous(timer.getState())).toBe(true);

    // First book ends -> decrements to 1 and continues to second book
    expect(timer.consumeBookCompleted()).toBe(false);
    expect(formatSleepTimerCompact(timer.getState())).toBe("剩1本");
    expect(sleepTimerAllowsBedtimeContinuous(timer.getState())).toBe(false);

    // Second book ends -> stops playback
    expect(timer.consumeBookCompleted()).toBe(true);
    expect(timer.getState().mode).toBe("off");
    expect(timer.getState().triggeredReason).toBe("books");
  });

  it("integrates with SeriesAudioPlayer for book-count stop, duration pause, and manual stop cleanup", () => {
    const audio = new MockAudioElement();
    const timer = new SleepTimerController({
      now: () => Date.now(),
      getAudio: () => audio as unknown as HTMLAudioElement,
      fadeDurationMs: 0,
    });
    const book1 = makeBook("b1", "第一本");
    const book2 = makeBook("b2", "第二本");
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
      saveProgress: async () => undefined,
      sleepTimer: timer,
    });

    // 1) book-1 stops at end of book 1 even with continuousPlayback=true
    timer.setPreset("book-1");
    player.startBook({
      book: book1,
      playlist: [book1, book2],
      pageIndex: 1,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });
    audio.currentTime = 10;
    audio.ended = true;
    audio.onended?.();
    expect(player.getState().bookId).toBe("b1");
    expect(player.getState().phase).toBe("ended");
    expect(player.getState().message).toBe(SLEEP_TIMER_BOOKS_DONE_MESSAGE);

    // 2) duration expiry pauses active playback with gentle message
    timer.setPreset("min-15");
    player.startBook({
      book: book1,
      playlist: [book1, book2],
      pageIndex: 0,
      resumeFromMs: 0,
      autoAdvance: true,
      continuousPlayback: true,
    });
    expect(player.getState().phase).toBe("playing");
    vi.advanceTimersByTime(15 * 60_000);
    expect(player.getState().phase).toBe("paused");
    expect(player.getState().message).toBe(SLEEP_TIMER_TRIGGERED_MESSAGE);
    expect(audio.paused).toBe(true);

    // 3) explicit player.stop() clears active sleep timer
    timer.setPreset("min-30");
    expect(timer.getState().mode).toBe("duration");
    player.stop();
    expect(timer.getState().mode).toBe("off");
  });
});
