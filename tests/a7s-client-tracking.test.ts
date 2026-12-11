import { afterEach, describe, expect, it, vi } from "vitest";
import { trackA7sEvent, type A7sFunction } from "@/lib/a7s";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    // @ts-expect-error restore node test environment
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  vi.restoreAllMocks();
});

function setMockWindow(a7s?: A7sFunction) {
  globalThis.window = (a7s ? { a7s } : {}) as unknown as Window & typeof globalThis;
}

describe("trackA7sEvent", () => {
  it("forwards event name and defined properties to window.a7s", () => {
    const a7s = vi.fn() as unknown as A7sFunction;
    setMockWindow(a7s);

    trackA7sEvent("library_audio_started", {
      mode: "zh-en",
      content_type: "library",
      series_id: undefined,
    });

    expect(a7s).toHaveBeenCalledTimes(1);
    expect(a7s).toHaveBeenCalledWith("library_audio_started", {
      mode: "zh-en",
      content_type: "library",
    });
  });

  it("omits the second argument when no defined properties are supplied", () => {
    const a7s = vi.fn() as unknown as A7sFunction;
    setMockWindow(a7s);

    trackA7sEvent("story_shared");
    trackA7sEvent("story_shared", { language: undefined });

    expect(a7s).toHaveBeenNthCalledWith(1, "story_shared");
    expect(a7s).toHaveBeenNthCalledWith(2, "story_shared");
  });

  it("is a no-op when window or window.a7s is absent, and swallows errors", () => {
    // @ts-expect-error simulate SSR without window
    delete globalThis.window;
    expect(() => trackA7sEvent("story_generated")).not.toThrow();

    setMockWindow(undefined);
    expect(() => trackA7sEvent("story_generated", { page_count: 8 })).not.toThrow();

    const throwing = vi.fn(() => {
      throw new Error("blocked");
    }) as unknown as A7sFunction;
    setMockWindow(throwing);
    expect(() => trackA7sEvent("story_generated", { page_count: 8 })).not.toThrow();
  });
});
