import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextFetchEvent } from "next/server";
import {
  A7S_COLLECT_ENDPOINT,
  shouldReportA7sCrawler,
} from "@/lib/a7s-crawler";
import { middleware } from "@/middleware";

const ORIGIN = "https://storybloom.valleylmh.vip";
const ORIGINAL_A7S_KEY = process.env.A7S_SECRET_KEY;

afterEach(() => {
  if (ORIGINAL_A7S_KEY === undefined) {
    delete process.env.A7S_SECRET_KEY;
  } else {
    process.env.A7S_SECRET_KEY = ORIGINAL_A7S_KEY;
  }
  vi.restoreAllMocks();
});

function createFetchEvent() {
  const pending: Promise<unknown>[] = [];
  const waitUntil = vi.fn((promise: Promise<unknown>) => {
    pending.push(promise);
  });
  return {
    event: { waitUntil } as unknown as NextFetchEvent,
    waitUntil,
    flush: () => Promise.all(pending),
  };
}

describe("A7s server-side AI crawler reporting", () => {
  it("matches automated user agents on pages and crawl files, skipping assets and APIs", () => {
    expect(
      shouldReportA7sCrawler(
        "/library/chengyu/shou-zhu-dai-tu",
        "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      ),
    ).toBe(true);
    expect(shouldReportA7sCrawler("/robots.txt", "ClaudeBot/1.0")).toBe(true);
    expect(shouldReportA7sCrawler("/sitemap.xml", "PerplexityBot/1.0")).toBe(true);
    expect(shouldReportA7sCrawler("/llms.txt", "OAI-SearchBot/1.0")).toBe(true);

    expect(
      shouldReportA7sCrawler(
        "/library/chengyu/shou-zhu-dai-tu",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      ),
    ).toBe(false);
    expect(shouldReportA7sCrawler("/library/cover.webp", "GPTBot/1.2")).toBe(false);
    expect(shouldReportA7sCrawler("/audio/book.mp3", "ClaudeBot/1.0")).toBe(false);
    expect(shouldReportA7sCrawler("/api/generate", "GPTBot/1.2")).toBe(false);
  });

  it("excludes private routes and strips story parameters and referrer paths", async () => {
    process.env.A7S_SECRET_KEY = "test-only";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 202 }));
    const { event, flush } = createFetchEvent();
    const headers = { "user-agent": "GPTBot/1.2", referer: ORIGIN + "/s/private" };
    for (const path of ["/login", "/me/books", "/s/private", "/?book=private", "/en?task=private", "/library/my-books/private", "/library/reading"]) {
      middleware(new NextRequest(ORIGIN + path, { headers }), event);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    middleware(new NextRequest(ORIGIN + "/library?idea=private", { headers }), event);
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][1]?.body)).not.toContain("private");
  });

  it("does not report when A7S_SECRET_KEY is not configured", () => {
    delete process.env.A7S_SECRET_KEY;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { event, waitUntil } = createFetchEvent();

    const response = middleware(
      new NextRequest(`${ORIGIN}/library`, {
        headers: { "user-agent": "GPTBot/1.2" },
      }),
      event,
    );

    expect(response.status).toBe(200);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reports AI crawler page visits asynchronously via waitUntil without blocking", async () => {
    process.env.A7S_SECRET_KEY = "a7s_sk_test_placeholder";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ accepted: 1 }), { status: 202 }));
    const { event, waitUntil, flush } = createFetchEvent();

    const response = middleware(
      new NextRequest(`${ORIGIN}/library/chengyu/shou-zhu-dai-tu`, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
          "x-forwarded-for": "203.0.113.10, 10.0.0.1",
          referer: "https://www.perplexity.ai/",
        },
      }),
      event,
    );

    expect(response.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await flush();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchSpy.mock.calls[0]!;
    expect(endpoint).toBe(A7S_COLLECT_ENDPOINT);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: "Bearer a7s_sk_test_placeholder",
      "Content-Type": "application/json",
    });

    const body = JSON.parse(String(init?.body)) as {
      events: Array<Record<string, unknown>>;
    };
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      u: `${ORIGIN}/library/chengyu/shou-zhu-dai-tu`,
      ua: "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
      ip: "203.0.113.10",
      r: "https://www.perplexity.ai/",
      st: 0,
    });
    expect(typeof body.events[0]?.t).toBe("number");
  });

  it("preserves original URL and 308 status on legacy redirects and swallows network failures", async () => {
    process.env.A7S_SECRET_KEY = "a7s_sk_test_placeholder";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network down"));
    const { event, waitUntil, flush } = createFetchEvent();

    const response = middleware(
      new NextRequest(`${ORIGIN}/en/library/chengyu`, {
        headers: {
          "user-agent": "ClaudeBot/1.0",
          "cf-connecting-ip": "198.51.100.7",
        },
      }),
      event,
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/library/chinese-idioms`);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(flush()).resolves.toBeDefined();

    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)) as {
      events: Array<Record<string, unknown>>;
    };
    expect(body.events[0]).toMatchObject({
      u: `${ORIGIN}/en/library/chengyu`,
      ip: "198.51.100.7",
      st: 308,
    });
  });
});
