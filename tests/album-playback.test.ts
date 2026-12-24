import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlbumPlayback } from "@/lib/reader/album-playback";

describe("album narration timing", () => {
  beforeEach(() => vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false })));
  afterEach(() => { vi.unstubAllGlobals(); });

  it("does not let cached narration overtake a turn or wait again on a paired page", async () => {
    const album = createAlbumPlayback(), { signal } = new AbortController();
    album.showing([1]);
    const ready = album.wait(2, signal);
    album.showing([]);
    album.showing([1]);
    expect(album.waitingFor(2)).toBe(true);
    album.showing([2,3]);
    await expect(ready).resolves.toBe(true);
    expect(album.wait(3, signal)).toBeUndefined();
  });

  it("ignores a late render after the listener stops or skips", async () => {
    const album = createAlbumPlayback(), controller = new AbortController();
    const ready = album.wait(2, controller.signal);
    controller.abort();
    album.showing([2]);
    await expect(ready).resolves.toBe(false);
    expect(album.waitingFor(2)).toBe(false);
  });

  it("stops on a failed render and permits a successful manual retry", async () => {
    const album = createAlbumPlayback(), { signal } = new AbortController();
    const ready = album.wait(2,signal);
    album.showing([2],false);
    await expect(ready).resolves.toBe(false);
    await expect(album.wait(2,signal)).resolves.toBe(false);
    album.showing([2]);
    expect(album.wait(2,signal)).toBeUndefined();
  });

  it("keeps background listening independent of suspended animation frames", async () => {
    const album = createAlbumPlayback(), { signal } = new AbortController();
    const ready = album.wait(2, signal);
    Object.assign(document, {hidden:true});
    document.dispatchEvent(new Event("visibilitychange"));
    await expect(ready).resolves.toBe(true);
    expect(album.wait(3, signal)).toBeUndefined();
  });
});
