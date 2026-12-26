import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryPage } from "@/types";
import {
  bindGeneratedStory, bindGenerationTask, startGenerationClick, trackReadyStory,
} from "@/lib/story-generation-analytics";

const send = vi.fn();
const store = new Map<string, string>();
const task = "private-task";
const storyId = "private-story";
function page(n: number): StoryPage {
  return { page: n, zhText: "个人故事", enText: "private text", illustrationPrompt: "private prompt",
    imageStatus: "complete", imageUrl: "https://example.org/private-image" };
}
const ready = { storyId, totalPages: 2, pages: [page(1), page(2)] };

beforeEach(() => {
  store.clear();
  send.mockReset();
  vi.stubGlobal("window", {
    a7s: send,
    location: new URL("https://storybloom.test/"),
    localStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: string) => store.set(k, v),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("illustrated story funnel", () => {
  it("joins form, confirmation, retry, repeated preview and reload without sending private fields", async () => {
    const intent = {};
    const id = startGenerationClick(intent);
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    bindGenerationTask(task, startGenerationClick(intent));
    bindGenerationTask(task, id);
    bindGeneratedStory(task, storyId);
    bindGeneratedStory(task, storyId);
    const props = { generation_id: id, funnel_version: "illustrated_v1" };
    expect(send.mock.calls).toEqual([["story_generate_click", props]]);
    await Promise.all([trackReadyStory(ready), trackReadyStory(ready)]);
    vi.resetModules();
    const restored = await import("@/lib/story-generation-analytics");
    restored.bindGeneratedStory(task, storyId);
    await restored.trackReadyStory(ready);
    expect(send.mock.calls).toEqual([["story_generate_click", props], ["story_generated", props]]);
  });

  it("never credits a failed request, unbound history or an unrelated late result", async () => {
    bindGenerationTask(task, startGenerationClick({}));
    await trackReadyStory(ready);
    bindGeneratedStory("other-task", storyId);
    await trackReadyStory(ready);
    expect(send.mock.calls.map(([name]) => name)).toEqual(["story_generate_click"]);
  });

  it("waits through partial failures, missing pages and demo images until a successful repair", async () => {
    bindGenerationTask(task, startGenerationClick({}));
    bindGeneratedStory(task, storyId);
    for (const patch of [
      { imageStatus: "pending" }, { imageStatus: "failed" }, { imageStatus: "demo" },
      { imageUrl: "" }, { imageUrl: " " }, { page: 1 },
    ] as Partial<StoryPage>[]) {
      await trackReadyStory({ ...ready, pages: [page(1), { ...page(2), ...patch }] });
    }
    await trackReadyStory({ ...ready, imagesPending: true });
    await trackReadyStory({ ...ready, pages: [page(1)] });
    await trackReadyStory({ ...ready, totalPages: 0, pages: [] });
    expect(send).toHaveBeenCalledTimes(1);
    vi.resetModules();
    const recovered = await import("@/lib/story-generation-analytics");
    await recovered.trackReadyStory(ready);
    await recovered.trackReadyStory(ready);
    expect(send.mock.calls.map(([name]) => name)).toEqual(["story_generate_click", "story_generated"]);
  });

  it("rechecks the completion marker across tabs sharing origin storage", async () => {
    let queue = Promise.resolve();
    const request = vi.fn((_name: string, fn: () => void) => {
      queue = queue.then(fn);
      return queue;
    });
    Object.assign(window, { navigator: { locks: { request } } });
    bindGenerationTask(task, startGenerationClick({}));
    bindGeneratedStory(task, storyId);
    vi.resetModules();
    const secondTab = await import("@/lib/story-generation-analytics");
    await Promise.all([trackReadyStory(ready), secondTab.trackReadyStory(ready)]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([name]) => name)).toEqual(["story_generate_click", "story_generated"]);
  });

  it("counts two independent creations in the same browser separately", async () => {
    for (const n of ["a", "b"]) {
      bindGenerationTask(n, startGenerationClick({}));
      bindGeneratedStory(n, n);
      await trackReadyStory({ ...ready, storyId: n });
    }
    expect(send).toHaveBeenCalledTimes(4);
    expect(send.mock.calls[0][1].generation_id).not.toBe(send.mock.calls[2][1].generation_id);
  });

  it("does not report expired attempts on a later history visit", async () => {
    vi.useFakeTimers();
    bindGenerationTask(task, startGenerationClick({}));
    bindGeneratedStory(task, storyId);
    vi.advanceTimersByTime(8 * 86400000);
    await trackReadyStory(ready);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stops when a blocked preference store cannot rule out a prior opt-out", async () => {
    vi.resetModules();
    const tracker = await import("@/lib/story-generation-analytics");
    vi.stubGlobal("window", { location: new URL("https://storybloom.test/"), a7s: send, get localStorage() { throw Error("blocked"); } });
    send.mockImplementation(() => { throw Error("offline"); });
    tracker.bindGenerationTask(task, tracker.startGenerationClick({}));
    tracker.bindGeneratedStory(task, storyId);
    await tracker.trackReadyStory(ready);
    await tracker.trackReadyStory(ready);
    expect(send).not.toHaveBeenCalled();
  });
});
