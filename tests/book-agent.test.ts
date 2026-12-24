import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOOK_AGENT_DOCKED_STORAGE_KEY,
  buildBookAgentFlightArc,
  buildCreationSuggestion,
  extractAgeFromQuery,
  getBookAgentCatalog,
  getBookAgentEntryByContentId,
  searchLibraryBooksForAgent,
} from "@/lib/library/book-agent-catalog";
import { readStoryCreationParameters } from "@/lib/story-creation-url";
import { POST } from "@/app/api/library/agent/route";

let ipCounter = 1;
function makeAgentRequest(body: unknown, ipOverride?: string) {
  const ip = ipOverride ?? `198.51.100.${ipCounter++}`;
  return new Request("https://storybloom.test/api/library/agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("book-agent catalog retrieval", () => {
  it("indexes published library books with valid metadata and paths", () => {
    const catalog = getBookAgentCatalog();
    expect(catalog.length).toBeGreaterThan(100);
    for (const entry of catalog.slice(0, 25)) {
      expect(entry.contentId).toBe(`${entry.seriesId}/${entry.id}`);
      expect(entry.href).toMatch(/^\/library\//);
      expect(entry.enHref).toMatch(/^\/en\/library\//);
      expect(entry.ageRange.min).toBeGreaterThanOrEqual(0);
      expect(entry.ageRange.max).toBeGreaterThanOrEqual(entry.ageRange.min);
      expect(getBookAgentEntryByContentId(entry.contentId)?.title).toBe(
        entry.title,
      );
    }
  });

  it("extracts Chinese and English child ages accurately", () => {
    expect(extractAgeFromQuery("4岁怕黑睡前读哪本？")).toBe(4);
    expect(extractAgeFromQuery("六岁孩子幼小衔接绘本")).toBe(6);
    expect(extractAgeFromQuery("4-6岁汽车科普")).toBe(5);
    expect(extractAgeFromQuery("Books for a 5-year-old who loves trains")).toBe(5);
    expect(extractAgeFromQuery("toddler bedtime story")).toBe(3);
    expect(extractAgeFromQuery("恐龙绘本")).toBeNull();
  });

  it("retrieves strong grounded matches for scenario + age queries", () => {
    const result = searchLibraryBooksForAgent("4岁怕黑睡前读哪本？", {
      locale: "zh",
      limit: 6,
    });
    expect(result.extractedAge).toBe(4);
    expect(result.strongMatch).toBe(true);
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches[0]?.book.contentId).toBe(
      "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
    );
    expect(result.matches[0]?.ageFit).toBe("exact");

    // Regression: "4岁怕黑" without "睡前" should still rank the night-light book #1.
    const darkOnly = searchLibraryBooksForAgent("4岁怕黑", {
      locale: "zh",
      limit: 6,
    });
    expect(darkOnly.strongMatch).toBe(true);
    expect(darkOnly.matches[0]?.book.contentId).toBe(
      "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
    );

    const shyOnly = searchLibraryBooksForAgent("孩子害羞不敢打招呼", {
      locale: "zh",
      limit: 6,
    });
    expect(shyOnly.strongMatch).toBe(true);
    expect(shyOnly.matches[0]?.book.contentId).toBe(
      "richang/na-sheng-ni-hao-cang-zai-bei-hou",
    );
  });

  it("prioritizes idiom books for teamwork/honesty idiom queries", () => {
    const result = searchLibraryBooksForAgent("讲团结或诚实的成语故事", {
      locale: "zh",
      limit: 6,
    });
    expect(result.strongMatch).toBe(true);
    expect(result.matches.length).toBeGreaterThanOrEqual(3);
    const topSeries = result.matches.slice(0, 3).map((m) => m.book.seriesId);
    expect(topSeries.some((id) => id === "chengyu")).toBe(true);
  });

  it("supports English queries with age and scenario matching", () => {
    const result = searchLibraryBooksForAgent(
      "Bedtime story for a 4-year-old afraid of the dark",
      { locale: "en", limit: 6 },
    );
    expect(result.extractedAge).toBe(4);
    expect(result.strongMatch).toBe(true);
    expect(result.matches.some((m) => m.book.contentId === "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma")).toBe(
      true,
    );
  });

  it("returns zero-match and valid creation handoff for uncataloged topics", () => {
    const result = searchLibraryBooksForAgent("有没有关于看牙医的绘本？", {
      locale: "zh",
      limit: 6,
    });
    expect(result.strongMatch).toBe(false);
    expect(result.matches).toHaveLength(0);
    expect(result.missingTopicLabel).toBe("看牙医");

    const suggestionZh = buildCreationSuggestion("有没有关于看牙医的绘本？", "zh");
    expect(suggestionZh.href).toMatch(/^\/#story-creation\?/);
    const zhParams = readStoryCreationParameters(
      new URL(suggestionZh.href, "https://storybloom.test"),
    );
    expect(zhParams.get("mode")).toBe("minimal");
    expect(zhParams.get("idea")).toBe(suggestionZh.prompt);

    const suggestionEn = buildCreationSuggestion(
      "Any books about visiting the dentist?",
      "en",
    );
    expect(suggestionEn.href).toMatch(/^\/en#story-creation\?/);
    const enParams = readStoryCreationParameters(
      new URL(suggestionEn.href, "https://storybloom.test"),
    );
    expect(enParams.get("mode")).toBe("minimal");
    expect(enParams.get("idea")).toBe(suggestionEn.prompt);
  });

  it("detects partial catalog gap alongside related habit matches", () => {
    const result = searchLibraryBooksForAgent("不爱刷牙/好习惯绘本", {
      locale: "zh",
      limit: 6,
    });
    expect(result.strongMatch).toBe(true);
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.missingTopicLabel).toBe("刷牙");

    const flightResult = searchLibraryBooksForAgent("坐飞机", {
      locale: "zh",
      limit: 6,
    });
    expect(flightResult.matches.length).toBeGreaterThan(0);
    expect(flightResult.missingTopicLabel).toBe("坐飞机");
  });
});

describe("POST /api/library/agent", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.CPA_API_KEY;
    delete process.env.CPA_BASE_URL;
    delete process.env.AGNES_API_KEY;
    delete process.env.LIBRARY_AGENT_PROVIDER;
    delete process.env.LIBRARY_AGENT_MODEL;
    delete process.env.MAGPIE_IMAGE_MCP_URL;
    delete process.env.MAGPIE_IMAGE_GATEWAY_KEY;
    delete process.env.BAILIAN_TOKEN_KEY;
    delete process.env.DASHSCOPE_TOKEN_KEY;
    delete process.env.STORY_TEXT_PROVIDER;
    delete process.env.TEXT_MODEL_PROVIDER;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("validates request body with Zod and rejects malformed payloads", async () => {
    const emptyRes = await POST(makeAgentRequest({ query: "   " }));
    expect(emptyRes.status).toBe(400);

    const longRes = await POST(makeAgentRequest({ query: "a".repeat(301) }));
    expect(longRes.status).toBe(400);

    const tooMuchHistoryRes = await POST(
      makeAgentRequest({
        query: "睡前绘本",
        history: [
          { role: "user", content: "1" },
          { role: "assistant", content: "2" },
          { role: "user", content: "3" },
          { role: "assistant", content: "4" },
          { role: "user", content: "5" },
        ],
      }),
    );
    expect(tooMuchHistoryRes.status).toBe(400);

    const badJsonRes = await POST(makeAgentRequest("{not-valid-json"));
    expect(badJsonRes.status).toBe(400);
  });

  it("returns deterministic catalog recommendations grounded in real books when LLM is unconfigured", async () => {
    const response = await POST(
      makeAgentRequest({ query: "4岁怕黑睡前读哪本？", locale: "zh" }),
    );
    expect(response.status).toBe(200);
    const data = await response.json();

    expect(data.source).toBe("catalog");
    expect(typeof data.reply).toBe("string");
    expect(data.reply.length).toBeGreaterThan(0);
    expect(data.recommendations.length).toBeGreaterThan(0);
    expect(data.createSuggestion).toBeNull();

    for (const rec of data.recommendations) {
      const entry = getBookAgentEntryByContentId(rec.contentId);
      expect(entry).not.toBeNull();
      expect(rec.href).toBe(entry?.href);
      expect(rec.title).toBe(entry?.title);
      expect(typeof rec.reason).toBe("string");
      expect(typeof rec.coReadingTip).toBe("string");
    }
  });

  it("returns createSuggestion when no catalog match exists (zh & en)", async () => {
    const zhRes = await POST(
      makeAgentRequest({ query: "有没有关于恐龙的绘本？", locale: "zh" }),
    );
    expect(zhRes.status).toBe(200);
    const zhData = await zhRes.json();
    expect(zhData.source).toBe("catalog");
    expect(zhData.recommendations).toEqual([]);
    expect(zhData.createSuggestion).not.toBeNull();
    expect(zhData.createSuggestion.href).toMatch(/^\/#story-creation\?/);

    const enRes = await POST(
      makeAgentRequest({
        query: "Any picture books about dinosaurs?",
        locale: "en",
      }),
    );
    expect(enRes.status).toBe(200);
    const enData = await enRes.json();
    expect(enData.source).toBe("catalog");
    expect(enData.recommendations).toEqual([]);
    expect(enData.createSuggestion).not.toBeNull();
    expect(enData.createSuggestion.href).toMatch(/^\/en#story-creation\?/);
  });

  it("politely refuses off-topic requests without recommending books or creation", async () => {
    const res = await POST(
      makeAgentRequest({ query: "帮我写一段Python代码爬虫", locale: "zh" }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.source).toBe("catalog");
    expect(data.recommendations).toEqual([]);
    expect(data.createSuggestion).toBeNull();
    expect(data.reply).toContain("选书助手");
  });

  it("strictly filters out hallucinated LLM book IDs and hydrates real catalog links", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "https://llm.example.test/v1";

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "这本小灯绘本特别适合4岁怕黑的孩子睡前共读。",
                  picks: [
                    {
                      contentId: "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
                      reason: "温柔回应孩子对影子的害怕，一起决定留一盏小灯。",
                      coReadingTip: "读完后和孩子一起挑选今晚要留的小夜灯。",
                    },
                    {
                      contentId: "fake/hallucinated-night-book",
                      reason: "一本不存在的书。",
                    },
                  ],
                  suggestCreate: false,
                  createPrompt: null,
                  offTopic: false,
                }).replace("小夜灯", '"小夜灯"'),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await POST(
      makeAgentRequest({ query: "4岁怕黑睡前读哪本？", locale: "zh" }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.source).toBe("llm");
    expect(data.recommendations).toHaveLength(1);
    expect(data.recommendations[0]).toMatchObject({
      contentId: "richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
      href: "/library/richang/jin-wan-de-xiao-deng-ke-yi-liang-zhe-ma",
    });
  });

  it("gracefully falls back to catalog response if LLM returns invalid JSON", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "https://llm.example.test/v1";

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "not valid json at all" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await POST(
      makeAgentRequest({ query: "4岁怕黑睡前读哪本？", locale: "zh" }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.source).toBe("catalog");
    expect(data.recommendations.length).toBeGreaterThan(0);
  });
  it("routes Book Finder through Magpie without changing the story provider", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.LIBRARY_AGENT_PROVIDER = "magpie";
    process.env.LIBRARY_AGENT_MODEL = "auto/deepseek-v4.1-flash";
    process.env.MAGPIE_IMAGE_MCP_URL = "https://gateway.example.test/mcp/magpie/image";
    process.env.MAGPIE_IMAGE_GATEWAY_KEY = "{{SECRET_45xbhkni}}";
    const send = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      choices: [{message: {content: JSON.stringify({
        reply: "Try this book.",
        picks: [{contentId: "chengyu/shou-zhu-dai-tu", reason: "A story about patience."}],
      })}}],
    }));
    const result = await POST(makeAgentRequest({ query: "守株待兔" }));
    expect((await result.json()).source).toBe("llm");
    const [url, options] = send.mock.calls[0];
    expect(options?.redirect).toBe("manual");
    expect(url).toBe("https://gateway.example.test/v1/chat/completions");
    expect(JSON.parse(String(options?.body)).model).toBe("auto/deepseek-v4.1-flash");
    expect(process.env.STORY_TEXT_PROVIDER).toBe("agnes");
  });

  it("serves grounded results during Retry-After and resumes model calls afterwards", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "unit-test";
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const send = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, {status: 429, headers: {"Retry-After": "58"}}))
      .mockResolvedValueOnce(Response.json({choices: [{message: {content: JSON.stringify({
        reply: "Try this book.",
        picks: [{contentId: "chengyu/shou-zhu-dai-tu", reason: "A story about patience."}],
      })}}]}));
    const ask = async () => (await POST(makeAgentRequest({ query: "守株待兔" }))).json();
    expect((await ask()).source).toBe("catalog");
    clock.mockReturnValue(now + 57000);
    expect((await ask()).recommendations[0].contentId).toBe("chengyu/shou-zhu-dai-tu");
    expect(send).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 58000);
    expect((await ask()).source).toBe("llm");
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe("LibraryBookAgent dock flight helpers", () => {
  it("uses the expected persistence key and produces a curved upward arc from start to header target", () => {
    expect(BOOK_AGENT_DOCKED_STORAGE_KEY).toBe("storybloom.book-agent-docked");
    const arc = buildBookAgentFlightArc(1180, 740, 760, 42);
    expect(arc.p0x).toBe(1180);
    expect(arc.p0y).toBe(740);
    expect(arc.p4x).toBe(760);
    expect(arc.p4y).toBe(42);
    // Midpoint rises cleanly between start and end and curves slightly outward
    expect(arc.p2y).toBeLessThan(arc.p0y);
    expect(arc.p2y).toBeGreaterThan(arc.p4y);
    expect(arc.p2x).toBeLessThan((arc.p0x + arc.p4x) / 2);

    // Reverse arc (header back down to bottom-right floating position)
    const reverse = buildBookAgentFlightArc(760, 42, 1180, 740);
    expect(reverse.p0x).toBe(760);
    expect(reverse.p0y).toBe(42);
    expect(reverse.p4x).toBe(1180);
    expect(reverse.p4y).toBe(740);
    expect(reverse.p2y).toBeGreaterThan(reverse.p0y);
    expect(reverse.p2y).toBeLessThan(reverse.p4y);
  });

  it("wires pointer dragging, touch-hidden dismiss button, and drawer dock control", () => {
    const tsx = fs.readFileSync(
      path.join(process.cwd(), "src/components/library/LibraryBookAgent.tsx"),
      "utf8",
    );
    const css = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/library/LibraryBookAgent.module.css",
      ),
      "utf8",
    );

    expect(tsx).toContain("storybloom.book-agent-pos");
    expect(tsx).toContain("DRAG_THRESHOLD_PX = 6");
    expect(tsx).toContain("onPointerDown={handleOrbPointerDown}");
    expect(tsx).toContain("onPointerMove={handleOrbPointerMove}");
    expect(tsx).toContain("onPointerUp={finishOrbDrag}");
    expect(tsx).toContain("onPointerCancel={finishOrbDrag}");
    expect(tsx).toContain("收起到顶部搜索栏");
    expect(tsx).toContain("Dock to search bar");
    expect(tsx).toContain('from "@/components/i18n/LocaleProvider"');
    expect(tsx).toContain("propLocale ?? appLocale");

    expect(tsx).toContain("BOOK_AGENT_OPEN_EVENT");
    expect(tsx).toContain("export function AiBotIcon");

    expect(css).toContain("touch-action: none;");
    expect(css).toContain("@media (hover: none), (max-width: 680px)");
    expect(css).not.toContain("opacity: 0.85;");
    expect(css).not.toContain(".triggerWrap,\n  .headerSlot .dockedBtn,");
  });
});
