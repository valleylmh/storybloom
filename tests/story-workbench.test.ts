import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { GeneratedStory, GenerateResponse, StoryPage } from "@/types";
import { POST as open } from "@/app/api/story-workbench/session/route";
import { GET, PATCH } from "@/app/api/story-workbench/pages/[page]/route";
import { POST as propose } from "@/app/api/story-workbench/pages/[page]/[operation]/route";
import { mergeIllustrationCopy } from "@/lib/illustration-generation-executor";
import { toPersistedStorySnapshot, fromPersistedStorySnapshot } from "@/lib/persistence/story-snapshot";
import { createAnonymousStoryAssetPrincipal } from "@/lib/story-asset-principal";

const { records, allow } = vi.hoisted(() => ({
  records: new Map<string, GeneratedStory>(), allow: vi.fn(),
}));
vi.mock("@/lib/request-rate-limit", () => ({ allowIpRequest: allow }));
vi.mock("@/lib/storage", () => ({
  cacheStory: async (id: string, story: GeneratedStory) => records.set(id, story),
  getCachedStory: async (id: string) => records.get(id) ?? null,
  getCachedCharacterReference: async () => null,
  mutateCachedStory: async (id: string, updater: (s: GeneratedStory) => {nextStory: GeneratedStory; value: unknown} | null) => {
    const decision = updater(records.get(id)!);
    if (decision) records.set(id, decision.nextStory);
    return decision;
  },
}));
const owner = "a".repeat(32);
const guest = "b".repeat(32);
function request(body: object, cookie = owner, method = "POST") {
  return new NextRequest("http://localhost/api/story-workbench", {
    method, body: JSON.stringify(body), headers: {
      "content-type": "application/json", cookie: "storybloom_asset_session=" + cookie,
    },
  });
}
const book = {
  storyId: "local-book", coverTitle: "蓝色风筝",
  input: { childName: "小熊", ageGroup: "4-5", theme: "custom", customTheme: "放风筝",
    language: "zh-en", style: "watercolor" },
  pages: Array.from({ length: 8 }, (_, i) => ({
    page: i + 1, zhText: "我放风筝。", enText: "I fly a kite.", hasImage: true,
  })),
};
const original = () => records.get(book.storyId)!;
const before = () => original().pages[2];
function patch(change: object, cookie = owner, sessionId = book.storyId) {
  return PATCH(request({ sessionId, revision: 0, ...change }, cookie, "PATCH"), {
    params: Promise.resolve({ page: "3" }),
  });
}
function suggest(operation: string, update = {}, cookie = owner) {
  return propose(request({ sessionId: book.storyId, revision: 0, direction: "蓝天白云", ...update }, cookie),
    { params: Promise.resolve({ page: "3", operation }) });
}
const updated = { zhText: "我画了一只风筝。", enText: "I drew a kite." };
beforeEach(() => {
  vi.stubEnv("STORYBLOOM_ASSET_PRINCIPAL_SECRET", "x".repeat(50));
  vi.stubEnv("STORY_TEXT_PROVIDER", "mock");
  vi.stubEnv("STORY_REWRITE_RATE_LIMIT_PER_STORY", "16");
  allow.mockReset().mockResolvedValue(true);
  records.clear();
  records.set(book.storyId, {
    id: book.storyId, input: book.input as GeneratedStory["input"], coverTitle: book.coverTitle,
    generationPrincipalIds: [createAnonymousStoryAssetPrincipal(owner).id], status: "complete", generationMode: "live",
    createdAt: new Date().toISOString(),
    pages: book.pages.map(p => ({
      ...p, illustrationPrompt: "fly a kite", imageStatus: "complete", imageUrl: "old-" + p.page, imageRequestCount: 1,
    })),
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("page editor", () => {
  it("edits temporary characters without trusting client credentials or requiring a family login", async () => {
    const prop = { id: "ref-2", name: "风筝", relation: "玩具", appearance: "蓝色风筝" };
    const localBook = { ...book, input: { ...book.input, familyCharacters: [prop] } };
    original().input.familyCharacters = [{ ...prop, storyReferenceToken: "a".repeat(40) }];
    before().castIds = [prop.id];
    expect((await open(request({ book: localBook }))).status).toBe(200);
    expect((await suggest("rewrite")).status).toBe(200);
    const candidate = await suggest("redraw");
    expect(candidate.status).toBe(200);
    const saved = records.get((await candidate.json()).candidateId)!;
    expect(saved.input.familyCharacters).toEqual(original().input.familyCharacters);
    expect((await patch({ kind:"text", text:updated })).status).toBe(200);
    records.clear();
    const restored = await open(request({ book: { ...localBook, input: { ...book.input,
      familyCharacters: [{...prop, storyReferenceToken:"b".repeat(40),referenceAssetPath:"private"}] } } }));
    const { sessionId } = await restored.json();
    expect(records.get(sessionId)?.input.familyCharacters).toEqual([prop]);
    expect((await suggest("redraw", {sessionId})).status).toBe(200);
  });
  it("still checks ownership of saved relatives when a page also has a prop", async () => {
    original().input.familyCharacters = ["ref-1", crypto.randomUUID()].map(id => ({
      id, name:"小熊", relation:"孩子", appearance:"short hair",
    }));
    before().castIds = original().input.familyCharacters.map(c => c.id);
    expect((await suggest("redraw")).status).toBe(401);
  });
  it("restores an expired book in an isolated session, ignoring client image sources and private fields", async () => {
    records.clear();
    const res = await open(request({ book: {
      ...book, input: { ...book.input, customCharacterReferenceToken: "untrusted" },
      pages: book.pages.map(p => ({ ...p, illustrationPrompt: "untrusted", imageUrl: "https://untrusted.invalid/" })),
    } }));
    expect(res.status).toBe(200);
    const { sessionId } = await res.json();
    expect(sessionId).not.toBe(book.storyId);
    expect(records.has(book.storyId)).toBe(false);
    expect(JSON.stringify(records.get(sessionId))).not.toContain("untrusted");
    expect((await patch({ kind: "text", text: updated }, owner, sessionId)).status).toBe(200);
    expect((await patch({ kind: "text", text: updated }, guest, sessionId)).status).toBe(404);
  });
  it("rejects missing languages, invalid revisions, arbitrary operations and foreign edits", async () => {
    expect((await patch({ kind: "text", text: { ...updated, enText: " " } })).status).toBe(400);
    expect((await patch({ kind: "text", text: updated, revision: 1 })).status).toBe(409);
    expect((await suggest("delete")).status).toBe(404);
    expect((await suggest("redraw", {}, guest)).status).toBe(404);
    expect((await patch({ kind: "text", text: updated }, guest)).status).toBe(404);
    expect(before().editRevision).toBeUndefined();
  });
  it("replaces only page three and updates its visual instructions without drawing or charging", async () => {
    const others = original().pages.filter(p => p.page !== 3);
    const res = await patch({ kind: "text", text: updated });
    expect(res.status).toBe(200);
    expect(before()).toMatchObject({ ...updated, imageUrl: "old-3", illustrationOutdated: true, editRevision: 1, imageRequestCount: 1 });
    expect(before().illustrationPrompt).toContain(updated.enText);
    expect(original().pages.filter(p => p.page !== 3)).toEqual(others);
    expect(allow).not.toHaveBeenCalled();
    expect((await patch({kind: "keep", revision: 1})).status).toBe(200);
    expect(before().illustrationOutdated).toBe(false);
    expect((await patch({ kind: "text", text: { zhText: "我放风筝。", enText: "I fly a kite." }, revision: 2, restoreOutdated: false })).status).toBe(200);
    expect(before().illustrationOutdated).toBe(false);
  });
  it("reconciles a lost save acknowledgement only for the matching change and session owner", async () => {
    const changeId = crypto.randomUUID();
    expect((await patch({kind: "text", text: updated, changeId})).status).toBe(200);
    const status = (token: string, cookie = owner) => GET(new NextRequest(
      "http://localhost/api/story-workbench/pages/3?sessionId=local-book&changeId=" + token,
      { headers: { cookie: "storybloom_asset_session=" + cookie } },
    ), { params: Promise.resolve({ page: "3" }) });
    expect((await (await status(changeId)).json()).page).toMatchObject({ ...updated, editRevision: 1 });
    expect((await status(changeId, guest)).status).toBe(404);
    expect((await status(crypto.randomUUID())).status).toBe(404);
  });
  it("rate-limits AI separately and does not publish proposals", async () => {
    const old = before();
    const res = await suggest("rewrite");
    expect((await res.json()).text.zhText).not.toBe(old.zhText);
    expect(allow).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ limit: 16, identifier: book.storyId }));
    allow.mockResolvedValueOnce(false);
    expect((await suggest("rewrite")).status).toBe(429);
    expect(before()).toEqual(old);
  });
  it("isolates speculative art and adopts only a completed, matching revision", async () => {
    const { candidateId } = await (await suggest("redraw")).json();
    const candidate = records.get(candidateId)!;
    expect(candidate.workbenchSourceId).toBe(book.storyId);
    expect(candidate.pages).toHaveLength(1);
    expect(candidate.pages[0].illustrationPrompt).toContain("蓝天白云");
    expect(before().imageUrl).toBe("old-3");
    expect((await patch({ kind: "image", candidateId })).status).toBe(409);
    candidate.pages[0] = { ...candidate.pages[0], imageStatus: "complete", imageUrl: "new-3" };
    expect((await patch({ kind: "image", candidateId })).status).toBe(200);
    expect(before()).toMatchObject({ imageUrl: "new-3", editRevision: 1, imageRequestCount: 2 });
    expect((await patch({ kind: "image", candidateId })).status).toBe(409);
    expect((await patch({ kind: "undoImage", revision: 1 })).status).toBe(200);
    expect(before()).toMatchObject({ imageUrl: "old-3", editRevision: 2 });
  });
  it("ignores late images after a newer text commit, retaining the manuscript during an initial render", async () => {
    const { candidateId } = await (await suggest("redraw")).json();
    const candidate = records.get(candidateId)!;
    const pending: StoryPage = { ...before(), imageStatus: "pending", imageAttemptId: "active" };
    original().pages[2] = pending;
    expect((await patch({ kind: "text", text: updated })).status).toBe(200);
    candidate.pages[0] = { ...candidate.pages[0], imageStatus: "complete", imageUrl: "late" };
    expect((await patch({ kind: "image", candidateId })).status).toBe(409);
    expect(mergeIllustrationCopy({ ...pending, imageUrl: "initial-render" }, before()))
      .toMatchObject({ ...updated, editRevision: 1, illustrationOutdated: true, imageUrl: "initial-render" });
  });
  it("requires a new reference instead of silently drawing an unrelated character", async () => {
    original().input = { ...original().input, characterReferenceId: "custom-upload" };
    expect((await suggest("redraw")).status).toBe(410);
    expect(records.size).toBe(1);
  });
  it("round trips the edit version and stale marker without uploading device undo data", () => {
    const result: GenerateResponse = { storyId: book.storyId, input: original().input, coverTitle: book.coverTitle,
      totalPages: 8, freeChanceLabel: "", generationMode: "live", pages: original().pages.map(p => ({
        ...p, editRevision: 3, illustrationOutdated: true, previousImage: { imageUrl: "private-image" },
        previousText: { zhText: "private-text", enText: "" },
      })) };
    const snapshot = toPersistedStorySnapshot(result);
    expect(JSON.stringify(snapshot)).not.toContain("private-");
    expect(fromPersistedStorySnapshot(snapshot).pages[2]).toMatchObject({ editRevision: 3, illustrationOutdated: true });
  });
});
