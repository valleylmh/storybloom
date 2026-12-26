import { afterEach, describe, expect, it, vi } from "vitest";
import { A7S_IGNORE_KEY, ANALYTICS_CONSENT_VERSION } from "@/lib/analytics-consent";
import { startGenerationClick } from "@/lib/story-generation-analytics";
import { beforeSend, trackA7sEvent, type A7sFunction } from "@/lib/a7s";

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

function setMockWindow(a7s?: A7sFunction, pathname = "/library", status: string | null = "granted", ignore = false) {
  globalThis.window = {
    a7s,
    location: new URL(pathname, "https://storybloom.test"),
    localStorage: {
      getItem: (key: string) => key === A7S_IGNORE_KEY ? String(ignore) : status === null ? null : JSON.stringify({
        version: ANALYTICS_CONSENT_VERSION, status, updatedAt: new Date().toISOString(),
      }),
    },
  } as unknown as Window & typeof globalThis;
}

describe("trackA7sEvent", () => {
  it("blocks malformed preferences, rejected and private visits", () => {
    const fn = vi.fn() as unknown as A7sFunction;
    for (const [path, consent] of [["/library", "denied"], ["/library", "undecided"], ["/login", "granted"], ["/library/my-books/id", "granted"]]) {
      setMockWindow(fn, path, consent);
      trackA7sEvent("pageview");
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it("never creates analytics join keys after opting out", () => {
    const fn = vi.fn() as unknown as A7sFunction;
    setMockWindow(fn, "/", "denied");
    expect(startGenerationClick({})).toBeUndefined();
    expect(fn).not.toHaveBeenCalled();
  });

  it("starts cookieless public visits silently and respects independent browser exclusions", () => {
    const event = { name: "pageview", url: "https://storybloom.test/en/skill" };
    setMockWindow(undefined, "/en/skill", null);
    expect(beforeSend(event)).toEqual(event);
    setMockWindow(undefined, "/en/skill", null, true);
    expect(beforeSend(event)).toBeNull();
    setMockWindow(undefined, "/en/skill", "granted", true);
    expect(beforeSend(event)).toBeNull();
  });

  it("checks both the current route and the event URL after client navigation", () => {
    const publicEvent = { name: "engagement", url: "https://storybloom.test/library" };
    setMockWindow(undefined);
    expect(beforeSend(publicEvent)).toEqual(publicEvent);
    for (const url of ["/me/read", "/login", "/s/id", "/library/my-books/id", "https://example.org/library"]) {
      expect(beforeSend({ ...publicEvent, url })).toBeNull();
    }
    setMockWindow(undefined, "/me/settings");
    expect(beforeSend(publicEvent)).toBeNull();
    setMockWindow(undefined, "/library", "denied");
    expect(beforeSend(publicEvent)).toBeNull();
  });

  it("retains generation counters without sending a private URL or arbitrary attributes", () => {
    const props = { generation_id: "a".repeat(32), funnel_version: "illustrated_v1" };
    const name = "story_generated";
    const event = { name, url: "https://storybloom.test/en?book=private", props: { ...props, text: "private" } };
    setMockWindow(undefined, "/en?book=private", null);
    expect(beforeSend({ name: "pageview", url: "https://storybloom.test/en" })).toBeNull();
    expect(beforeSend(event)).toEqual({ name, url: "https://storybloom.test/en", props });
    expect(beforeSend({ ...event, props: { generation_id: "private" } })).toBeNull();
    setMockWindow(undefined, "/en?book=private", "denied");
    expect(beforeSend(event)).toBeNull();
  });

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
