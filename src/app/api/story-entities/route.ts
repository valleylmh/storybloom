import { NextResponse } from "next/server";
import { z } from "zod";
import { allowIpRequest } from "@/lib/request-rate-limit";
import { getStoryTextEndpoint } from "@/lib/story-generator";
import {
  extractStoryEntitiesLocally,
  normalizeCharacterName,
  type ExtractedStoryEntity,
} from "@/lib/story-input";

export const runtime = "nodejs";
export const maxDuration = 15;

const requestSchema = z.object({
  idea: z.string().trim().min(1).max(300),
  locale: z.enum(["zh", "en"]).default("zh"),
  knownCharacters: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        relation: z.string().trim().min(1).max(30),
        kind: z.enum(["person", "pet"]).optional(),
      }),
    )
    .max(20)
    .optional(),
});

const llmResponseSchema = z.object({
  entities: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(24),
        relation: z.string().trim().min(1).max(20),
        kind: z.enum(["person", "pet", "object", "scene"]),
        isProtagonist: z.boolean().optional().default(false),
      }),
    )
    .max(5),
});

function extractJsonObject(raw: string): unknown {
  const cleaned = raw.replace(/```json\s*|\s*```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("invalid-json");
  }
  return JSON.parse(cleaned.slice(start, end + 1)) as unknown;
}

function normalizeEntities(
  raw: ExtractedStoryEntity[],
  locale: "zh" | "en",
): ExtractedStoryEntity[] {
  const seen = new Set<string>();
  const result: ExtractedStoryEntity[] = [];
  for (const item of raw) {
    const name = item.name.trim().slice(0, 24);
    if (!name) continue;
    const key = `${item.kind}:${normalizeCharacterName(name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const relation =
      item.relation.trim().slice(0, 20) ||
      (item.kind === "pet"
        ? locale === "zh"
          ? "宠物"
          : "Pet"
        : item.kind === "object"
          ? locale === "zh"
            ? "玩具"
            : "Toy"
          : item.kind === "scene"
            ? locale === "zh"
              ? "场景"
              : "Scene"
            : locale === "zh"
              ? "孩子"
              : "Child");
    result.push({
      name,
      relation,
      kind: item.kind,
      isProtagonist: Boolean(item.isProtagonist),
    });
    if (result.length >= 5) break;
  }

  // Ensure at most one protagonist, placed first.
  const protagonistIndex = result.findIndex((item) => item.isProtagonist && item.kind === "person");
  if (protagonistIndex > 0) {
    const [picked] = result.splice(protagonistIndex, 1);
    result.unshift(picked);
  }
  let hasProtagonist = false;
  for (const item of result) {
    if (item.isProtagonist && !hasProtagonist && item.kind === "person") {
      hasProtagonist = true;
    } else {
      item.isProtagonist = false;
    }
  }
  if (!hasProtagonist) {
    const firstPerson = result.find((item) => item.kind === "person");
    if (firstPerson) firstPerson.isProtagonist = true;
  }
  return result;
}

export async function POST(request: Request) {
  let body: z.infer<typeof requestSchema>;
  try {
    body = requestSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "请输入有效的故事想法。" }, { status: 400 });
  }

  const fallbackEntities = extractStoryEntitiesLocally(body.idea, body.locale);
  const allowed = await allowIpRequest(request, {
    limit: 60,
    window: "1 h",
    windowMs: 60 * 60 * 1_000,
    prefix: "story-entities",
  });
  if (!allowed) {
    return NextResponse.json({ entities: fallbackEntities, source: "fallback" });
  }

  const endpoint = getStoryTextEndpoint();
  if (!endpoint) {
    return NextResponse.json({ entities: fallbackEntities, source: "fallback" });
  }

  const knownSummary =
    body.knownCharacters && body.knownCharacters.length > 0
      ? `Known family characters (use their exact name only if clearly referenced): ${body.knownCharacters
          .map((c) => `${c.name}(${c.relation})`)
          .join(", ")}.`
      : "";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_500);

  try {
    const response = await fetch(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST", redirect: "manual",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${endpoint.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "StoryBloom Entity Extractor",
      },
      body: JSON.stringify({
        model:
          process.env.STORY_ENTITY_MODEL?.trim() ||
          endpoint.model || process.env.STORY_TEXT_MODEL?.trim() ||
          "gemini-2.5-flash",
        temperature: 0.1,
        max_tokens: 350,
        messages: [
          {
            role: "system",
            content:
              "You extract visual cast & key props from a single-sentence children's storybook idea so the parent can attach optional reference photos. Return JSON only.",
          },
          {
            role: "user",
            content: `Extract at most 5 concrete visual subjects mentioned in this storybook idea:
Idea: ${JSON.stringify(body.idea)}
Locale: ${body.locale}
${knownSummary}

Rules:
1. Extract concrete people (child, dad, mom, friend, etc.), pets/animals, specific physical toys/objects/vehicles, and at most 1 main setting/scene (kind: "scene", e.g. 家里客厅, 家里, 公园, 幼儿园) that benefit from a reference photo.
2. NEVER include time words (周六, 今天, 昨晚) or abstract game/activity names (四脚游戏, 捉迷藏, 比赛) inside any name or as an entity.
3. Separate names cleanly from time/location words (e.g. "童童周六在家和爸爸玩" -> protagonist "童童" + companion "爸爸" + scene "家里").
4. Put the main child protagonist first with isProtagonist: true.
5. For Chinese locale use concise relation labels from: 孩子, 爸爸, 妈妈, 爷爷, 奶奶, 外公, 外婆, 哥哥, 姐姐, 弟弟, 妹妹, 其他家人, 宠物, 玩具, 物件, 场景. For English use: Child, Parent, Family, Friend, Pet, Toy, Object, Scene.

Return strict JSON:
{"entities":[{"name":"童童","relation":"孩子","kind":"person","isProtagonist":true}]}`,
          },
        ],
      }),
    });

    if (!response.ok) {
      return NextResponse.json({ entities: fallbackEntities, source: "fallback" });
    }
    const payload = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    const content = payload?.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json({ entities: fallbackEntities, source: "fallback" });
    }
    const parsed = llmResponseSchema.parse(extractJsonObject(content));
    const normalized = normalizeEntities(parsed.entities, body.locale);
    return NextResponse.json({
      entities: normalized.length > 0 ? normalized : fallbackEntities,
      source: normalized.length > 0 ? "ai" : "fallback",
    });
  } catch {
    return NextResponse.json({ entities: fallbackEntities, source: "fallback" });
  } finally {
    clearTimeout(timeout);
  }
}
