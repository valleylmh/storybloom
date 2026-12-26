import { describe, expect, it } from "vitest";
import pages from "../cloudflare/reading/worker";

describe("localized unavailable and missing routes", () => {
  const origin = "https://storybloom.test";
  const env = {
    NEXT_PUBLIC_APP_URL: origin,
    ASSETS: {fetch: async () => new Response(null, { status: 404 })},
  };
  it.each([
    ["/en/inspiration", "zh", "zh-CN", "en", 503],
    ["/me/inspiration", "en", "zh-CN", "en", 503],
    ["/custom", "zh", "en", "zh-CN", 503],
    ["/missing", "", "en-US", "en", 404],
    ["/missing", "", "zh-CN", "zh-CN", 404],
  ] as const)("renders %s for %s, %s", async (path, cookie, language, expected, status) => {
    const response = await pages.fetch(new Request(origin + path, {
      headers: { Cookie: "storybloom_locale=" + cookie, "Accept-Language": language },
    }), env);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).toContain(`<html lang="${expected}">`);
    expect(body).toContain(expected === "en" ? 'href="/en/library"' : 'href="/library"');
  });
});
