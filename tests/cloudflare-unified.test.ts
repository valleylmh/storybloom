import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import pages from "../cloudflare/studio/static";

const read = (file: string) => readFileSync("cloudflare/studio/" + file, "utf8");
const origin = "https://storybloom.valleylmh.vip";

describe("unified StoryBloom Worker", () => {
  it("localizes unavailable routes and missing pages without caching user preferences", async () => {
    const env = { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
    for (const path of ["/en/inspiration", "/me/inspiration", "/custom", "/missing"]) {
      const response = await pages.fetch(new Request(origin + path, { headers: {Cookie: "storybloom_locale=en"} }), env);
      expect(response.status).toBe(path === "/missing" ? 404 : 503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toContain('href="/en/library"');
    }
  });

  it("owns both the assets and its queue without a reading service", () => {
    const production = JSON.parse(read("production.jsonc"));
    const preview = JSON.parse(read("wrangler.jsonc"));
    expect(production.name).toBe("storybloom");
    expect(production.services).toBeUndefined();
    expect(production.assets.binding).toBe("ASSETS");
    expect(production.queues.consumers[0].queue).toBe(production.queues.producers[0].queue);
    expect(preview.queues.consumers[0].queue).not.toBe(production.queues.consumers[0].queue);
    expect(preview.r2_buckets[0].binding).toBe("PRIVATE_ILLUSTRATIONS");
    expect(preview.r2_buckets[0].bucket_name).not.toBe(production.r2_buckets[0].bucket_name);
    expect(preview.vars.PREVIEW_HOST).toBeUndefined();
    expect(production.keep_vars).toBe(true);
    expect(preview.vars.STUDIO_MODE).toBe("preview");
    expect(production.vars.PREVIEW_HOST).toBeUndefined();
  });

  it("uses assets-first only for public static directories", () => {
    const rules = JSON.parse(read("production.jsonc")).assets.run_worker_first;
    expect(rules).toEqual(JSON.parse(read("wrangler.jsonc")).assets.run_worker_first);
    expect(rules[0]).toBe("/*");
    expect(rules).toContain("!/_next/static/*");
    expect(rules).toContain("!/fonts/*");
    expect(rules).toContain("!/icons/*");
    expect(rules.slice(1).every((rule: string) =>
      /^!\/(_next\/static|fonts|icons|characters|downloads|gift-books|sample-books|social|support)\/\*$/.test(rule)
    )).toBe(true);
  });

  it.each(["/", "/custom", "/me/books", "/library", "/library/chengyu/shou-zhu-dai-tu", "/en/library"])(
    "serves HTML and client navigations for %s from the same binding", async path => {
      const fetch = vi.fn(async (_req: Request) => new Response("ok"));
      for (const rsc of [false, true]) {
        const headers = new Headers({ cookie: "private=test", authorization: "Bearer test" });
        if (rsc) headers.set("RSC", "1");
        const result = await pages.fetch(new Request(origin + path, {headers}), {ASSETS:{fetch}});
        const request = fetch.mock.calls.at(-1)![0];
        expect(new URL(request.url).pathname).toBe("/__reading" + (path === "/" ? "/index" : path) + (rsc ? ".rsc" : ".html"));
        expect(request.headers.has("authorization")).toBe(false);
        expect(request.headers.has("cookie")).toBe(false);
        expect(result.headers.get("content-type")).toContain(rsc ? "text/x-component" : "text/html");
        expect(result.headers.get("x-storybloom-mode")).toBe("unified");
      }
    },
  );

  it("blocks direct artifact and private API paths in the static handler", async () => {
    const fetch = vi.fn();
    for (const path of ["/__reading/me.html", "/api/generate", "/api/story-assets/example"]) {
      const result = await pages.fetch(new Request(origin + path), { ASSETS: { fetch } });
      expect(result.ok).toBe(false);
      expect(result.headers.get("cache-control")).toBe("no-store");
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("does not proxy media to a default host or recursively back to the app", async () => {
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  try {
    const path = "/library/qiche/book/1.webp";
    const request = new Request(origin + path);
    for (const base of [undefined, origin]) {
      const response = await pages.fetch(request, {
        ASSETS: { fetch: network }, NEXT_PUBLIC_APP_URL: origin, NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL: base,
      });
      expect(response.status).toBe(404);
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the configured media host and forwards ranges without forwarding credentials", async () => {
  const network = vi.fn(async () => new Response("a", { status: 206, headers: { "content-range": "bytes 0-0/10" } }));
  vi.stubGlobal("fetch", network);
  try {
    const path = "/library/qiche/book/demo.mp3";
    const response = await pages.fetch(new Request(origin + path, {
      headers: { Range: "bytes=0-0", Cookie: "private=hidden", Authorization: "Bearer test" },
    }), { ASSETS: { fetch: network }, NEXT_PUBLIC_APP_URL: origin, NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL: "https://cdn.example.org" });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-0/10");
    expect(network).toHaveBeenCalledWith("https://cdn.example.org" + path, {
      method: "GET", headers: new Headers({ Range: "bytes=0-0" }), redirect: "manual",
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
