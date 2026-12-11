import { afterEach, describe, expect, it, vi } from "vitest";

const ASSET_BASE = "https://assets.valleylmh.vip";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("library-assets helper", () => {
  it("keeps canonical /library paths when NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL", "");
    vi.resetModules();
    const mod = await import("@/lib/library-assets");

    expect(mod.getLibraryAssetBaseUrl()).toBe("");
    expect(mod.getLibraryAssetOrigin()).toBeUndefined();
    expect(mod.libraryAssetUrl("/library/chengyu/shou-zhu-dai-tu/1.webp")).toBe(
      "/library/chengyu/shou-zhu-dai-tu/1.webp",
    );
    expect(mod.toLibraryAssetPath("/library/chengyu/shou-zhu-dai-tu/1.webp")).toBe(
      "/library/chengyu/shou-zhu-dai-tu/1.webp",
    );
    expect(mod.libraryAssetCrossOrigin("/library/chengyu/shou-zhu-dai-tu/1.webp")).toBeUndefined();
  });

  it("rewrites only library image/audio assets when configured and round-trips cleanly", async () => {
    vi.stubEnv("NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL", `${ASSET_BASE}/`);
    vi.resetModules();
    const mod = await import("@/lib/library-assets");

    expect(mod.getLibraryAssetBaseUrl()).toBe(ASSET_BASE);
    expect(mod.getLibraryAssetOrigin()).toBe(ASSET_BASE);

    const webp = "/library/chengyu/shou-zhu-dai-tu/1.webp";
    const mp3 = "/library/richang/lan-ping-guo/zh-1234567890abcdef.mp3";
    expect(mod.libraryAssetUrl(webp)).toBe(`${ASSET_BASE}${webp}`);
    expect(mod.libraryAssetUrl(mp3)).toBe(`${ASSET_BASE}${mp3}`);
    expect(mod.toLibraryAssetPath(`${ASSET_BASE}${webp}`)).toBe(webp);
    expect(mod.toLibraryAssetPath(`${ASSET_BASE}${mp3}`)).toBe(mp3);
    expect(mod.libraryAssetCrossOrigin(`${ASSET_BASE}${webp}`)).toBe("anonymous");

    // Non-asset library routes, other directories, traversal, and foreign origins are untouched.
    expect(mod.libraryAssetUrl("/library/chengyu/shou-zhu-dai-tu")).toBe(
      "/library/chengyu/shou-zhu-dai-tu",
    );
    expect(mod.libraryAssetUrl("/gift-books/summer-pocket/cover.webp")).toBe(
      "/gift-books/summer-pocket/cover.webp",
    );
    expect(mod.libraryAssetUrl("/library/../icons/icon-192.png")).toBe(
      "/library/../icons/icon-192.png",
    );
    expect(mod.toLibraryAssetPath("https://evil.example/library/chengyu/a/1.webp")).toBe(
      "https://evil.example/library/chengyu/a/1.webp",
    );
  });

  it("allows configured CDN library URLs in share-store and normalizes back for miniprogram export", async () => {
    vi.stubEnv("NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL", ASSET_BASE);
    vi.resetModules();

    const { isAllowedShareImageUrl } = await import("@/lib/share-store");
    const { publicMediaPath } = await import("../scripts/lib/miniprogram-content");

    const cdnUrl = `${ASSET_BASE}/library/chengyu/shou-zhu-dai-tu/1.webp`;
    expect(isAllowedShareImageUrl(cdnUrl)).toBe(true);
    expect(isAllowedShareImageUrl("https://evil.example/library/chengyu/shou-zhu-dai-tu/1.webp")).toBe(false);
    expect(isAllowedShareImageUrl(`${ASSET_BASE}/library/../secret.webp`)).toBe(false);

    expect(publicMediaPath(cdnUrl)).toBe("library/chengyu/shou-zhu-dai-tu/1.webp");
  });
});
