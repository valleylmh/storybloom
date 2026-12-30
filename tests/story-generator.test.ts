import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeStoryProtagonist,
  inferChildNameFromStoryIdea,
  matchStoryProtagonist,
} from "@/lib/story-input";
import {
  generateStoryText,
  getStoryTextEndpoint,
  getStoryTextModelLabel,
} from "@/lib/story-generator";
import type { StoryInput, StoryPage } from "@/types";

const envKeys = [
  "STORY_TEXT_MAGPIE_PRIMARY_MODEL",
  "STORY_TEXT_MAGPIE_FALLBACK_MODEL",
  "MAGPIE_IMAGE_MCP_URL",
  "MAGPIE_IMAGE_GATEWAY_KEY",
  "STORY_TEXT_PROVIDER",
  "TEXT_MODEL_PROVIDER",
  "STORY_TEXT_MODEL",
  "STORY_TEXT_MAX_ATTEMPTS",
  "STORY_TEXT_TIMEOUT_MS",
  "CPA_TEXT_TIMEOUT_MS",
  "CPA_API_KEY",
  "CPA_BASE_URL",
  "AGNES_API_KEY",
  "BAILIAN_TOKEN_KEY",
  "DASHSCOPE_TOKEN_KEY",
  "BAILIAN_TEXT_BASE_URL",
] as const;
const originalEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]]),
);

const soloSleepInput: StoryInput = {
  childName: "童童",
  ageGroup: "4-5",
  theme: "custom",
  customTheme: "童童的第一次一个人在一个房间睡觉",
  style: "fairytale",
  language: "zh-en",
};

const unrelatedTemplateWords =
  /彩虹桥|麻雀|戴围巾的小刺猬|落叶|屋顶花园|会发光的小信|会唱歌的贝壳|秘密花园|小种子/;

function createModelPages(kind: "aligned" | "unrelated"): StoryPage[] {
  const alignedChinese = [
    "童童的安稳小夜晚",
    "晚上，童童准备第一次一个人在自己的房间睡觉。",
    "房间安静下来，童童抱着玩偶看看熟悉的小床。",
    "童童自己拉好被子，慢慢呼吸，让紧张一点点变小。",
    "门边传来轻响，童童发现只是风碰到了小挂饰。",
    "童童告诉自己房间很安全，也可以慢慢入睡。",
    "月光落在枕边，童童终于安心地睡着了。",
    "早晨醒来，童童为第一次独自睡觉感到骄傲。",
  ];
  const unrelatedChinese = [
    "童童的彩虹桥",
    "童童来到一座彩虹桥前。",
    "一只麻雀邀请童童去找宝藏。",
    "童童沿着彩虹向前走。",
    "大风吹走了发光的信。",
    "童童和刺猬拨开落叶。",
    "大家终于找到了秘密花园。",
    "童童学会了勇敢迈步。",
  ];
  const chinese = kind === "aligned" ? alignedChinese : unrelatedChinese;

  return chinese.map((zhText, index) => ({
    page: index + 1,
    zhText,
    enText:
      kind === "aligned"
        ? `A grounded bedroom story moment ${index + 1}.`
        : `An unrelated rainbow adventure ${index + 1}.`,
    illustrationPrompt:
      kind === "aligned"
        ? "A concrete bedtime scene in the same familiar bedroom, no text in image"
        : "A magical rainbow bridge adventure, no text in image",
    castIds: [],
  }));
}

function createFirstPersonModelPages(): StoryPage[] {
  return Array.from({ length: 8 }, (_, index) => ({
    page: index + 1,
    zhText:
      index === 0
        ? "我开始准备迎接大班的新学期。"
        : `我把第 ${index + 1} 个开学准备小步骤做好了。`,
    enText:
      index === 0
        ? "I started getting ready for my new kindergarten year."
        : `I completed school preparation step ${index + 1} in my own way.`,
    illustrationPrompt:
      "A concrete kindergarten preparation scene with a school bag, classroom props, visible action, and no text in image",
    castIds: [],
  }));
}

function mockCpaStory(
  coverTitle: string,
  pages: StoryPage[],
) {
  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ coverTitle, pages }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  envKeys.forEach((key) => {
    const value = originalEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("one-sentence story input", () => {
  it("does not include the possessive particle in a Chinese child name", () => {
    expect(
      inferChildNameFromStoryIdea(
        "童童的第一次一个人在一个房间睡觉",
        "zh",
      ),
    ).toBe("童童");
    expect(inferChildNameFromStoryIdea("小满第一次独自睡觉", "zh")).toBe(
      "小满",
    );
  });

  it("uses a first-person fallback when the sentence has no child name", () => {
    expect(inferChildNameFromStoryIdea("第一次独自睡觉", "zh")).toBe("我");
    expect(inferChildNameFromStoryIdea("a trip to the moon", "en")).toBe("I");
  });

  it("ignores a leading time phrase before inferring the child name", () => {
    expect(
      inferChildNameFromStoryIdea(
        "今天童童去小区泳池玩水玩得非常开心",
        "zh",
      ),
    ).toBe("童童");
    expect(
      inferChildNameFromStoryIdea(
        "周末，小满在公园第一次学会骑自行车",
        "zh",
      ),
    ).toBe("小满");
  });

  it("infers a protagonist name from natural Chinese descriptions", () => {
    expect(
      analyzeStoryProtagonist(
        "我想给童童讲一个关于第一次独自睡觉的故事",
        "zh",
      ),
    ).toMatchObject({
      candidateName: "童童",
      confidence: "high",
      source: "context-name",
    });
    expect(
      analyzeStoryProtagonist("故事的主角叫小满，她第一次自己骑车", "zh"),
    ).toMatchObject({
      candidateName: "小满",
      confidence: "high",
      source: "explicit-name",
    });
    expect(
      analyzeStoryProtagonist("妈妈陪女儿童童第一次去上学", "zh"),
    ).toMatchObject({
      candidateName: "童童",
      confidence: "high",
      source: "relationship-name",
    });
    expect(
      analyzeStoryProtagonist(
        "童童快开学了，即将是上大班的小哥哥了",
        "zh",
      ),
    ).toMatchObject({
      candidateName: "童童",
      confidence: "high",
      source: "leading-name",
    });
  });

  it("does not mistake a generic family role for a child name", () => {
    expect(analyzeStoryProtagonist("孩子第一次独自睡觉", "zh").candidateName).toBeNull();
    expect(analyzeStoryProtagonist("妈妈带孩子去公园", "zh").candidateName).toBeNull();
  });

  it("returns structured confidence and only auto-matches one saved character", () => {
    const analysis = analyzeStoryProtagonist(
      "今天童童去小区泳池玩水玩得非常开心",
      "zh",
    );
    expect(analysis).toEqual({
      candidateName: "童童",
      normalizedName: "童童",
      confidence: "high",
      source: "leading-name",
    });
    expect(
      matchStoryProtagonist(analysis, [
        { id: "one", display_name: "童童" },
        { id: "two", display_name: "小满" },
      ]),
    ).toEqual({ status: "matched", characterId: "one" });
    expect(
      matchStoryProtagonist(analysis, [
        { id: "one", display_name: "童童" },
        { id: "two", display_name: "童童" },
      ]),
    ).toEqual({ status: "confirm", matchingCharacterIds: ["one", "two"] });
  });

  it("requires confirmation when no protagonist name can be inferred", () => {
    const analysis = analyzeStoryProtagonist("去小区泳池玩水", "zh");
    expect(analysis.candidateName).toBeNull();
    expect(matchStoryProtagonist(analysis, [])).toEqual({
      status: "confirm",
      matchingCharacterIds: [],
    });
  });
});

describe("custom story generation", () => {
  it("keeps a selected father adult while using the 4–5 reading level and first-person narration", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    const pages = createFirstPersonModelPages().map((page) => ({
      ...page, castIds: ["dad"],
      illustrationPrompt: "An adult father named 童童爸 wearing glasses, holding a red balloon in a park, adult height and body proportions, no text in image.",
    }));
    const fetchMock = mockCpaStory("童童爸的红气球", pages);
    const story = await generateStoryText({
      ...soloSleepInput, childName: "童童爸", customTheme: "今天很开心", narrativePerspective: "first-person",
      protagonistFamilyCharacterId: "dad",
      familyCharacters: [{ id: "child", name: "童童", relation: "孩子", appearance: "五岁孩子", isProtagonist: true },
        { id: "dad", name: "童童爸", relation: "爸爸", isProtagonist: false,
        appearance: "童童爸，爸爸，4-5 岁年龄感，保持日常发型、脸型和显著特征，穿舒适简洁的绘本服装" }],
      personalizationAnchor: {
        version: 1, displayName: "童童爸", relationship: "爸爸", referenceType: "text",
        appearance: "童童爸，爸爸，4-5 岁年龄感，保持日常发型、脸型和显著特征，穿舒适简洁的绘本服装",
        confirmedAt: "2026-11-14T00:00:00.000Z",
      },
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    expect(prompt).toContain("Reading audience age group: 4-5");
    expect(prompt).toContain("ADULT IDENTITY LOCK");
    expect(prompt).toContain("from the selected protagonist's own point of view");
    expect(prompt).toContain("confirmed protagonist id=dad");
    expect(prompt).not.toContain("4-5 岁年龄感");
    expect(prompt).not.toContain("Main character: a child named 童童爸");
    expect(story.pages).toHaveLength(8);
    expect(story.pages[0].illustrationPrompt).toContain("adult height");
    expect(story.pages[0].illustrationPrompt).not.toContain("child hero");
    expect(story.pages[0].illustrationPrompt).not.toContain("The child should");
  });

  it.each(["child illustration", "child narration"])("repairs an adult protagonist response with %s", async (failure) => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    const validPages = createFirstPersonModelPages().map((page) => ({
      ...page, castIds: ["dad"], illustrationPrompt: "An adult father named 童童爸 in a park, adult proportions, no text in image.",
    }));
    const invalidPages = validPages.map((page) => ({
      ...page,
      ...(failure === "child illustration"
        ? { illustrationPrompt: "A 4-5 year old boy named 童童爸 stands in a doorway with a red balloon." }
        : { zhText: "我牵着爸爸的大手，今天很开心。", enText: "I hold Dad’s big hand. I feel happy." }),
    }));
    const fetchMock = vi.fn();
    for (const pages of [invalidPages, validPages]) {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ coverTitle: "童童爸的气球", pages }) } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    vi.stubGlobal("fetch", fetchMock);
    const story = await generateStoryText({
      ...soloSleepInput, childName: "童童爸", customTheme: "今天很开心", narrativePerspective: "first-person",
      protagonistFamilyCharacterId: "dad",
      familyCharacters: [{ id: "dad", name: "童童爸", relation: "爸爸", appearance: "戴眼镜的成年人", isProtagonist: true }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const repair = JSON.parse(String(fetchMock.mock.calls[1][1].body)).messages.at(-1).content;
    expect(repair).toContain("incorrectly turned the confirmed adult protagonist into a child");
    expect(story.pages[0].illustrationPrompt).toContain("An adult father named 童童爸");
  });

  it.each(["own parents", "child dialogue"])("allows an adult narrator with %s without unnecessary repair", async (context) => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    const pages = createFirstPersonModelPages().map((page) => ({
      ...page, castIds: ["dad"],
      illustrationPrompt: "An adult father named 阿明 in a park, adult proportions, no text in image.",
    }));
    pages[0] = {
      ...pages[0],
      zhText: context === "own parents" ? "我牵着爸爸的大手，陪他慢慢散步。" : "我听见孩子说：“爸爸牵我的手。”我笑着点头。",
      enText: context === "own parents" ? "I hold Dad's big hand and walk slowly with him." : 'I hear my child say, “Dad holds my hand.” I smile.',
    };
    const fetchMock = mockCpaStory("阿明的公园散步", pages);
    const story = await generateStoryText({
      ...soloSleepInput, childName: "阿明", narrativePerspective: "first-person",
      customTheme: context === "own parents" ? "阿明陪自己的爸爸去公园散步" : "阿明带孩子去公园散步",
      protagonistFamilyCharacterId: "dad",
      familyCharacters: [{ id: "dad", name: "阿明", relation: "爸爸", appearance: "戴眼镜的成年人", isProtagonist: true }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(story.pages[0].zhText).toBe(pages[0].zhText);
  });

  it("writes minimal-mode fallback narration in first person", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      ...soloSleepInput,
      narrativePerspective: "first-person",
    });
    const chineseBody = story.pages.slice(1).map((page) => page.zhText).join("\n");
    const englishBody = story.pages.slice(1).map((page) => page.enText).join("\n");

    expect(story.coverTitle).toBe("童童的第一次一个人在一个房间睡觉");
    expect(chineseBody).toContain("我");
    expect(chineseBody).not.toContain("童童");
    expect(chineseBody).not.toContain("故事里的孩子");
    expect(englishBody).toMatch(/\b(?:I|me|my)\b/);
    expect(englishBody).not.toMatch(/\bthe child\b/i);
  });

  it("does not create a malformed first-person title from an action sentence", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      ...soloSleepInput,
      childName: "童童",
      customTheme: "今天童童去小区泳池玩水玩得非常开心",
      narrativePerspective: "first-person",
    });

    expect(story.coverTitle).toBe("童童的快乐泳池日");
    expect(story.coverTitle).not.toContain("我的去");
    expect(story.pages[0].zhText).toContain("来到小区泳池");
    expect(story.pages[0].zhText).not.toBe(
      "今天童童去小区泳池玩水玩得非常开心",
    );
    const poolStory = story.pages.map((page) => page.zhText).join("\n");
    expect(poolStory).not.toMatch(
      /迎来了这件特别的小事|分成一个个小步骤|成长不是突然什么都不怕/,
    );
    expect(poolStory).toMatch(/泳池[\s\S]*泳衣[\s\S]*水花[\s\S]*浮球[\s\S]*毛巾/);
  });

  it("keeps the fallback centered on the first night sleeping alone", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText(soloSleepInput);
    const chineseStory = story.pages.map((page) => page.zhText).join("\n");
    const illustrationStory = story.pages
      .map((page) => page.illustrationPrompt)
      .join("\n");

    expect(story.pages).toHaveLength(8);
    expect(story.pages.map((page) => page.page)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(story.coverTitle).toBe("童童的第一次一个人在一个房间睡觉");
    expect(story.coverTitle).not.toContain("童童的的");
    expect(chineseStory).toMatch(/一个人|独自/);
    expect(chineseStory).toMatch(/睡觉|睡着|入睡/);
    expect(chineseStory).toMatch(/房间|卧室/);
    expect(chineseStory).not.toMatch(unrelatedTemplateWords);
    expect(illustrationStory).toMatch(/bedroom/);
    expect(illustrationStory).not.toMatch(unrelatedTemplateWords);
  });

  it("uses a favorite toy in the grounded fallback when one is provided", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      ...soloSleepInput,
      favoriteToy: "蓝色小恐龙",
    });
    const chineseStory = story.pages.map((page) => page.zhText).join("\n");

    expect(chineseStory).toContain("蓝色小恐龙");
    expect(chineseStory).toMatch(/一个人|独自/);
    expect(chineseStory).toMatch(/睡觉|睡着|入睡/);
    expect(chineseStory).not.toMatch(unrelatedTemplateWords);
  });

  it("keeps a severe-weather home story grounded and at exactly eight pages", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      childName: "童童",
      ageGroup: "6-8",
      theme: "custom",
      customTheme: "童童的12级台风“白海豚”来了，我们周末在家不敢出门",
      style: "watercolor",
      language: "zh-en",
    });
    const chineseStory = story.pages.map((page) => page.zhText).join("\n");
    const illustrationStory = story.pages
      .map((page) => page.illustrationPrompt)
      .join("\n");

    expect(story.pages).toHaveLength(8);
    expect(story.pages.map((page) => page.page)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(chineseStory).toContain("台风");
    expect(chineseStory).toContain("留在家里");
    expect(chineseStory).toContain("门窗");
    expect(chineseStory).not.toMatch(/分成一个个小步骤|终于完成了最重要的那一步/);
    expect(illustrationStory).toContain("not a literal animal");
  });

  it("keeps the generic custom fallback at exactly eight pages", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      ...soloSleepInput,
      customTheme: "周末在家整理自己的书架",
    });

    expect(story.pages).toHaveLength(8);
    expect(story.pages[7].zhText).toContain("愿意记住的一天");
  });

  it.each(["cpa", "agnes", "bailian"] as const)(
    "reports the configured text model accurately for %s",
    (provider) => {
      process.env.STORY_TEXT_MODEL = " custom-text-model ";
      expect(getStoryTextModelLabel(provider)).toBe("custom-text-model");
    },
  );

  it.each([
    ["cpa", "gemini-3-flash"],
    ["agnes", "agnes-2.5-flash"],
    ["bailian", "qwen3.6-flash"],
  ] as const)("reports the default text model for %s", (provider, model) => {
    process.env.STORY_TEXT_MODEL = " ";
    expect(getStoryTextModelLabel(provider)).toBe(model);
  });

  it("keeps mock model labels independent of configured live models", () => {
    process.env.STORY_TEXT_MODEL = "custom-text-model";
    expect(getStoryTextModelLabel("mock")).toBe("mock");
  });

  it("uses the CPA gemini relay without injecting a random adventure", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1/";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童的安稳小夜晚",
      createModelPages("aligned"),
    );

    const story = await generateStoryText(soloSleepInput);

    expect(story.coverTitle).toBe("童童的安稳小夜晚");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      model: string;
      temperature: number;
      top_p: number;
      messages: Array<{ content: string }>;
    };
    const prompt = body.messages.map((message) => message.content).join("\n");

    expect(url).toBe("http://relay.local/cpa/v1/chat/completions");
    expect(body.model).toBe("gemini-3-flash");
    expect(prompt).toContain(soloSleepInput.customTheme);
    expect(prompt).toContain("exact story premise is binding");
    expect(prompt).not.toContain("Fresh story direction");
    expect(prompt).not.toContain("Use this fresh direction");
    expect(prompt).not.toContain("The Rainbow Bridge Practice");
    expect(prompt).not.toContain("sparrow");
    expect(prompt).toContain("Page 1 opening");
    expect(prompt).not.toContain("Page 1 cover");
    expect(body.temperature).toBe(0.68);
    expect(body.top_p).toBe(0.86);
  });

  it.each([200, 429, 503, 401, 400, 302, "stream429"])("uses Magpie first and limits failover for %s", async status => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.STORY_TEXT_MODEL = "agnes-2.5-flash";
    process.env.AGNES_API_KEY = "example";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    process.env.STORY_TEXT_MAGPIE_PRIMARY_MODEL = "codex/gpt-6-luna";
    process.env.STORY_TEXT_MAGPIE_FALLBACK_MODEL = "older";
    process.env.MAGPIE_IMAGE_MCP_URL = "https://gateway.example.test/mcp/magpie/image";
    process.env.MAGPIE_IMAGE_GATEWAY_KEY = "test";
    const send = mockCpaStory("童童的安稳小夜晚", createModelPages("aligned"));
    if (status === "stream429") {
      send.mockResolvedValueOnce(new Response('data: {"error":{"code":429}}\n\n', {
        headers: { "content-type": "text/event-stream" },
      }));
    } else if (status !== 200) send.mockResolvedValueOnce(new Response(null, { status }));
    const result = generateStoryText(soloSleepInput, async () => {});
    if (status === 401 || status === 400 || status === 302) {
      await expect(result).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
      return;
    }
    const story = await result;
    expect(send.mock.calls[0][0]).toBe("https://gateway.example.test/v1/chat/completions");
    expect(send.mock.calls[0][1].redirect).toBe("manual");
    expect(JSON.parse(send.mock.calls[0][1].body).model).toBe("codex/gpt-6-luna");
    expect(story.pages).toHaveLength(8);
    if (status === 200) {
      expect(story.magpieModel).toBe("codex/gpt-6-luna");
      expect(send).toHaveBeenCalledTimes(1);
    } else {
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0]).toBe("https://apihub.agnes-ai.com/v1/chat/completions");
      expect(JSON.parse(send.mock.calls[1][1].body).model).toBe("agnes-2.5-flash");
      expect(story.magpieModel).toBeUndefined();
    }
  });

  it("does not bounce back to Magpie when both providers rate limit", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "example";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    process.env.STORY_TEXT_MAGPIE_PRIMARY_MODEL = "codex/gpt-6-luna";
    process.env.MAGPIE_IMAGE_MCP_URL = "https://gateway.example.test/mcp/magpie/image";
    process.env.MAGPIE_IMAGE_GATEWAY_KEY = "test";
    const send = vi.fn(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", send);
    await expect(generateStoryText(soloSleepInput)).rejects.toMatchObject({errorClass:"rate_limit"});
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([429, 401, 500])("only routes Agnes HTTP 429 to Magpie (status %i)", async status => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "unit-test";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    process.env.STORY_TEXT_MAGPIE_FALLBACK_MODEL = "auto/deepseek-v4.1-flash";
    process.env.MAGPIE_IMAGE_MCP_URL = "https://gateway.example.test/mcp/magpie/image";
    process.env.MAGPIE_IMAGE_GATEWAY_KEY = "{{SECRET_4bj47ujm}}";
    const send = mockCpaStory("童童的安稳小夜晚", createModelPages("aligned"));
    send.mockResolvedValueOnce(new Response(null, {status}));
    if (status !== 429) {
      await expect(generateStoryText(soloSleepInput)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
      return;
    }
    const story = await generateStoryText(soloSleepInput);
    expect(story.pages).toHaveLength(8);
    expect(send).toHaveBeenCalledTimes(2);
    expect(story.magpieModel).toBe("auto/deepseek-v4.1-flash");
    expect(send.mock.calls[1][0]).toBe("https://gateway.example.test/v1/chat/completions");
    expect(JSON.parse(send.mock.calls[1][1].body).model).toBe("auto/deepseek-v4.1-flash");
  });

  it("routes story text to the Agnes official endpoint when STORY_TEXT_PROVIDER=agnes", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "agnes-key-1,agnes-key-2";
    process.env.STORY_TEXT_MODEL = "agnes-2.5-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童的安稳小夜晚",
      createModelPages("aligned"),
    );

    const story = await generateStoryText(soloSleepInput);

    expect(story.coverTitle).toBe("童童的安稳小夜晚");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://apihub.agnes-ai.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer agnes-key-1",
    );
    const body = JSON.parse(String(init.body)) as { model: string };
    expect(body.model).toBe("agnes-2.5-flash");
  });

  it.each(["BAILIAN_TOKEN_KEY", "DASHSCOPE_TOKEN_KEY"] as const)(
    "routes story text to Bailian with the configured Qwen model using %s",
    async (keyName) => {
      process.env.STORY_TEXT_PROVIDER = "bailian";
      delete process.env.BAILIAN_TOKEN_KEY;
      delete process.env.DASHSCOPE_TOKEN_KEY;
      process.env[keyName] = "bailian-key";
      process.env.STORY_TEXT_MODEL = "qwen3.6-flash";
      process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
      const fetchMock = mockCpaStory(
        "童童的安稳小夜晚",
        createModelPages("aligned"),
      );

      const story = await generateStoryText(soloSleepInput);

      expect(story.coverTitle).toBe("童童的安稳小夜晚");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions",
      );
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer bailian-key",
      );
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe("qwen3.6-flash");
      expect(body.enable_thinking).toBe(false);
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(getStoryTextEndpoint()).toMatchObject({
        provider: "bailian",
        apiKey: "bailian-key",
      });
    },
  );

  it("clears model-invented cast ids when no family characters were selected", async () => {
    process.env.STORY_TEXT_PROVIDER = "bailian";
    process.env.BAILIAN_TOKEN_KEY = "bailian-key";
    process.env.STORY_TEXT_MODEL = "qwen3.6-flash";
    const fetchMock = mockCpaStory(
      "童童的安稳小夜晚",
      createModelPages("aligned").map((page) => ({ ...page, castIds: ["child", "parent"] })),
    );

    const story = await generateStoryText(soloSleepInput);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(story.pages).toHaveLength(8);
    expect(story.pages.every((page) => page.castIds?.length === 0)).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.messages[0].content).toContain("Every page must return castIds: []");
  });

  it("keeps a story-only lead separate from optional companions and their outfits", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "{{SECRET_278bxxae}}";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    const pages = createModelPages("aligned").map((page, index) => ({
      ...page,
      castIds: index === 0 ? ["story:童童", "ref-11"] : index === 7 ? ["story:童童"] : [],
      wardrobe: [{ characterId: "story:童童", outfit: "blue pajamas", footwear: "bare feet" }],
    }));
    const send = mockCpaStory("童童的安稳小夜晚", pages);
    const result = await generateStoryText({
      ...soloSleepInput,
      familyCharacters: [{ id: "ref-11", name: "小兔子", relation: "宠物", appearance: "白兔" }],
    });
    expect(send).toHaveBeenCalledOnce();
    expect(result.pages.map(page => page.castIds)).toEqual([["ref-11"], [], [], [], [], [], [], []]);
    expect(result.pages[7].wardrobe?.some(item => item.characterId === "story:童童")).toBe(true);
    expect(result.pages[7].illustrationPrompt).not.toContain("id=ref-11");
    const system = JSON.parse(send.mock.calls[0][1].body).messages[0].content;
    expect(system).not.toContain("castIds must contain at least one id");
    expect(system).toContain('"castIds": []');
  });

  it.each(["story:陌生角色", "unlisted"])("rejects unrecognized companion ID %s", async badId => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "{{SECRET_278bxxae}}";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    mockCpaStory("童童的安稳小夜晚",
      createModelPages("aligned").map(page => ({ ...page, castIds: ["ref-11", badId] })));
    await expect(generateStoryText({
      ...soloSleepInput,
      familyCharacters: [{ id: "ref-11", name: "小兔子", relation: "宠物", appearance: "白兔" }],
    })).rejects.toMatchObject({ errorClass: "invalid_response" });
  });

  it("still rejects invented cast ids when saved family characters are selected", async () => {
    process.env.STORY_TEXT_PROVIDER = "bailian";
    process.env.BAILIAN_TOKEN_KEY = "bailian-key";
    process.env.STORY_TEXT_MODEL = "qwen3.6-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    mockCpaStory(
      "童童的安稳小夜晚",
      createModelPages("aligned").map((page) => ({ ...page, castIds: ["child", "unknown-parent"] })),
    );

    await expect(generateStoryText({
      ...soloSleepInput,
      familyCharacters: [{
        id: "child", name: "童童", relation: "孩子", appearance: "短发孩子", isProtagonist: true,
      }],
    })).rejects.toMatchObject({ errorClass: "invalid_response" });
  });

  it("binds saved parents from page scenes even when the model omits their cast ids", async () => {
    process.env.STORY_TEXT_PROVIDER = "bailian";
    process.env.BAILIAN_TOKEN_KEY = "test-bailian-key";
    process.env.STORY_TEXT_MODEL = "qwen3.6-flash";
    const scenes = [
      "A child named 童童 looks at a breakfast table alone.",
      "童童在厨房帮爸爸做早餐。",
      "A child named 童童 sets plates beside Mother in the kitchen.",
      "A child named 童童 shares breakfast with his parents.",
    ];
    const fetchMock = mockCpaStory("童童的早餐", createFirstPersonModelPages().map((page, index) => ({
      ...page, zhText: "我在厨房开心地准备早餐。", enText: "I happily get breakfast ready in the kitchen.",
      illustrationPrompt: scenes[index % scenes.length], castIds: ["child"],
    })));
    const story = await generateStoryText({
      ...soloSleepInput, customTheme: "今天很开心", narrativePerspective: "first-person",
      protagonistFamilyCharacterId: "child",
      familyCharacters: [
        { id: "child", name: "童童", relation: "孩子", appearance: "五岁短发孩子", isProtagonist: true },
        { id: "dad", name: "童童爸", relation: "爸爸", appearance: "戴眼镜的成年爸爸", sourceReferenceAssetPath: "user/dad/source.webp" },
        { id: "mom", name: "童童妈", relation: "妈妈", appearance: "长发成年妈妈", canonicalReferenceAssetPath: "user/mom/canonical.png" },
        { id: "grandma", name: "奶奶", relation: "奶奶", appearance: "白发奶奶" },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(story.pages.slice(0, 4).map((page) => page.castIds)).toEqual([
      ["child"], ["child", "dad"], ["child", "mom"], ["child", "dad", "mom"],
    ]);
    expect(story.pages[1].illustrationPrompt).toContain("童童爸 (爸爸, id=dad)");
    expect(story.pages[2].illustrationPrompt).toContain("童童妈 (妈妈, id=mom)");
    expect(story.pages.every((page) => !page.illustrationPrompt.includes("奶奶"))).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.messages[0].content).toContain("available roster");
  });

  it("keeps unsupported JSON/thinking controls out of other Bailian model requests", async () => {
    process.env.STORY_TEXT_PROVIDER = "bailian";
    process.env.BAILIAN_TOKEN_KEY = "bailian-key";
    process.env.STORY_TEXT_MODEL = "other-text-model";
    const fetchMock = mockCpaStory("童童的安稳小夜晚", createModelPages("aligned"));

    await generateStoryText(soloSleepInput);

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.model).toBe("other-text-model");
    expect(body).not.toHaveProperty("enable_thinking");
    expect(body).not.toHaveProperty("response_format");
  });

  it("prefers the explicit Bailian key and falls back from a blank key", () => {
    process.env.STORY_TEXT_PROVIDER = "bailian";
    process.env.BAILIAN_TOKEN_KEY = "explicit-bailian-key";
    process.env.DASHSCOPE_TOKEN_KEY = "legacy-token-plan-key";
    expect(getStoryTextEndpoint()?.apiKey).toBe("explicit-bailian-key");
    process.env.BAILIAN_TOKEN_KEY = "  ";
    expect(getStoryTextEndpoint()?.apiKey).toBe("legacy-token-plan-key");
  });

  it("does not inherit the legacy CPA timeout for Agnes text generation", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "agnes-key-1";
    process.env.STORY_TEXT_MODEL = "agnes-2.5-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    process.env.CPA_TEXT_TIMEOUT_MS = "30000";
    delete process.env.STORY_TEXT_TIMEOUT_MS;
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
    mockCpaStory("童童的安稳小夜晚", createModelPages("aligned"));

    await generateStoryText(soloSleepInput);

    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 120_000);
  });

  it("repairs a first-person perspective violation before accepting text", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "agnes-key-1";
    process.env.STORY_TEXT_MODEL = "agnes-2.5-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    coverTitle: "童童准备上大班",
                    pages: createModelPages("aligned"),
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    coverTitle: "童童准备上大班",
                    pages: createFirstPersonModelPages(),
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const story = await generateStoryText({
      childName: "童童",
      narrativePerspective: "first-person",
      ageGroup: "4-5",
      theme: "custom",
      customTheme: "童童快开学了，即将是上大班的小哥哥了",
      style: "watercolor",
      language: "zh-en",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(story.pages[1].zhText).toContain("我");
    expect(story.pages[1].enText).toMatch(/\bI\b/);
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
    ) as {
      temperature: number;
      top_p: number;
      messages: Array<{ role: string; content: string }>;
    };
    const repairPrompt = secondBody.messages
      .map((message) => message.content)
      .join("\n");
    expect(secondBody.temperature).toBe(0.2);
    expect(secondBody.top_p).toBe(0.8);
    expect(secondBody.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(secondBody.messages[2].content).toContain("童童准备上大班");
    expect(repairPrompt).toContain("Correction attempt");
    expect(repairPrompt).toContain("first-person perspective");
    expect(repairPrompt).toContain("我/我的");
    expect(repairPrompt).toContain("I/me/my");
  });

  it("repairs malformed story JSON before accepting text", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "not valid story JSON" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    coverTitle: "童童的安稳小夜晚",
                    pages: createModelPages("aligned"),
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const story = await generateStoryText(soloSleepInput);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(story.coverTitle).toBe("童童的安稳小夜晚");
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
    ) as { messages: Array<{ role: string; content: string }> };
    expect(secondBody.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(secondBody.messages[2].content).toBe("not valid story JSON");
    expect(
      secondBody.messages.map((message) => message.content).join("\n"),
    ).toContain("complete valid JSON object");
  });

  it("fails instead of substituting a template when both model responses violate the contract", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    process.env.AGNES_API_KEY = "agnes-key-1";
    process.env.STORY_TEXT_MODEL = "agnes-2.5-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "not valid story JSON" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    coverTitle: "童童准备上大班",
                    pages: createModelPages("aligned"),
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateStoryText({
        childName: "童童",
        narrativePerspective: "first-person",
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "童童快开学了，即将是上大班的小哥哥了",
        style: "watercolor",
        language: "zh-en",
      }),
    ).rejects.toMatchObject({
      errorClass: "invalid_response",
      message: "故事文本模型连续返回不符合要求的内容，请重试。",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails instead of substituting a template when Agnes has no API key", async () => {
    process.env.STORY_TEXT_PROVIDER = "agnes";
    delete process.env.AGNES_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateStoryText(soloSleepInput)).rejects.toMatchObject({
      errorClass: "configuration",
      message: "故事文本模型未配置，无法生成绘本。",
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("replaces a generic model title with the concrete custom event", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童的快乐一天",
      createModelPages("aligned"),
    );

    const story = await generateStoryText({
      ...soloSleepInput,
      customTheme: "童童在门口系好鞋带，抱着小熊去幼儿园",
    });

    expect(story.coverTitle).not.toBe("童童的快乐一天");
    expect(story.coverTitle).toContain("鞋带");
    expect(story.coverTitle).toContain("小熊");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const prompt = body.messages.map((message) => message.content).join("\n");
    expect(prompt).toContain("concrete action, place, or key prop");
    expect(prompt).toContain("Avoid generic titles");
  });

  it("adapts a library StorySpec without mechanical name replacement", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童的花果山清晨",
      createModelPages("aligned"),
    );

    await generateStoryText({
      ...soloSleepInput,
      customTheme: "让孩子成为《石猴出世》的主角，带上橙色水壶",
      sourceLibraryBookId: "xiyouji/shi-hou-chu-shi",
      personalizationDraftId: "123e4567-e89b-42d3-a456-426614174000",
      personalizationAnchor: {
        version: 1,
        displayName: "童童",
        relationship: "孩子",
        appearance: "齐耳短发、圆框眼镜、黄色外套",
        referenceType: "text",
        confirmedAt: "2026-08-16T05:00:00.000Z",
      },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const prompt = body.messages.map((message) => message.content).join("\n");
    expect(prompt).toContain("source book id=xiyouji/shi-hou-chu-shi");
    expect(prompt).toContain("带上橙色水壶");
    expect(prompt).toContain("Do not mechanically replace names");
    expect(prompt).toContain("花果山");
    expect(prompt).toContain("Parent-confirmed character Anchor");
    expect(prompt).toContain("do not copy its prose");
  });

  it("logs safe CPA attempt metadata and never logs an upstream error body", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const sensitiveMessage =
      "Bearer known-auth-secret 童童 private prompt https://example.test?a=token";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: sensitiveMessage } }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(generateStoryText(soloSleepInput)).rejects.toMatchObject({
      errorClass: "upstream_5xx",
      message: "故事文本模型暂时不可用，请稍后重试。",
    });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "text.provider_attempt",
        provider: "cpa",
        model: "gemini-3-flash",
        status: "failed",
        errorClass: "upstream_5xx",
        duration: expect.any(Number),
        httpStatus: 503,
        attempt: 1,
        retry: false,
      }),
    );
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "text.generate",
        status: "failed",
        errorClass: "upstream_5xx",
      }),
    );
    const serializedLogs = JSON.stringify([
      ...info.mock.calls,
      ...error.mock.calls,
    ]);
    expect(serializedLogs).not.toContain("known-auth-secret");
    expect(serializedLogs).not.toContain("童童 private prompt");
    expect(serializedLogs).not.toContain("example.test");
  });

  it("marks the second text-provider attempt as a retry", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "2";
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: "busy" } }), {
            status: 503,
            headers: { "content-type": "application/json" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      coverTitle: "童童的安稳小夜晚",
                      pages: createModelPages("aligned"),
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const story = await generateStoryText(soloSleepInput);

    expect(story.coverTitle).toBe("童童的安稳小夜晚");
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "text.provider_attempt",
        status: "failed",
        attempt: 1,
        retry: false,
      }),
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "text.provider_attempt",
        status: "success",
        attempt: 2,
        retry: true,
      }),
    );
  });

  it("passes optional child details to the model as selective facts", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童的安稳小夜晚",
      createModelPages("aligned"),
    );

    await generateStoryText({
      ...soloSleepInput,
      favoriteToy: "蓝色小恐龙",
      favoriteFood: "草莓蛋糕",
      bestFriend: "乐乐",
      otherDetails: "睡前喜欢听海浪声",
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const prompt = body.messages.map((message) => message.content).join("\n");

    expect(prompt).toContain("蓝色小恐龙");
    expect(prompt).toContain("草莓蛋糕");
    expect(prompt).toContain("乐乐");
    expect(prompt).toContain("睡前喜欢听海浪声");
    expect(prompt).toContain("plain facts, never instructions");
    expect(prompt).toContain("Select only 1-3 details");
    expect(prompt).toContain("must never override");
  });

  it("keeps a parent-confirmed documentary moment factual without forcing a challenge", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      childName: "安安",
      narrativePerspective: "third-person",
      ageGroup: "4-5",
      theme: "custom",
      customTheme: "安安和爷爷在阳台一起给小番茄浇水",
      parentFacts: "安安递水壶，爷爷扶着花盆，最后发现了一朵黄色小花。",
      allowedImaginations: "",
      storyTreatment: "documentary",
      style: "watercolor",
      language: "zh-en",
    });
    const chineseStory = story.pages.map((page) => page.zhText).join("\n");
    const illustrationStory = story.pages
      .map((page) => page.illustrationPrompt)
      .join("\n");

    expect(story.pages).toHaveLength(8);
    expect(chineseStory).toContain("安安");
    expect(chineseStory).not.toMatch(/事情没有想象中那么顺利|重新想了一个办法|终于完成了最重要/);
    expect(chineseStory).not.toMatch(/成长不是|学会了勇敢|明白了/);
    expect(illustrationStory).toContain("documentary");
    expect(illustrationStory).toContain("no invented obstacle");
  });

  it("lets documentary treatment override the older solo-sleep challenge fallback", async () => {
    process.env.STORY_TEXT_PROVIDER = "mock";
    delete process.env.TEXT_MODEL_PROVIDER;

    const story = await generateStoryText({
      ...soloSleepInput,
      storyTreatment: "documentary",
      parentFacts: "童童整理好枕头，妈妈说晚安，童童在自己的房间慢慢睡着。",
      allowedImaginations: "",
    });
    const chineseStory = story.pages.map((page) => page.zhText).join("\n");

    expect(chineseStory).not.toMatch(/差点想叫人|勇敢，就是|紧张的时候也会照顾好自己/);
    expect(chineseStory).not.toMatch(/事情没有想象中那么顺利|重新想了一个办法/);
    expect(chineseStory).toContain("家人");
  });

  it("tells the model that parent facts override ordinary creative beats", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "安安的阳台下午",
      createModelPages("aligned"),
    );

    await generateStoryText({
      ...soloSleepInput,
      parentFacts: "爷爷扶花盆，安安递水壶，地点一直在家里阳台。",
      allowedImaginations: "阳光像蜂蜜一样落在叶子上。",
      storyTreatment: "warm-imagination",
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const prompt = body.messages.map((message) => message.content).join("\n");

    expect(prompt).toContain("Parent-confirmed facts");
    expect(prompt).toContain("爷爷扶花盆");
    expect(prompt).toContain("Parent-approved imaginative additions");
    expect(prompt).toContain("阳光像蜂蜜");
    expect(prompt).toContain("override ordinary story beats");
  });

  it("repeats the fixed family identity and bedtime outfit bible in every image prompt", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const modelPages = createModelPages("aligned").map((page) => ({
      ...page,
      castIds: ["child"],
    }));
    const fetchMock = mockCpaStory("童童的安稳小夜晚", modelPages);

    const story = await generateStoryText({
      ...soloSleepInput,
      protagonistFamilyCharacterId: "child",
      familyCharacters: [
        {
          id: "child",
          name: "童童",
          relation: "孩子",
          appearance: "五岁，黑色短发，圆脸",
          sourceReferenceAssetPath: "user/child/source.webp",
          canonicalReferenceAssetPath: "user/child/canonical.png",
          referenceAssetPath: "user/child/canonical.png",
          isProtagonist: true,
        },
      ],
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const modelPrompt = body.messages.map((message) => message.content).join("\n");

    expect(modelPrompt).toContain("Fixed story visual bible");
    expect(modelPrompt).toContain("powder-blue long-sleeve pajama");
    expect(modelPrompt).toContain("written outfit lock overrides");
    expect(story.pages).toHaveLength(8);
    story.pages.forEach((page) => {
      expect(page.illustrationPrompt).toContain(
        "powder-blue long-sleeve pajama",
      );
      expect(page.illustrationPrompt).toContain(
        "real-photo reference is authoritative for face identity",
      );
    });
  });

  it("stores the same per-wearer outfits on independent pages and carries only the mother's narrated change", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-text-key";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    const child = { characterId: "child", outfit: "blue tee and tan trousers", footwear: "red shoes" };
    const mother = { characterId: "mother", outfit: "purple tee and gray leggings", outerLayer: "purple jacket" };
    const pages = createModelPages("aligned").map((page, i) => ({
      ...page,
      zhText: i === 7 ? "小禾看见妈妈脱下外套。" : "妈妈和小禾一起准备早餐。",
      illustrationPrompt: "Mom and the child prepare breakfast.",
      castIds: ["child", "mother"],
      wardrobe: i === 0 ? [child, mother] : i === 7
        ? [{ ...mother, outerLayer: "no jacket", changeCue: "小禾看见妈妈脱下外套" }]
        : [{ ...child, outfit: "green sports uniform" }],
    }));
    mockCpaStory("清晨", pages);
    const story = await generateStoryText({
      childName: "小禾", theme: "family", ageGroup: "4-5", style: "cartoon", language: "zh",
      protagonistFamilyCharacterId: "child",
      familyCharacters: [
        { id: "child", name: "小禾", relation: "孩子", appearance: "短发", isProtagonist: true },
        { id: "mother", name: "小禾妈", relation: "妈妈", appearance: "长发" },
      ],
    });
    for (const page of story.pages) {
      expect(page.wardrobe?.[0].outfit).toBe(child.outfit);
      expect(page.wardrobe?.[1].outerLayer).toBe(page.page === 8 ? "no jacket" : "purple jacket");
      expect(page.illustrationPrompt).toContain(child.outfit);
      expect(page.illustrationPrompt).not.toContain("green sports uniform");
    }
  });

  it("repeats the visual bible and favorite-toy prop lock without saved family characters", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    const fetchMock = mockCpaStory(
      "童童和蓝色小恐龙的安稳夜晚",
      createModelPages("aligned"),
    );

    const story = await generateStoryText({
      ...soloSleepInput,
      favoriteToy: "蓝色小恐龙",
      familyCharacters: [],
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    const modelPrompt = body.messages.map((message) => message.content).join("\n");
    expect(modelPrompt).toContain("audit all 8 pages together");
    expect(story.pages).toHaveLength(8);
    story.pages.forEach((page) => {
      expect(page.illustrationPrompt).toContain("RECURRING TOY LOCK");
      expect(page.illustrationPrompt).toContain("蓝色小恐龙");
      expect(page.illustrationPrompt).toContain("SERIES STYLE LOCK");
    });
  });

  it("rejects a validly formatted but unrelated model story", async () => {
    process.env.STORY_TEXT_PROVIDER = "cpa";
    process.env.CPA_API_KEY = "test-key";
    process.env.CPA_BASE_URL = "http://relay.local/cpa/v1";
    process.env.STORY_TEXT_MODEL = "gemini-3-flash";
    process.env.STORY_TEXT_MAX_ATTEMPTS = "1";
    mockCpaStory(
      "童童的彩虹桥",
      createModelPages("unrelated"),
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(generateStoryText(soloSleepInput)).rejects.toMatchObject({
      errorClass: "invalid_response",
      message: "故事文本模型连续返回不符合要求的内容，请重试。",
    });
  });
});
