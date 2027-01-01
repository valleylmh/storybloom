import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("library playback speed", () => {
  it("uses the normal rate without browser storage or with a stale preference", async () => {
    vi.stubGlobal("window", undefined);
    const { getPlaybackSpeed, PLAYBACK_SPEEDS } = await import("@/lib/reader/playback-speed");
    expect(PLAYBACK_SPEEDS).toEqual([0.75, 0.9, 1, 1.25, 1.5, 1.8, 2]);
    expect(getPlaybackSpeed()).toBe(1);
    vi.stubGlobal("window", { localStorage: { getItem: () => "9" } });
    expect(getPlaybackSpeed()).toBe(1);
  });

  it("changes the active player without seeking, and restores speed on the next load", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: values.get.bind(values), setItem: values.set.bind(values) },
    });
    const audio = {
      currentTime: 8.5, paused: false, isConnected: true,
      playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: false,
    };
    vi.stubGlobal("document", { querySelector: () => audio });
    const setPositionState = vi.fn();
    vi.stubGlobal("navigator", { mediaSession: { setPositionState } });
    const { getSharedAudioElement, updateMediaSessionPosition } = await import("@/lib/reader/shared-audio-element");
    const { setPlaybackSpeed } = await import("@/lib/reader/playback-speed");
    expect(getSharedAudioElement()).toBe(audio);
    for (const rate of [1.8, 2, 0.75] as const) {
      setPlaybackSpeed(rate);
      expect(audio).toMatchObject({
        currentTime: 8.5, paused: false,
        playbackRate: rate, defaultPlaybackRate: rate, preservesPitch: true,
      });
      updateMediaSessionPosition(30, audio.currentTime);
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 30, position: 8.5, playbackRate: rate });
    }
    vi.resetModules();
    const reloaded = await import("@/lib/reader/playback-speed");
    expect(reloaded.getPlaybackSpeed()).toBe(0.75);
    reloaded.setPlaybackSpeed(1);
    expect(reloaded.getPlaybackSpeed()).toBe(1);
  });

  it("keeps controls synchronized when the browser blocks local storage", async () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("denied"); } });
    const { getPlaybackSpeed, setPlaybackSpeed, subscribePlaybackSpeed } = await import("@/lib/reader/playback-speed");
    const reader = vi.fn(), mini = vi.fn();
    const unsubscribe = subscribePlaybackSpeed(reader);
    subscribePlaybackSpeed(mini);
    setPlaybackSpeed(1.25);
    setPlaybackSpeed(1.25);
    unsubscribe();
    setPlaybackSpeed(0.9);
    expect(getPlaybackSpeed()).toBe(0.9);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(mini).toHaveBeenCalledTimes(2);
  });
});
