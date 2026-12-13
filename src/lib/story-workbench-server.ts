import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { z } from "zod";
import { smallJson } from "./custom-book/http";
import { getSelectedFamilyCharacters } from "./story-family-loader";
import { generateSchema, storyReferenceId } from "./story-generation-schema";
import { buildStoryVisualBible } from "./story-visual-bible";
import { rebuildStoryPagesFromOutline } from "./story-outline-server";
import { rewriteStoryPage } from "./story-generator";
import { cacheStory, getCachedStory, getCachedCharacterReference, mutateCachedStory } from "./storage";
import { allowIpRequest } from "./request-rate-limit";
import { canAccessGenerationResource, getGenerationPrincipalIds, isGenerationResourceOwned } from "./generation-authorization";
import { attachStoryAssetSessionCookie, resolveStoryAssetRequestPrincipal, type StoryAssetRequestPrincipal } from "./story-asset-principal";
import { AuthenticationError } from "./supabase/server-auth";
import { normalizeIllustrationPageForClient } from "./illustration-request-policy";
import type { GeneratedStory, StoryInput, StoryPage } from "@/types";

const savedCharacterId = z.string().uuid();
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const revision = z.number().int().nonnegative().safe();
const text = z.object({ zhText: z.string().trim().max(2000), enText: z.string().trim().max(2000) });
const snapshot = z.object({
  storyId: id, coverTitle: z.string().max(240),
  input: generateSchema.omit({
    generationRequestMode: true, generationTaskId: true, reviewBeforeIllustrations: true,
    turnstileToken: true, browserFingerprint: true, customCharacterReferenceToken: true,
    personalizationAnchor: true, familyCharacterIds: true, storyReferences: true,
  }).extend({ familyCharacters: z.array(z.object({
    id: storyReferenceId, name: z.string().max(80), relation: z.string().max(80),
    appearance: z.string().max(2000), isProtagonist: z.boolean().optional(),
  })).max(40).optional() }),
  pages: z.array(text.extend({
    page: z.number().int().min(1).max(20), editRevision: revision.optional(),
    illustrationOutdated: z.boolean().optional(), hasImage: z.boolean(),
    castIds: z.array(id).max(40).optional(),
    wardrobe: z.array(z.object({
      characterId: z.string().max(160), outfit: z.string().max(300),
      outerLayer: z.string().max(300).optional(), footwear: z.string().max(300).optional(),
      changeCue: z.string().max(300).optional(),
    })).max(40).optional(),
  })).min(1).max(20),
});
const operation = z.object({
  sessionId: id, revision, changeId: z.string().uuid().optional(), direction: z.string().trim().max(500).default(""),
  referenceToken: z.string().regex(/^[a-zA-Z0-9_-]{32,96}$/).optional(),
});
const change = z.discriminatedUnion("kind", [
  operation.extend({ kind: z.literal("text"), text, restoreOutdated: z.boolean().optional() }),
  operation.extend({ kind: z.literal("image"), candidateId: id }),
  operation.extend({ kind: z.literal("undoImage") }),
  operation.extend({ kind: z.literal("keep") }),
]);
class EditError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
function conflict(): never {
  throw new EditError("页面已更新，请重新打开绘本再试。", 409);
}
function validateCopy(input: StoryInput, copy: z.infer<typeof text>) {
  if ((input.language !== "en" && !copy.zhText) || (input.language !== "zh" && !copy.enText))
    throw new EditError("请填写当前语言的完整正文。", 400);
  return {
    zhText: input.language === "en" ? "" : copy.zhText,
    enText: input.language === "zh" ? "" : copy.enText,
  };
}

function owned(story: GeneratedStory | null, actor: StoryAssetRequestPrincipal): story is GeneratedStory {
  if (!story || !isGenerationResourceOwned(story) || !canAccessGenerationResource(story, actor)) return false;
  // Authenticated creations also have a cookie grant for ordinary image GETs.
  // That grant alone must not authorize edits after a change of account.
  return story.generationPrincipalIds!.length === 1 ||
    (!!actor.userPrincipal && story.generationPrincipalIds!.includes(actor.userPrincipal.id));
}
async function handle(req: NextRequest, run: (actor: StoryAssetRequestPrincipal) => Promise<unknown>) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  try {
    if (req.method !== "GET" && !req.headers.get("content-type")?.includes("application/json")) throw new EditError("请使用 JSON。", 415);
    const actor = await resolveStoryAssetRequestPrincipal(req);
    if (req.headers.has("authorization") && !actor.userPrincipal) throw new AuthenticationError();
    return attachStoryAssetSessionCookie(json(await run(actor)), actor);
  } catch (error) {
    if (error instanceof EditError || error instanceof AuthenticationError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ error: "请检查绘本、页码和文字长度。" }, 400);
    return json({ error: "工作台暂时无法完成操作，原稿已保留，请稍后重试。" }, 503);
  }
}

export function openEditSession(req: NextRequest) {
  return handle(req, async actor => {
    const { sessionId, book } = z.object({ sessionId: id.optional(), book: snapshot }).parse(await smallJson(req));
    if (!book.pages.every((p, i) => p.page === i + 1)) throw new EditError("页码应从 1 开始连续排列。", 400);
    const existing = await getCachedStory(sessionId || book.storyId);
    if (existing && isGenerationResourceOwned(existing) &&
        (sessionId || existing.generationPrincipalIds?.includes(actor.anonymousPrincipal.id)) &&
        !owned(existing, actor))
      throw new EditError("请切换到保存这本书的账号，或刷新登录状态。", 403);
    if (owned(existing, actor) && !existing.candidateFor &&
        (existing.workbenchSourceId || existing.id) === book.storyId) {
      // A newer cloud copy can legitimately outlive a local edit session.
      // Never let an older snapshot overwrite a more recent page revision.
      if (existing.pages.some((p, i) => (p.editRevision ?? 0) > (book.pages[i]?.editRevision ?? 0))) conflict();
      if (existing.pages.every((p, i) => (p.editRevision ?? 0) === (book.pages[i]?.editRevision ?? 0) &&
          p.zhText.trim() === book.pages[i]?.zhText && p.enText.trim() === book.pages[i]?.enText)) {
        return { sessionId: existing.id };
      }
    }
    // A local snapshot is untrusted. Never write to its supplied id or import
    // image URLs, prompts, credentials or private storage paths from it.
    if (!await allowIpRequest(req, { prefix: "workbench-session", limit: 40, window: "1 h", windowMs: 3600000 }))
      throw new EditError("打开绘本次数过多，请稍后重试。", 429);
    const input: StoryInput = book.input;
    input.visualBible = buildStoryVisualBible(input);
    const pages: StoryPage[] = book.pages.map(({ hasImage, ...p }) => ({
      ...p, ...validateCopy(input, p), illustrationPrompt: "",
      imageStatus: hasImage ? "complete" : "demo",
    }));
    const rebuilt = rebuildStoryPagesFromOutline(input, pages, pages);
    const temporaryId = nanoid(24);
    await cacheStory(temporaryId, {
      id: temporaryId, generationPrincipalIds: getGenerationPrincipalIds(actor),
      workbenchSourceId: book.storyId, input, coverTitle: book.coverTitle,
      pages: rebuilt.map((p, i) => ({ ...p, imageStatus: pages[i].imageStatus })),
      createdAt: new Date().toISOString(), generationMode: "live", status: "complete",
    });
    return { sessionId: temporaryId };
  });
}

async function resolveReferences(req: NextRequest, story: GeneratedStory, page: StoryPage, token?: string) {
  const input = { ...story.input };
  if (input.characterReferenceId === "custom-upload") {
    const ref = token || input.customCharacterReferenceToken;
    if (!ref || !await getCachedCharacterReference(ref)) throw new EditError("参考照片已过期，请重新上传主角照片。", 410);
    input.customCharacterReferenceToken = ref;
  }
  const visible = input.familyCharacters?.filter(c => page.castIds?.includes(c.id)) ?? [];
  // Only account-backed UUIDs are loaded from the family library. Temporary
  // characters keep their server-side references, never client storage paths.
  const savedIds = visible.map(c => c.id).filter(id => savedCharacterId.safeParse(id).success);
  if (savedIds.length) {
    let loaded;
    try {
      loaded = await getSelectedFamilyCharacters(req, savedIds);
    } catch (err) {
      if (err instanceof AuthenticationError) throw err;
      throw new EditError("请在家庭角色中确认本页人物仍可用。", 409);
    }
    const byId = new Map(loaded.map(c => [c.id, c]));
    input.familyCharacters = visible.map(original => {
      const c = byId.get(original.id);
      if (!c) {
        if (savedIds.includes(original.id)) throw new EditError("请在家庭角色中确认本页人物仍可用。", 409);
        return original;
      }
      return { ...c, isProtagonist: original.isProtagonist, storyReferenceToken: original.storyReferenceToken };
    });
  }
  return input;
}

function checkPage(story: GeneratedStory, page: number, expected: number) {
  const target = story.pages.find(p => p.page === page);
  if (!target || story.candidateFor || (target.editRevision ?? 0) !== expected) conflict();
  return target;
}

// Recover an ambiguous PATCH only if this exact edit committed. A revision
// alone could have been created by a different tab.
export function readAppliedChange(req: NextRequest, number: string) {
  return handle(req, async actor => {
    const page = z.coerce.number().int().min(1).max(20).parse(number);
    const sessionId = id.parse(req.nextUrl.searchParams.get("sessionId"));
    const changeId = z.string().uuid().parse(req.nextUrl.searchParams.get("changeId"));
    const story = await getCachedStory(sessionId);
    if (!owned(story, actor) || story.appliedPageChanges?.[page] !== changeId)
      throw new EditError("未找到这次修改的保存记录。", 404);
    return { page: normalizeIllustrationPageForClient(story.pages[page - 1]) };
  });
}

export function editPage(req: NextRequest, number: string, action: "rewrite" | "redraw" | "apply") {
  return handle(req, async actor => {
    const n = z.coerce.number().int().min(1).max(20).parse(number);
    const body = await smallJson(req, 24_000);
    const op = operation.parse(body);
    const story = await getCachedStory(op.sessionId);
    if (!owned(story, actor)) throw new EditError("编辑会话已失效，请重新打开绘本。", 404);
    const page = checkPage(story, n, op.revision);
    const source = story.workbenchSourceId || story.id;
    if (action === "rewrite") {
      const configured = Number(process.env.STORY_REWRITE_RATE_LIMIT_PER_STORY);
      if (!await allowIpRequest(req, { prefix: "story-rewrite", identifier: source,
        limit: Number.isSafeInteger(configured) && configured > 0 ? configured : 16,
        window: "1 h", windowMs: 3600000 }))
        throw new EditError("本书本小时的 AI 改写次数已用完，请稍后再试。", 429);
      const replacement = await rewriteStoryPage(story.input, story.pages, n, op.direction);
      return { text: validateCopy(story.input, text.parse(replacement)), revision: op.revision };
    }
    if (action === "redraw") {
      if ((page.referencePendingUntil ?? 0) > Date.now()) throw new EditError("请等待角色参考图准备完成。", 409);
      if (page.imageStatus === "pending" && page.imageAttemptId)
        throw new EditError("正在绘制本页，请等待任务完成。", 409);
      const input = await resolveReferences(req, story, page, op.referenceToken);
      // Isolate speculative artwork from the published page. The browser
      // submits this one-page job through the normal illustration endpoint.
      const candidateId = nanoid(24);
      const candidate: StoryPage = {
        page: n, zhText: page.zhText, enText: page.enText, castIds: page.castIds, wardrobe: page.wardrobe,
        imageStatus: "demo", imagePlannedProvider: page.imagePlannedProvider,
        illustrationPrompt: [
          op.direction && "Parent's requested scene adjustment (preserve the cast, style and safety rules): " + op.direction,
          page.illustrationPrompt,
        ].filter(Boolean).join("\n"),
      };
      await cacheStory(candidateId, {
        id: candidateId, input, workbenchSourceId: source, coverTitle: story.coverTitle,
        candidateFor: { sessionId: story.id, revision: op.revision, page: n },
        generationPrincipalIds: getGenerationPrincipalIds(actor), pages: [candidate],
        createdAt: new Date().toISOString(), status: "generating_images", generationMode: "live",
      });
      return { candidateId, revision: op.revision };
    }
    const patch = change.parse(body);
    let image: StoryPage | undefined;
    if (patch.kind === "image") {
      const candidate = await getCachedStory(patch.candidateId);
      if (!owned(candidate, actor) || candidate.candidateFor?.sessionId !== story.id ||
          candidate.candidateFor.page !== n || candidate.candidateFor.revision !== patch.revision) conflict();
      image = candidate.pages[0];
      if (image?.imageStatus !== "complete" || !image.imageUrl) conflict();
    }
    const saved = await mutateCachedStory(story.id, current => {
      if (!owned(current, actor)) return null;
      const before = checkPage(current, n, patch.revision);
      if (patch.kind !== "text" && before.imageStatus === "pending" && before.imageAttemptId)
        throw new EditError("本页正在绘制，请在完成后应用修改。", 409);
      let next = { ...before };
      const previousArtwork = { ...current.previousArtwork };
      if (patch.kind === "text") {
        const copy = validateCopy(current.input, patch.text);
        const edits = current.pages.map(p => p.page === n ? { ...p, ...copy } : p);
        const scene = rebuildStoryPagesFromOutline(current.input, current.pages, edits)[n - 1];
        next = { ...before, ...copy, illustrationPrompt: scene.illustrationPrompt,
          wardrobe: scene.wardrobe, castIds: scene.castIds,
          illustrationOutdated: before.imageStatus === "complete" ? (patch.restoreOutdated ?? true) : false };
      } else if (patch.kind === "image" && image) {
        if (before.imageStatus === "complete") previousArtwork[n] = {
          imageUrl: before.imageUrl, imageProvider: before.imageProvider, imageQuality: before.imageQuality,
          illustrationOutdated: before.illustrationOutdated,
        };
        next = { ...image, illustrationPrompt: before.illustrationPrompt,
          zhText: before.zhText, enText: before.enText, illustrationOutdated: false,
          imageRequestCount: (before.imageRequestCount || 0) + (image.imageRequestCount || 1),
          imageRetryCount: (before.imageRetryCount || 0) + 1 };
      } else if (patch.kind === "undoImage") {
        // The device owns the previous bytes even if the temporary asset expired.
        if (!previousArtwork[n] && !current.workbenchSourceId) conflict();
        next = { ...before, imageUrl: undefined, imageQuality: undefined, imageProvider: undefined,
          imageStatus: "complete", illustrationOutdated: true, ...previousArtwork[n] };
        delete previousArtwork[n];
      } else if (patch.kind === "keep") next.illustrationOutdated = false;
      next.editRevision = patch.revision + 1;
      const pages = current.pages.map(p => p.page === n ? next : p);
      const appliedPageChanges = { ...current.appliedPageChanges };
      if (op.changeId) appliedPageChanges[n] = op.changeId;
      else delete appliedPageChanges[n];
      return { nextStory: { ...current, pages, previousArtwork, appliedPageChanges,
        status: pages.every(p => p.imageStatus === "complete") ? "complete" : current.status },
        value: normalizeIllustrationPageForClient(next) };
    });
    if (!saved) conflict();
    return { page: saved.value };
  });
}
