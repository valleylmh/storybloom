import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoryPage } from "@/types";
import { createPageNarration, clearPageNarrationMemory, defaultNarrationMode } from "@/lib/reader/page-narration";
import { deleteCachedNarrationAudio, getCachedNarrationAudio, setCachedNarrationAudio } from "@/lib/client-audio-cache";

vi.mock("@/lib/client-audio-cache", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/client-audio-cache")>(),
  getCachedNarrationAudio: vi.fn(async () => null),
  setCachedNarrationAudio: vi.fn(async () => {}),
  deleteCachedNarrationAudio: vi.fn(async () => {}),
}));

const pages: StoryPage[] = Array.from({ length: 8 }, (_, i) => ({
  page: i + 1, zhText: `中文${i + 1}`, enText: `English ${i + 1}`, imageStatus: "pending",
}));
const audioUrl = "data:audio/mpeg;base64,SUQz";
function fixture() {
  const calls: Array<{ text: string; mode: string; model?: string; voiceSampleToken?: string; familyCharacterId?: string }> = [];
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ audioUrl, model: "mimo-v2-tts" });
  });
  const controller = new AbortController();
  const opts = { pages, mode: "zh" as const, storyId: "example", signal: controller.signal, fetchImpl };
  return { calls, fetchImpl, controller, opts };
}

afterEach(() => {
  clearPageNarrationMemory();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("workbench and reader narration", () => {
  it("shares opening pages across players and fetches only the next pair at each boundary", async () => {
    const { calls, opts } = fixture();
    const studio = createPageNarration(opts);
    studio.warm();
    const reader = createPageNarration({ ...opts, signal: new AbortController().signal });
    await Promise.all([reader.request(0), reader.request(1)]);
    expect(calls).toHaveLength(2);
    for (let index = 0; index < 8; index++) {
      expect(reader.ready(index)?.audioUrl).toBe(audioUrl);
      reader.ahead(index);
      const expected = Math.min(8, 4 + Math.floor(index / 2) * 2);
      await vi.waitFor(() => expect(reader.ready(expected - 1)).toBeDefined());
      expect(calls.map(c => c.text).sort()).toEqual(pages.slice(0, expected).map(p => p.zhText));
    }
    expect(studio.ready(7)).toBeDefined();
  });

  it("uses the active page after a jump and never wraps past the end", async () => {
    const { opts, calls } = fixture();
    const reader = createPageNarration(opts);
    await reader.request(5);
    reader.ahead(5);
    await vi.waitFor(() => expect(reader.ready(7)).toBeDefined());
    expect(calls.map(c => c.text).sort()).toEqual(["中文6", "中文7", "中文8"]);
  });

  it("keeps unchanged pages after edits, separates languages and uses the server default", async () => {
    const { opts, calls } = fixture();
    const first = createPageNarration(opts);
    await first.request(0);
    await first.request(1);
    const revised = createPageNarration({ ...opts, pages: [{ ...pages[0], zhText: "新稿" }, pages[1]] });
    expect(revised.ready(0)).toBeUndefined();
    expect(revised.ready(1)).toBeDefined();
    await revised.request(0);
    await createPageNarration({ ...opts, mode: "en" }).request(0);
    await createPageNarration({ ...opts, mode: "zh-en" }).request(0);
    expect(calls.map(c => c.text)).toEqual(["中文1", "中文2", "新稿", "English 1", "中文1\nEnglish 1"]);
    expect(calls.every(c => !c.model)).toBe(true);
    expect(defaultNarrationMode("en-zh")).toBe("en");
    expect(defaultNarrationMode("zh-en")).toBe("zh");
  });

  it("retries a failed prefetch and removes both caches after an audio element error", async () => {
    const { opts, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({error:"busy"},{status:429}));
    const reader = createPageNarration({ ...opts, pages: pages.slice(0, 1) });
    reader.warm();
    await expect(reader.request(0)).rejects.toMatchObject({status:429});
    const data = await reader.request(0);
    reader.invalidate(0);
    expect(deleteCachedNarrationAudio).toHaveBeenCalledWith(data.cacheKey);
    expect(reader.ready(0)).toBeUndefined();
    await reader.request(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("joins the studio request during a handoff, and cancels only after the last consumer leaves", async () => {
    const { opts, controller, fetchImpl } = fixture();
    const reader = new AbortController();
    let finish!: (r: Response) => void;
    fetchImpl.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = createPageNarration(opts).request(0);
    const joined = createPageNarration({ ...opts, signal: reader.signal }).request(0);
    controller.abort();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(false);
    finish(Response.json({audioUrl}));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(joined).resolves.toMatchObject({ audioUrl });
    const next = createPageNarration({ ...opts, signal: reader.signal });
    next.ahead(0);
    reader.abort();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(next.ready(1)).toBeUndefined();
  });

  it.each([{voiceSampleToken: "trial"}, {familyCharacterId: "family", familyVoiceRevision: "v2", accessToken: "auth"}])(
    "keeps private voices out of speculative opening requests and shared storage", async voice => {
      const { opts, fetchImpl, calls } = fixture();
      const a = createPageNarration({ ...opts, voice });
      a.warm();
      expect(fetchImpl).not.toHaveBeenCalled();
      await a.request(0);
      expect(createPageNarration(opts).ready(0)).toBeUndefined();
      expect(createPageNarration({ ...opts, voice }).ready(0)).toBeUndefined();
      expect(calls[0]).not.toHaveProperty("accessToken");
      expect(getCachedNarrationAudio).not.toHaveBeenCalled();
      expect(setCachedNarrationAudio).not.toHaveBeenCalled();
      if (voice.familyCharacterId) expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({Authorization:"Bearer auth"});
      else expect(calls[0].voiceSampleToken).toBe("trial");
    },
  );

  it("expires signed audio before playback and clears ready pages when device data is removed", async () => {
    const { opts, fetchImpl } = fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({
      audioUrl, signedUrlExpiresAt: new Date(Date.now() + 30_000).toISOString(),
    }));
    const player = createPageNarration(opts);
    await player.request(0);
    expect(player.ready(0)).toBeUndefined();
    await player.request(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(player.ready(0)?.audioUrl).toBe(audioUrl);
    clearPageNarrationMemory();
    expect(player.ready(0)).toBeUndefined();
  });

  it("cancels active lookahead requests on stop and allows a retry", async () => {
    const { opts, controller, fetchImpl } = fixture();
    const pendingSignals: AbortSignal[] = [];
    const pending = (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
      const signal = init!.signal!;
      pendingSignals.push(signal);
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    fetchImpl.mockImplementationOnce(pending).mockImplementationOnce(pending);
    createPageNarration(opts).ahead(0);
    await vi.waitFor(() => expect(pendingSignals).toHaveLength(2));
    controller.abort();
    await vi.waitFor(() => expect(pendingSignals.every(s => s.aborted)).toBe(true));
    const retry = createPageNarration({ ...opts, signal: new AbortController().signal });
    await expect(retry.request(1)).resolves.toMatchObject({ audioUrl });
  });

  it("supports disabling both prefetch phases without blocking an explicit play", async () => {
    vi.stubEnv("NEXT_PUBLIC_STORY_AUDIO_PREFETCH_PAGES", "0");
    vi.stubEnv("NEXT_PUBLIC_STORY_AUDIO_LOOKAHEAD_PAGES", "0");
    vi.resetModules();
    const { opts, fetchImpl } = fixture();
    const disabled = (await import("@/lib/reader/page-narration")).createPageNarration(opts);
    disabled.warm();
    await disabled.request(0);
    disabled.ahead(0);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
