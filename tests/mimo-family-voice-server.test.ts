import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readMimoVoiceSample, synthesizeMimoFamilyVoice } from "@/lib/mimo-family-voice-server";

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("@/lib/email/supabase-admin", () => ({
  getSupabaseAdmin: () => ({ storage: { from: () => ({ download }) } }),
}));

const reference = Buffer.from("private fixture");
const sample = { path: "private/reference.wav", sha256: createHash("sha256").update(reference).digest("hex") };
const upstream = vi.fn();

beforeEach(() => {
  vi.stubEnv("MIMO_API_KEY", "fixture-key");
  vi.stubGlobal("fetch", upstream.mockReset());
  download.mockResolvedValue({ data: new Blob([reference], { type: "audio/wav" }), error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends the authorized recording with this page's text and returns only MP3 bytes", async () => {
  const bytes = Buffer.from([0xff, 0xf3, 0x84, 0x00]);
  upstream.mockResolvedValue(Response.json({ choices: [{
    finish_reason: "stop", message: { audio: { data: bytes.toString("base64") } },
  }] }));
  const result = await synthesizeMimoFamilyVoice("你好。\nHello.", sample);
  expect(result).toEqual({ bytes, contentType: "audio/mpeg" });
  expect(download).toHaveBeenCalledWith(sample.path);
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe("https://api.xiaomimimo.com/v1/chat/completions");
  expect(JSON.parse(init.body)).toEqual({
    model: "mimo-v2.5-tts-voiceclone", stream: false,
    messages: [
      { role: "user", content: expect.any(String) },
      { role: "assistant", content: "你好。\nHello." },
    ],
    audio: { format: "mp3", voice: "data:audio/wav;base64," + reference.toString("base64") },
  });
});

it("stops before contacting MiMo if the stored recording changed after consent", async () => {
  await expect(synthesizeMimoFamilyVoice("第一页", { ...sample, sha256: "0".repeat(64) }))
    .rejects.toMatchObject({ status: 409 });
  expect(upstream).not.toHaveBeenCalled();
});

it("enforces the encoded-size limit and supported reference formats", async () => {
  await expect(readMimoVoiceSample(new Blob([new Uint8Array(7_500_000)], { type: "audio/wav" })))
    .rejects.toMatchObject({ status: 413 });
  await expect(readMimoVoiceSample(new Blob([reference], { type: "audio/mp4" })))
    .rejects.toMatchObject({ status: 415 });
});

it("rejects partial output without returning provider payloads", async () => {
  upstream.mockResolvedValue(Response.json({ choices: [{ finish_reason: "length", message: { audio: { data: "private" } } }] }));
  await expect(synthesizeMimoFamilyVoice("旁白", sample)).rejects.toMatchObject({
    status: 502, message: "MiMo 未返回完整的本页旁白，请重试。",
  });
});
