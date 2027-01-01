import { aiConfig, textConfig } from "@/lib/ai/config";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildCreationSuggestion,
  getBookAgentEntryByContentId,
  searchLibraryBooksForAgent,
  type BookAgentCatalogEntry,
  type BookAgentCreationSuggestion,
  type BookAgentLocale,
  type BookAgentSearchResult,
} from "@/lib/library/book-agent-catalog";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  getStoryTextEndpoint,
  getStoryTextModelLabel,
} from "@/lib/story-generator";
import { storyCreationHref } from "@/lib/story-creation-url";

export const runtime = "nodejs";
export const maxDuration = 25;

const LLM_TIMEOUT_MS = 12_000;
// Keep search available during provider throttling without retrying each request.
let retryAfterMs = 0;
const MAX_RECOMMENDATIONS = 4;

const historyTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(240),
});

const requestSchema = z.object({
  query: z.string().trim().min(1).max(300),
  locale: z.enum(["zh", "en"]).default("zh"),
  history: z.array(historyTurnSchema).max(4).optional().default([]),
});

const llmResponseSchema = z.object({
  reply: z.string().trim().min(1).max(420),
  picks: z
    .array(
      z.object({
        contentId: z.string().trim().min(1).max(160),
        reason: z.string().trim().min(1).max(180),
        coReadingTip: z.string().trim().max(180).nullish().transform(value => value || undefined),
      }),
    )
    .max(MAX_RECOMMENDATIONS)
    .default([]),
  suggestCreate: z.boolean().optional().default(false),
  createPrompt: z.preprocess(value => value === null || value === "" ? undefined : value, z.string().trim().min(4).max(180).optional()),
  offTopic: z.boolean().optional().default(false),
});

export interface BookAgentRecommendation {
  contentId: string;
  title: string;
  englishTitle?: string;
  seriesTitle: string;
  href: string;
  coverImage?: string;
  ageLabel: string;
  reason: string;
  coReadingTip?: string;
}

export interface BookAgentResponsePayload {
  reply: string;
  recommendations: BookAgentRecommendation[];
  createSuggestion: BookAgentCreationSuggestion | null;
  source: "llm" | "catalog";
}

const OFF_TOPIC_PATTERNS = [
  /\b(?:python|javascript|typescript|sql|html|css|react|docker|kubernetes|algorithm|leetcode)\b/i,
  /\b(?:stock price|bitcoin|crypto|ethereum|forex|trading strategy|mortgage rate)\b/i,
  /\b(?:weather forecast|sports score|election poll)\b/i,
  /(?:写一段代码|写个程序|写代码|帮我写sql|炒股|股票推荐|比特币|加密货币|彩票号码|天气预报|汇率换算|政治新闻|算命|占卜)/,
];

function isClearlyOffTopic(query: string): boolean {
  const trimmed = query.trim();
  return OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function formatAgeLabel(entry: BookAgentCatalogEntry, locale: BookAgentLocale): string {
  if (locale === "en") {
    return `Ages ${entry.ageRange.min}–${entry.ageRange.max}`;
  }
  return entry.ageLabel || `${entry.ageRange.min}–${entry.ageRange.max}岁`;
}

function buildDeterministicReason(
  entry: BookAgentCatalogEntry,
  locale: BookAgentLocale,
  extractedAge: number | null,
): string {
  if (locale === "en") {
    const base =
      entry.englishMoral ||
      `From ${entry.englishSeriesTitle} (${formatAgeLabel(entry, "en")}, ~${entry.estimatedMinutes} min read).`;
    if (
      extractedAge !== null &&
      extractedAge >= entry.ageRange.min &&
      extractedAge <= entry.ageRange.max
    ) {
      return `Great fit for a ${extractedAge}-year-old. ${base}`;
    }
    return base;
  }

  const core = entry.parentGuideGoal || entry.moral || entry.subtitle;
  if (
    extractedAge !== null &&
    extractedAge >= entry.ageRange.min &&
    extractedAge <= entry.ageRange.max
  ) {
    return `适合 ${extractedAge} 岁共读：${core}`;
  }
  return core;
}

function buildDeterministicCoReadingTip(
  entry: BookAgentCatalogEntry,
  locale: BookAgentLocale,
  extractedAge: number | null,
): string {
  if (locale === "en") {
    if (entry.bedtimeSuitable) {
      return "Read slowly before lights out and invite your child to point out one favorite detail on the page.";
    }
    return "Pause halfway to ask what your child would do next, then compare with the story's gentle ending.";
  }

  if (extractedAge !== null && entry.parentGuideAgeTips) {
    return extractedAge <= 5
      ? entry.parentGuideAgeTips.age4to5
      : entry.parentGuideAgeTips.age6to8;
  }
  if (entry.parentGuideQuestion) {
    return `共读时可以轻轻问孩子：「${entry.parentGuideQuestion}」`;
  }
  if (entry.parentGuideReminder) {
    return entry.parentGuideReminder;
  }
  if (entry.bedtimeSuitable) {
    return "睡前放慢语速朗读，翻完最后一页聊聊画面里最让孩子安心的一个小细节。";
  }
  return "读到关键画面时停下来，请孩子先猜猜接下来会发生什么，再一起往后翻。";
}

function hydrateRecommendation(
  entry: BookAgentCatalogEntry,
  locale: BookAgentLocale,
  reason: string,
  coReadingTip?: string,
): BookAgentRecommendation {
  return {
    contentId: entry.contentId,
    title: locale === "en" ? entry.englishTitle : entry.title,
    ...(entry.englishTitle ? { englishTitle: entry.englishTitle } : {}),
    seriesTitle: locale === "en" ? entry.englishSeriesTitle : entry.seriesTitle,
    href: locale === "en" ? entry.enHref : entry.href,
    ...(entry.coverImage ? { coverImage: entry.coverImage } : {}),
    ageLabel: formatAgeLabel(entry, locale),
    reason,
    ...(coReadingTip ? { coReadingTip } : {}),
  };
}

function buildOffTopicResponse(locale: BookAgentLocale): BookAgentResponsePayload {
  return {
    reply:
      locale === "en"
        ? "I'm StoryBloom's Picture Book Finder, so I can only help with picking children's books, age-fit guidance, and parent co-reading tips. Try telling me your child's age or a bedtime, habit, or story topic!"
        : "我是 StoryBloom 绘本馆的选书助手，只负责帮家长挑选馆内绘本、看适龄度和给共读建议哦。你可以告诉我孩子的年龄，或想读的睡前、习惯、情绪、成语或科普主题！",
    recommendations: [],
    createSuggestion: null,
    source: "catalog",
  };
}

function buildCatalogFallbackResponse(
  query: string,
  locale: BookAgentLocale,
  search: BookAgentSearchResult,
): BookAgentResponsePayload {
  const pickedMatches = search.matches.slice(0, MAX_RECOMMENDATIONS);
  const recommendations = pickedMatches.map((match) =>
    hydrateRecommendation(
      match.book,
      locale,
      buildDeterministicReason(match.book, locale, search.extractedAge),
      buildDeterministicCoReadingTip(match.book, locale, search.extractedAge),
    ),
  );

  // Case 1: Strong catalog match (with optional partial gap suggestion, e.g. "不爱刷牙/好习惯")
  if (search.strongMatch && recommendations.length > 0) {
    const partialGap = Boolean(search.missingTopicLabel);
    const createSuggestion = partialGap
      ? buildCreationSuggestion(query, locale, {
          partialMatch: true,
          missingTopicLabel: search.missingTopicLabel,
        })
      : null;

    let reply: string;
    if (locale === "en") {
      if (partialGap && search.missingTopicLabel) {
        reply = `We don't have a book solely about ${search.missingTopicLabel} yet, but these ${recommendations.length} library books are a warm match for your theme—and you can also generate a custom story below.`;
      } else if (search.extractedAge !== null) {
        reply = `Here are ${recommendations.length} library picks that fit a ${search.extractedAge}-year-old well, with a quick co-reading tip for each.`;
      } else {
        reply = `Here are ${recommendations.length} StoryBloom library books that match what you're looking for, each with a simple co-reading tip.`;
      }
    } else {
      if (partialGap && search.missingTopicLabel) {
        reply = `馆里目前还没有专门讲「${search.missingTopicLabel}」的绘本，先为你挑了 ${recommendations.length} 本相关的馆藏绘本共读；如果想直接围绕「${search.missingTopicLabel}」讲一个专属故事，也可以一键生成。`;
      } else if (search.extractedAge !== null) {
        reply = `结合 ${search.extractedAge} 岁左右的阅读节奏，为你挑了这 ${recommendations.length} 本馆藏绘本，点开就能免费双语共读：`;
      } else {
        reply = `为你从绘本馆挑出 ${recommendations.length} 本最贴合的绘本，每本都附了一条亲子共读小提示：`;
      }
    }

    return {
      reply,
      recommendations,
      createSuggestion,
      source: "catalog",
    };
  }

  // Case 2: No strong match -> honest response + one-click creation handoff
  const createSuggestion = buildCreationSuggestion(query, locale, {
    partialMatch: false,
    missingTopicLabel: search.missingTopicLabel,
  });

  const topicLabel = search.missingTopicLabel || query.trim();
  const reply =
    locale === "en"
      ? recommendations.length > 0
        ? `We don't have an exact match for "${topicLabel}" in the library yet. You can create a custom picture book in one click below, or browse these loosely related reads.`
        : `We don't have a book about "${topicLabel}" in the library yet—you can generate a custom bilingual picture book on this exact topic in one click below!`
      : recommendations.length > 0
        ? `绘本馆里暂时还没有专门讲「${topicLabel}」的绘本。你可以直接点下面一键生成专属绘本，或者先看看这几本相近的馆藏：`
        : `绘本馆里暂时还没有关于「${topicLabel}」的绘本，正好可以用下面的「一句话生成绘本」直接为孩子定制一本专属双语绘本！`;

  return {
    reply,
    recommendations,
    createSuggestion,
    source: "catalog",
  };
}

function extractJsonObject(raw: string): unknown {
  const cleaned = raw.replace(/```json\s*|\s*```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("invalid-json");
  }
  const json = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(json) as unknown;
  } catch {
    // Some providers quote dialogue inside JSON strings without escaping it.
    // Repair only interior quotes. Validate the schema and candidate IDs below.
    let inString = false;
    const repaired = json.replace(/\\.|"/g, (token, offset: number) => {
      if (token !== '"') return token;
      if (inString && !/^\s*[:,}\]]/.test(json.slice(offset + 1))) return '\\"';
      inString = !inString;
      return token;
    });
    return JSON.parse(repaired) as unknown;
  }
}

// Book Finder can use the project's Magpie gateway independently of story creation.
function bookFinderEndpoint() {
  const configured = aiConfig().routing?.libraryProvider;
  if ((configured ?? (textConfig() ? "text" : process.env.LIBRARY_AGENT_PROVIDER)) !== "magpie") return getStoryTextEndpoint();
  const url = process.env.MAGPIE_IMAGE_MCP_URL?.trim();
  const apiKey = process.env.MAGPIE_IMAGE_GATEWAY_KEY?.trim();
  if (!apiKey || !url || !URL.canParse(url)) return null;
  const gateway = new URL(url);
  if (gateway.protocol !== "https:" && !(gateway.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(gateway.hostname))) return null;
  return { apiKey, baseUrl: gateway.origin + "/v1", provider: "magpie" as const };
}

async function tryLlmBookAgent(
  query: string,
  locale: BookAgentLocale,
  history: Array<{ role: "user" | "assistant"; content: string }>,
  search: BookAgentSearchResult,
): Promise<BookAgentResponsePayload | null> {
  const endpoint = bookFinderEndpoint();
  if (!endpoint || Date.now() < retryAfterMs) return null;

  const candidates = search.matches.slice(0, 6);
  const candidateMap = new Map(
    candidates.map((match) => [match.book.contentId, match.book]),
  );

  const compactCandidates = candidates.map(({ book }) => ({
    contentId: book.contentId,
    title: locale === "en" ? book.englishTitle : book.title,
    series: locale === "en" ? book.englishSeriesTitle : book.seriesTitle,
    age: formatAgeLabel(book, locale),
    minutes: book.estimatedMinutes,
    bedtime: book.bedtimeSuitable,
    summary:
      locale === "en"
        ? (book.englishMoral || book.subtitle).slice(0, 110)
        : (book.parentGuideGoal || book.moral || book.subtitle).slice(0, 110),
    tip: book.parentGuideQuestion?.slice(0, 80),
  }));

  const systemPrompt =
    locale === "en"
      ? [
          "You are StoryBloom's Picture Book Finder, a concise, warm librarian for parents.",
          "STRICT SCOPE: Only help with choosing StoryBloom library books, age suitability, and gentle parent co-reading tips.",
          "If the user's request is unrelated to children's books/reading/parenting stories (e.g. coding, finance, news, medical diagnosis), set offTopic=true, picks=[], suggestCreate=false, and politely decline.",
          "STRICT GROUNDING: You may ONLY recommend books whose exact contentId is in the provided candidates list. NEVER invent titles, IDs, or links.",
          "Pick at most 3 best-fitting books (or 0 if none truly match). If no candidate truly fits the requested topic (or a key requested topic is missing from the library), set suggestCreate=true and write a warm single-sentence createPrompt for generating a custom picture book.",
          "Avoid quotation marks inside values. Omit createPrompt unless suggestCreate is true. Keep reply to 1-3 short warm sentences. Return strict JSON only with keys: reply, picks ([{contentId, reason, coReadingTip}]), suggestCreate, createPrompt, offTopic.",
        ].join("\n")
      : [
          "你是 StoryBloom 绘本馆的「绘本选书助手」，风格温和、简洁、不唠叨。",
          "严格边界：只回答绘本选书、适龄建议和亲子共读技巧。遇到与儿童阅读/绘本无关的问题（写代码、理财、医疗诊断、时政闲聊等），设置 offTopic=true、picks=[]、suggestCreate=false，礼貌拒绝并引导回选书。",
          "严格馆藏锚定：只能推荐候选列表（candidates）中真实存在的 contentId，绝对不能编造书名、ID 或链接。",
          "从候选中选出最贴合的 1-3 本（若都不贴合则 picks=[]）。若馆里暂时没有用户想找的具体主题，或缺少其中核心主题，请坦诚说明并设 suggestCreate=true，给出适合直接生成绘本的一句话 createPrompt。",
          "内容中的对话请用「」而非英文双引号。无需创作时省略 createPrompt。reply 控制在 1-3 句温暖精炼的中文。只返回严格 JSON，包含字段：reply, picks ([{contentId, reason, coReadingTip}]), suggestCreate, createPrompt, offTopic。",
        ].join("\n");

  const userPayload = JSON.stringify({
    query,
    locale,
    extractedAge: search.extractedAge,
    strongCatalogMatch: search.strongMatch,
    missingTopicHint: search.missingTopicLabel,
    candidates: compactCandidates,
  });

  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: systemPrompt },
    ...history.slice(-4).map((turn) => ({
      role: turn.role,
      content: turn.content,
    })),
    { role: "user", content: userPayload },
  ];

  const model =
    aiConfig().routing?.libraryModel || (endpoint.provider === "compatible" ? endpoint.model : process.env.LIBRARY_AGENT_MODEL?.trim()) ||
    (endpoint.provider === "magpie" ? "auto/deepseek-v4.1-flash" : getStoryTextModelLabel(endpoint.provider));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

  try {
    const response = await fetch(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      // Workers supports manual redirects. Never forward the gateway credential.
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${endpoint.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "StoryBloom Library Book Finder",
      },
      body: JSON.stringify({
        model,
        temperature: 0.25,
        max_tokens: 700,
        ...(endpoint.provider === "magpie" ? { reasoning_effort: "none" } : {}),
        messages,
      }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        const retry = response.headers.get("Retry-After")?.trim();
        const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000
          : retry ? Date.parse(retry) - Date.now() : 0;
        retryAfterMs = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 60_000);
      }
      return null;
    }

    const rawPayload = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    const content = rawPayload?.choices?.[0]?.message?.content;
    if (!content) {
      return null;
    }

    const parsed = llmResponseSchema.parse(extractJsonObject(content));

    if (parsed.offTopic) {
      return {
        reply: parsed.reply,
        recommendations: [],
        createSuggestion: null,
        source: "llm",
      };
    }

    // Strict grounding: only keep contentIds that exist in BOTH our candidate list AND the real catalog.
    const seenIds = new Set<string>();
    const recommendations: BookAgentRecommendation[] = [];

    for (const pick of parsed.picks) {
      if (seenIds.has(pick.contentId)) continue;
      if (!candidateMap.has(pick.contentId)) continue;
      const entry = getBookAgentEntryByContentId(pick.contentId);
      if (!entry) continue;
      seenIds.add(pick.contentId);
      recommendations.push(
        hydrateRecommendation(entry, locale, pick.reason, pick.coReadingTip),
      );
      if (recommendations.length >= MAX_RECOMMENDATIONS) break;
    }

    // If catalog had a strong match but the LLM returned zero grounded picks, fall back to catalog.
    if (search.strongMatch && recommendations.length === 0) {
      return null;
    }

    const shouldSuggestCreate =
      parsed.suggestCreate ||
      !search.strongMatch ||
      Boolean(search.missingTopicLabel);

    let createSuggestion: BookAgentCreationSuggestion | null = null;
    if (shouldSuggestCreate) {
      const baseSuggestion = buildCreationSuggestion(query, locale, {
        partialMatch: recommendations.length > 0,
        missingTopicLabel: search.missingTopicLabel,
      });
      const prompt = parsed.createPrompt?.trim() || baseSuggestion.prompt;
      createSuggestion = {
        label: baseSuggestion.label,
        prompt,
        href: storyCreationHref({ locale, idea: prompt }),
      };
    }

    return {
      reply: parsed.reply,
      recommendations,
      createSuggestion,
      source: "llm",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function POST(request: Request) {
  let rawJson: unknown;
  try {
    rawJson = await request.json();
  } catch {
    return NextResponse.json(
      { error: "请输入有效的选书问题。" },
      { status: 400 },
    );
  }

  const parsed = requestSchema.safeParse(rawJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "请输入 1 到 300 字以内的选书问题。" },
      { status: 400 },
    );
  }

  const { query, locale, history } = parsed.data;

  const allowed = await allowIpRequest(request, {
    limit: 20,
    window: "1 h",
    windowMs: 60 * 60 * 1_000,
    prefix: "library-book-agent",
  });

  if (!allowed) {
    return NextResponse.json(
      {
        error:
          locale === "en"
            ? "Too many book-finder requests right now. Please try again in a little while."
            : "选书助手提问太频繁啦，请稍后再试。",
      },
      { status: 429 },
    );
  }

  if (isClearlyOffTopic(query)) {
    return NextResponse.json(buildOffTopicResponse(locale));
  }

  const search = searchLibraryBooksForAgent(query, { locale, limit: 6 });

  const llmResult = await tryLlmBookAgent(query, locale, history, search);
  if (llmResult) {
    return NextResponse.json(llmResult);
  }

  return NextResponse.json(buildCatalogFallbackResponse(query, locale, search));
}
