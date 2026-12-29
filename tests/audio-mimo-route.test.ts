import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/audio/route";
import { clearPageNarrationMemory, createPageNarration } from "@/lib/reader/page-narration";

const mocks = vi.hoisted(() => ({
  sample: vi.fn(), family: vi.fn(), download: vi.fn(), edge: vi.fn(), upstream: vi.fn(),
}));
vi.mock("@/lib/audio-rate-limit", () => ({ checkAudioRateLimit: async () => ({ success: true }) }));
vi.mock("@/lib/request-rate-limit", () => ({ allowIpRequest: async () => true }));
vi.mock("@/lib/storage", () => ({ getCachedStory: vi.fn() }));
vi.mock("@/lib/story-asset-principal", () => ({
  resolveStoryAssetRequestPrincipal: async () => ({}),
  attachStoryAssetSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/trial-voice-sample-server", () => ({ getCachedTrialVoiceSample: mocks.sample }));
vi.mock("@/lib/supabase/server-auth", () => ({
  AuthenticationError: class extends Error {},
  requireAuthenticatedUser: async () => ({ id: "private-owner" }),
}));
vi.mock("@/lib/family-character-voice-server", async original => ({
  ...await original<typeof import("@/lib/family-character-voice-server")>(),
  getFamilyCharacterVoiceForNarration: mocks.family,
}));
vi.mock("@/lib/email/supabase-admin", () => ({
  getSupabaseAdmin: () => ({ storage: { from: () => ({ download: mocks.download }) } }),
}));
vi.mock("@/lib/edge-tts-server", async original => ({
  ...await original<typeof import("@/lib/edge-tts-server")>(),
  synthesizeEdgeTtsAudio: mocks.edge,
}));

const bytes = Buffer.from("private-recording");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const trial = { voiceSampleToken: "x".repeat(40) };
const family = { familyCharacterId: crypto.randomUUID(), familyVoiceRevision: "private-revision" };
const text = "private-story";
const synth = (input: object, stream = false) => POST(new NextRequest(
  "http://localhost/api/audio" + (stream ? "?stream=1" : ""),
  { method: "POST", body: JSON.stringify({ text, ...input }) },
));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MIMO_API_KEY", "private-key");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("MIMO_TTS_ENDPOINT", "");
  vi.stubGlobal("fetch", mocks.upstream);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.sample.mockResolvedValue({ contentType: "audio/wav", base64: bytes.toString("base64"), sha256 });
  mocks.family.mockResolvedValue({ familyCharacterId: family.familyCharacterId,
    sample: { path: "private-file", sha256 }, revision: family.familyVoiceRevision });
  mocks.download.mockResolvedValue({ data: new Blob([bytes], { type: "audio/wav" }), error: null });
});
afterEach(() => {
  clearPageNarrationMemory();
  try {
    const logs = JSON.stringify([vi.mocked(console.error).mock.calls, vi.mocked(console.warn).mock.calls]);
    for (const secret of ["private-", bytes.toString("base64"), trial.voiceSampleToken, family.familyCharacterId, sha256]) {
      expect(logs).not.toContain(secret);
    }
    expect(mocks.edge).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it.each(["zh", "en", "zh-en"] as const)("routes missing %s library audio through the configured MiMo provider", async mode => {
  vi.stubEnv("TTS_PROVIDER", "mimo");
  vi.stubEnv("BAILIAN_TOKEN_KEY", "private-unused");
  mocks.upstream.mockResolvedValueOnce(Response.json({ choices: [{
    finish_reason: "stop", message: { audio: { data: "SUQzBA==" } },
  }] }));
  const reader = createPageNarration({
    library: true, mode, storyId: "fixture", signal: new AbortController().signal,
    pages: [{ page: 1, zhText: "测试", enText: "Test", imageStatus: "complete" }],
    fetchImpl: async (url, init) => {
      expect(url).toBe("/api/audio");
      const body = JSON.parse(String(init?.body));
      expect(body).not.toHaveProperty("model");
      return synth(body);
    },
  });
  expect((await reader.request(0)).model).toBe("mimo-v2.5-tts");
  expect(mocks.upstream).toHaveBeenCalledOnce();
  expect(JSON.parse(mocks.upstream.mock.calls[0][1].body).model).toBe("mimo-v2.5-tts");
});

it("does not switch to Bailian when configured MiMo fails", async () => {
  vi.stubEnv("TTS_PROVIDER", "mimo");
  vi.stubEnv("BAILIAN_TOKEN_KEY", "private-unused");
  mocks.upstream.mockResolvedValueOnce(new Response("private-upstream", { status: 401 }));
  const response = await synth({});
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("private-");
  expect(mocks.upstream).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledWith("[audio] request failed", expect.objectContaining({
    provider: "mimo", voice: "standard", upstreamStatus: 401, status: 502,
  }));
});

it.each([
  [401, "auth"], [403, "auth"], [429, "rate_limit"], [503, "upstream_http"],
] as const)("logs only classified Bailian synthesis diagnostics for HTTP %i", async (status, reason) => {
  vi.stubEnv("TTS_PROVIDER", "bailian");
  vi.stubEnv("BAILIAN_TOKEN_KEY", "private-key");
  mocks.upstream.mockResolvedValueOnce(Response.json({
    code: status === 401 ? "InvalidApiKey" : "private-code", message: "private-payload",
  }, { status }));
  const response = await synth({});
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "音频生成暂时不可用，请稍后重试。" });
  expect(mocks.upstream).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledWith("[audio] request failed", expect.objectContaining({
    provider: "bailian", phase: "synthesis", upstreamStatus: status, reason, status: 502,
  }));
});

it("distinguishes a signed download failure from a synthesis failure without logging its URL", async () => {
  vi.stubEnv("TTS_PROVIDER", "bailian");
  vi.stubEnv("BAILIAN_TOKEN_KEY", "private-key");
  mocks.upstream.mockResolvedValueOnce(Response.json({ output: {
    finish_reason: "stop", audio: { url: "https://oss-cn-beijing.aliyuncs.com/file?signature=private-token" },
  } })).mockResolvedValueOnce(new Response("private-response", { status: 403 }));
  expect((await synth({})).status).toBe(502);
  expect(console.error).toHaveBeenCalledWith("[audio] request failed", expect.objectContaining({
    provider: "bailian", phase: "download", upstreamStatus: 403, reason: "download_http",
  }));
});

it.each([["trial", trial], ["family", family], ["standard", { model: "mimo-v2.5-tts" }]] as const)(
  "synthesizes %s using Worker-compatible fetch without following redirects", async (kind, input) => {
    vi.stubEnv("TTS_PROVIDER", "bailian");
    mocks.upstream.mockResolvedValueOnce(Response.json({ choices: [{
      finish_reason: "stop", message: { audio: { data: "SUQzBA==" } },
    }] }));
    const response = await synth(input);
    expect(response.status).toBe(200);
    expect((await response.json()).audioUrl).toBe("data:audio/mpeg;base64,SUQzBA==");
    const init = mocks.upstream.mock.calls[0][1];
    expect(init.redirect).toBe("manual");
    if (kind !== "standard") {
      expect(JSON.parse(init.body).audio.voice).toBe("data:audio/wav;base64," + bytes.toString("base64"));
    }
  },
);

it.each([
  [307, "redirect", 502], [401, "upstream_http", 502], [429, "upstream_http", 429],
  [500, "upstream_http", 502], [200, "invalid_json", 502],
] as const)("classifies MiMo HTTP %i without logging the payload or changing voice", async (code, reason, status) => {
  mocks.upstream.mockResolvedValueOnce(new Response("private-upstream", {
    status: code, headers: { Location: "https://example.invalid/private-location" },
  }));
  const response = await synth(trial);
  expect(response.status).toBe(status);
  expect(await response.text()).not.toContain("private-");
  expect(mocks.upstream).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledWith("[audio] request failed",
    expect.objectContaining({ voice: "trial", upstreamStatus: code, status, reason }));
});

it("redacts a storage failure and stops before sending a family recording", async () => {
  mocks.download.mockRejectedValueOnce(new Error("private-storage"));
  expect((await synth(family)).status).toBe(502);
  expect(mocks.upstream).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith("[audio] request failed",
    expect.objectContaining({ voice: "family", reason: "sample_storage" }));
});

it("reports timeout in SSE without exposing an exception", async () => {
  mocks.upstream.mockRejectedValueOnce(new DOMException("private-timeout", "TimeoutError"));
  const out = await (await synth(family, true)).text();
  expect(out).toContain("event: error");
  expect(out).not.toContain("private-");
  expect(console.error).toHaveBeenCalledWith("[audio] request failed",
    expect.objectContaining({ status: 504, reason: "timeout", stream: true }));
});

it("does not expose an unexpected error during sample lookup", async () => {
  mocks.sample.mockRejectedValueOnce(new Error("private-token"));
  const response = await synth(trial);
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("private-");
  expect(mocks.upstream).not.toHaveBeenCalled();
});

it.each([
  ["incomplete", "length", "SUQzBA=="],
  ["invalid_audio", "stop", Buffer.from("private-corrupt").toString("base64")],
] as const)("rejects %s instead of accepting or caching broken cloned audio", async (reason, finish_reason, data) => {
  mocks.upstream.mockResolvedValueOnce(Response.json({ choices: [{ finish_reason, message: { audio: { data } } }] }));
  const result = await synth(trial);
  expect(result.status).toBe(502);
  expect(await result.text()).not.toContain(data);
  expect(console.error).toHaveBeenCalledWith("[audio] request failed",
    expect.objectContaining({ reason, upstreamStatus: 200, voice: "trial" }));
});

it("allows a new attempt after a network failure without replaying private audio automatically", async () => {
  mocks.upstream.mockRejectedValueOnce(new TypeError("private-network"));
  const failed = await synth(family);
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("private-network");
  expect(mocks.upstream).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledWith("[audio] request failed",
    expect.objectContaining({ reason: "network", stage: "synthesize", voice: "family" }));
  mocks.upstream.mockResolvedValueOnce(Response.json({ choices: [{
    finish_reason: "stop", message: { audio: { data: "SUQzBA==" } },
  }] }));
  expect((await synth(family)).status).toBe(200);
  expect(mocks.family).toHaveBeenCalledTimes(2);
  expect(mocks.upstream).toHaveBeenCalledTimes(2);
});
