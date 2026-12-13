import { describe, expect, it, vi, afterEach } from "vitest";
import { createDraftReader, readChatStory, readDataEvents, type StoryDraft } from "@/lib/story-stream";
import { subscribeStoryTask } from "@/lib/client-story-generation";
import { generateStoryText } from "@/lib/story-generator";
import { nextIllustrations } from "@/lib/illustration-client-concurrency";
import type { StoryInput, StoryPage } from "@/types";

const input: StoryInput = { childName: "小熊", theme: "custom", customTheme: "看云", language: "zh-en", ageGroup: "4-5", style: "watercolor" };
const pages = Array.from({ length: 8 }, (_, index): StoryPage => ({
  page: index + 1, zhText: '望着“月亮” } ], " 好圆。', enText: 'He said, "Look!"',
  illustrationPrompt: "a private scene description", castIds: [], wardrobe: [], imageStatus: "demo",
}));
const story = { coverTitle: "月亮灯", pages };
function packetStream(text: string, size = 3) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
    controller.close();
  } });
}
function completion(content: string) {
  return "data: " + JSON.stringify({ choices: [{ delta: { content, reasoning_content: "private" } }] }) + "\r\n\r\n";
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("progressive story generation", () => {
  it("recognizes only complete title and page boundaries, even in escaped strings and nested arrays", () => {
    const read = createDraftReader("zh-en");
    const drafts = [...JSON.stringify(story)].map(read).filter(Boolean) as StoryDraft[];
    expect(drafts.map(d => d.pages.length)).toEqual([0,1,2,3,4,5,6,7,8]);
    expect(drafts[0].coverTitle).toBe(story.coverTitle);
    expect(drafts[1].pages).toEqual([{ page: 1, zhText: pages[0].zhText, enText: pages[0].enText }]);
    expect(JSON.stringify(drafts)).not.toContain("private");
  });
  it.each([4, 8, 10, 12, 16, 20, 21])("publishes up to 20 complete draft pages for a %i-page response", count => {
    const long = Array.from({length:count},(_,i) => ({ ...pages[0], page:i+1 }));
    expect(createDraftReader("zh-en")(JSON.stringify({pages:long}))?.pages).toHaveLength(Math.min(20,count));
  });
  it("skips broken page order and missing required languages", () => {
    const raw = JSON.stringify({ coverTitle: "title", pages: [{ ...pages[0], enText: "" }, pages[2]] });
    expect(createDraftReader("zh-en")(raw)?.pages).toHaveLength(0);
    expect(createDraftReader("zh")(raw)?.pages).toHaveLength(1);
  });
  it("decodes UTF8 across byte boundaries, ignores comments, reasoning and [DONE]", async () => {
    const body = packetStream(": heartbeat\n\n" + completion("云") + completion("朵") + "data: [DONE]\n\n", 1);
    const seen: string[] = [];
    expect(await readChatStory(body, s => seen.push(s))).toBe("云朵");
    expect(seen).toEqual(["云","朵"]);
    const lines: string[] = [];
    for await (const event of readDataEvents(packetStream("data: first\ndata: second\n\n"))) lines.push(event);
    expect(lines).toEqual(["first\nsecond"]);
  });
  it.each([4, 20])("keeps the chosen count in live drafts and valid scene instructions on all %i pages", async count => {
    vi.stubEnv("STORY_TEXT_PROVIDER","cpa");
    vi.stubEnv("STORY_TEXT_STREAM","1");
    vi.stubEnv("CPA_API_KEY","fixture");
    vi.stubEnv("CPA_BASE_URL","https://test.invalid");
    const response = { ...story, pages:Array.from({length:count},(_,i)=>({...pages[0],page:i+1})) };
    vi.stubGlobal("fetch",vi.fn(async () => new Response(packetStream(completion(JSON.stringify(response)),200),
      {headers:{"Content-Type":"text/event-stream"}})));
    const seen: StoryDraft[] = [];
    const final = await generateStoryText({...input,pageCount:count},async draft=>{seen.push(draft);});
    expect(seen.at(-1)?.totalPages).toBe(count);
    expect(seen.at(-1)?.pages).toHaveLength(count);
    expect(final.pages.at(-1)?.illustrationPrompt).toContain("Page "+count+" closing");
    for (const page of final.pages) expect(page.illustrationPrompt).not.toContain("undefined");
  });
  it.each(["cpa", "bailian"])("reads %s deltas without issuing one call per page", async provider => {
    vi.stubEnv("STORY_TEXT_PROVIDER", provider);
    vi.stubEnv("STORY_TEXT_MODEL", provider === "bailian" ? "qwen3.6-flash" : "fixture");
    vi.stubEnv("STORY_TEXT_STREAM", "1");
    vi.stubEnv("CPA_API_KEY", "fixture");
    vi.stubEnv("CPA_BASE_URL", "https://test.invalid");
    vi.stubEnv("BAILIAN_TOKEN_KEY", "fixture");
    const packets = [completion('{"coverTitle":"月亮灯","pages":['), ...pages.map((p, i) => completion((i ? "," : "") + JSON.stringify(p))), completion("]}")];
    const send = vi.fn<typeof fetch>(async () =>
      new Response(packetStream(packets.join(""), 71), { headers: { "Content-Type": "text/event-stream" } }));
    vi.stubGlobal("fetch", send);
    const seen: number[] = [];
    const final = await generateStoryText(input, async d => { seen.push(d.pages.length); });
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).stream).toBe(true);
    expect(seen).toEqual([0,1,2,3,4,5,6,7,8]);
    expect(final.pages).toHaveLength(8);
  });
  it("falls back to a single JSON completion after a stream rejection", async () => {
    vi.stubEnv("STORY_TEXT_PROVIDER", "cpa");
    vi.stubEnv("CPA_API_KEY", "fixture");
    vi.stubEnv("CPA_BASE_URL", "https://test.invalid");
    vi.stubEnv("STORY_TEXT_MAX_ATTEMPTS", "1");
    const send = vi.fn().mockResolvedValueOnce(new Response("streaming unsupported", {status: 400}))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: {content: JSON.stringify(story)} }] }));
    vi.stubGlobal("fetch", send);
    expect((await generateStoryText(input, vi.fn())).pages).toHaveLength(8);
    expect(JSON.parse(send.mock.calls[1][1].body)).not.toHaveProperty("stream");
  });
  it("leaves recovery to GET polling when the subscription ends mid-story", async () => {
    const task = { taskId: "task_xyz", status: "generating_text", draft: {pages: []} };
    const send = vi.fn().mockResolvedValue(new Response("data: " + JSON.stringify(task) + "\n\n", {headers: {"Content-Type": "text/event-stream"}}));
    vi.stubGlobal("fetch", send);
    const apply = vi.fn();
    expect(await subscribeStoryTask(task.taskId, new AbortController().signal, apply)).toBe(false);
    expect(apply).toHaveBeenCalledWith(task);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toContain("stream=1");
  });
});
describe("workbench queue", () => {
  it("prioritizes page 1 and the selection without issuing a third job", () => {
    expect(nextIllustrations(pages, new Set(), 6, false, new Set()).map(p => p.page)).toEqual([1,6]);
    expect(nextIllustrations(pages, new Set([1,6]), 4, false, new Set())).toEqual([]);
  });
  it("observes in-flight work during pause, skips held pages and pending references", () => {
    const work = pages.map(p => p.page === 2 ? { ...p, imageStatus: "pending" as const, imageAttemptId: "known" } :
      p.page === 1 ? { ...p, referencePendingUntil: 200 } : p);
    expect(nextIllustrations(work, new Set(), 3, true, new Set()).map(p => p.page)).toEqual([2]);
    expect(nextIllustrations(work, new Set(), 3, false, new Set([3]), 100).map(p => p.page)).toEqual([2,4]);
  });
  it("fills idle provider slots without changing the assigned weights", () => {
    const work = pages.map(p => ({ ...p, imagePlannedProvider: p.page <= 4 ? "openai" as const : "orbitix" as const }));
    expect(nextIllustrations(work, new Set(), 1, false, new Set()).map(p => p.page)).toEqual([1,5]);
    expect(nextIllustrations(work, new Set(), 3, false, new Set()).map(p => p.page)).toEqual([1,3]);
    expect(nextIllustrations(work, new Set([1]), 1, false, new Set()).map(p => p.page)).toEqual([5]);
  });
  it("serializes CPA even within a mixed book and keeps 3-way concurrency opt-in", () => {
    const work = pages.map(p => ({ ...p, imagePlannedProvider: p.page < 4 ? "cpa" as const : "agnes" as const }));
    expect(nextIllustrations(work, new Set(), 2, false, new Set()).map(p => p.page)).toEqual([1,4]);
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY", "3");
    expect(nextIllustrations(work, new Set(), 2, false, new Set()).map(p => p.page)).toEqual([1,4,5]);
  });
});
