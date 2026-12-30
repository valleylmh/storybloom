import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTemporaryStoryAssetUrl,
  materializeTemporaryStoryImages,
  preparePrivateImage,
} from "@/lib/client-images";

afterEach(() => {
  vi.unstubAllGlobals();
});

function installFileReaderStub() {
  class FileReaderStub {
    result: string | ArrayBuffer | null = null;
    onerror: (() => void) | null = null;
    onload: (() => void) | null = null;

    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then(
        (buffer) => {
          this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString("base64")}`;
          this.onload?.();
        },
        () => this.onerror?.(),
      );
    }
  }
  vi.stubGlobal("FileReader", FileReaderStub);
}

describe("temporary story image materialization", () => {
  it("recognizes only opaque story asset paths", () => {
    expect(isTemporaryStoryAssetUrl(`/api/story-assets/${"A".repeat(32)}`)).toBe(
      true,
    );
    expect(isTemporaryStoryAssetUrl("/api/story-assets/short")).toBe(false);
    expect(isTemporaryStoryAssetUrl("/api/audio/story")).toBe(false);
    expect(isTemporaryStoryAssetUrl("data:image/webp;base64,abc")).toBe(false);
  });

  it("converts temporary URLs to self-contained data URIs before local save", async () => {
    installFileReaderStub();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Blob(["image-bytes"], { type: "image/webp" }), {
          status: 200,
        }),
      ),
    );
    const assetUrl = `/api/story-assets/${"B".repeat(32)}`;

    const story = await materializeTemporaryStoryImages({
      storyId: "story-1",
      pages: [
        { page: 1, imageUrl: assetUrl },
        { page: 2, imageUrl: "/library/static.webp" },
      ],
    });

    expect(story.pages[0].imageUrl).toMatch(/^data:image\/webp;base64,/);
    expect(story.pages[1].imageUrl).toBe("/library/static.webp");
    expect(fetch).toHaveBeenCalledWith(assetUrl);
  });

  it("shares concurrent reads, reuses completed images and evicts replaced URLs", async () => {
    installFileReaderStub();
    const fetchImage = vi.fn(async () => new Response(new Blob(["image"], { type: "image/png" })));
    vi.stubGlobal("fetch", fetchImage);
    const cache = new Map<string, Promise<string>>();
    const page = (id: string) => ({ imageUrl: "/api/story-assets/" + id.repeat(32) });
    const save = (...ids: string[]) => materializeTemporaryStoryImages({ pages: ids.map(page) }, cache);
    await Promise.all([save("A"), save("A")]);
    await save("A", "B");
    expect(fetchImage).toHaveBeenCalledTimes(2);
    await save("C", "B");
    expect(fetchImage).toHaveBeenCalledTimes(3);
    expect(cache.has(page("A").imageUrl)).toBe(false);
    expect(cache.size).toBe(2);
  });

  it("downloads only eight images across repeated progress saves for eight pages", async () => {
    installFileReaderStub();
    const fetchImage = vi.fn(async () => new Response(new Blob(["png"], { type: "image/png" })));
    vi.stubGlobal("fetch", fetchImage);
    const cache = new Map<string, Promise<string>>();
    const pages = Array.from({ length: 8 }, (_, i) => ({
      imageUrl: "/api/story-assets/" + String(i).repeat(32),
    }));
    for (let n = 1; n <= pages.length; n++) {
      for (let progress = 0; progress < 3; progress++) {
        const saved = await materializeTemporaryStoryImages({ pages: pages.slice(0, n) }, cache);
        expect(saved.pages.every(page => page.imageUrl.startsWith("data:image/"))).toBe(true);
      }
    }
    expect(fetchImage).toHaveBeenCalledTimes(8);
    await materializeTemporaryStoryImages({ pages });
    expect(fetchImage).toHaveBeenCalledTimes(16);
  });

  it("retries failed reads on the next save", async () => {
    installFileReaderStub();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(new Blob(["image"], { type: "image/png" }))));
    const cache = new Map<string, Promise<string>>();
    const story = { pages: [{ imageUrl: "/api/story-assets/" + "D".repeat(32) }] };
    await expect(materializeTemporaryStoryImages(story, cache)).rejects.toThrow();
    expect(cache.size).toBe(0);
    expect((await materializeTemporaryStoryImages(story, cache)).pages[0].imageUrl).toMatch(/^data:image/);
  });

  it("fails the local write boundary instead of persisting an expiring URL", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));

    await expect(
      materializeTemporaryStoryImages({
        pages: [{ imageUrl: `/api/story-assets/${"C".repeat(32)}` }],
      }),
    ).rejects.toThrow("temporary-story-asset-materialization-failed");
  });
});

describe("preparePrivateImage mobile fallback", () => {
  it("falls back to compact JPEG for camera photos when canvas.toBlob cannot encode WebP", async () => {
    const context = {
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: "",
      globalCompositeOperation: "source-over",
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => context),
      toBlob: vi.fn(
        (callback: (blob: Blob | null) => void, type?: string) => {
          if (type === "image/webp") {
            callback(new Blob([new Uint8Array(500_000)], { type: "image/png" }));
            return;
          }
          if (type === "image/jpeg") {
            callback(new Blob([new Uint8Array(40_000)], { type: "image/jpeg" }));
            return;
          }
          callback(null);
        },
      ),
    };
    vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 2400, height: 1800, close: vi.fn() })),
    );

    const file = new File([new Uint8Array(100_000)], "photo.jpg", {
      type: "image/jpeg",
    });
    const prepared = await preparePrivateImage(file, {
      maxDimension: 1400,
      quality: 0.84,
    });

    expect(prepared.type).toBe("image/jpeg");
    expect(prepared.size).toBe(40_000);
  });
});
