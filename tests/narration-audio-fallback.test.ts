import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getCachedStoryMock,
  synthesizeMimoMock,
  synthesizeMimoTtsAudioMock,
  synthesizeEdgeTtsAudioMock,
  synthesizeGeminiTtsAudioMock,
  synthesizeTokenPlanTtsAudioMock,
} = vi.hoisted(() => ({
  getCachedStoryMock: vi.fn(),
  synthesizeMimoMock: vi.fn(),
  synthesizeMimoTtsAudioMock: vi.fn(),
  synthesizeEdgeTtsAudioMock: vi.fn(),
  synthesizeGeminiTtsAudioMock: vi.fn(),
  synthesizeTokenPlanTtsAudioMock: vi.fn(),
}));

vi.mock("@/lib/storage", () => ({
  getCachedStory: getCachedStoryMock,
}));

vi.mock("@/lib/edge-tts-server", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/edge-tts-server")>();
  return {
    ...original,
    synthesizeEdgeTtsAudio: synthesizeEdgeTtsAudioMock,
  };
});

vi.mock("@/lib/gemini-tts-server", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/gemini-tts-server")>();
  return {
    ...original,
    synthesizeGeminiTtsAudio: synthesizeGeminiTtsAudioMock,
  };
});

vi.mock("@/lib/token-plan-tts-server", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/token-plan-tts-server")>();
  return {
    ...original,
    synthesizeTokenPlanTtsAudio: synthesizeTokenPlanTtsAudioMock,
  };
});

vi.mock("@/lib/mimo-family-voice-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mimo-family-voice-server")>()),
  synthesizeMimoFamilyVoice: synthesizeMimoMock,
}));

vi.mock("@/lib/mimo-tts-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mimo-tts-server")>()),
  synthesizeMimoTtsAudio: synthesizeMimoTtsAudioMock,
}));

import { GeminiTtsAudioError } from "@/lib/gemini-tts-server";
import { MimoTtsError } from "@/lib/mimo-tts-server";
import { TokenPlanTtsError } from "@/lib/token-plan-tts-server";
import {
  prepareNarrationAudio,
  resolveNarrationRequest,
} from "@/lib/narration-audio-server";

beforeEach(() => {
  delete process.env.TTS_PROVIDER;
  delete process.env.MIMO_API_KEY;
  delete process.env.MIMO_TTS_ENABLED;
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.BAILIAN_TOKEN_KEY;
  delete process.env.DASHSCOPE_TOKEN_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  getCachedStoryMock.mockResolvedValue(null);
  synthesizeMimoTtsAudioMock.mockReset();
  synthesizeGeminiTtsAudioMock.mockReset();
  synthesizeEdgeTtsAudioMock.mockReset();
  synthesizeTokenPlanTtsAudioMock.mockReset();
  synthesizeGeminiTtsAudioMock.mockRejectedValue(
    new GeminiTtsAudioError("Gemini unavailable", 502),
  );
  synthesizeEdgeTtsAudioMock.mockResolvedValue({
    bytes: Buffer.from([0x49, 0x44, 0x33, 0x04]),
    requestId: "edge-request",
    usage: { characters: 2 },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.TTS_PROVIDER;
  delete process.env.MIMO_API_KEY;
  delete process.env.MIMO_TTS_ENABLED;
  delete process.env.GEMINI_API_KEY;
  delete process.env.BAILIAN_TOKEN_KEY;
  delete process.env.DASHSCOPE_TOKEN_KEY;
  vi.restoreAllMocks();
});

describe("narration provider fallback", () => {
  it("synthesizes preset MiMo narration with 茉莉 and does not silently fall back on failure", async () => {
    process.env.TTS_PROVIDER = "mimo";
    process.env.MIMO_API_KEY = "test-mimo-key";
    synthesizeMimoTtsAudioMock.mockResolvedValueOnce({
      bytes: Buffer.from([0x49, 0x44, 0x33, 0x04]),
      contentType: "audio/mpeg",
      usage: { characters: 2 },
    });

    const request = await resolveNarrationRequest({ text: "你好", mode: "zh" });
    expect(request.model).toBe("mimo-v2.5-tts");
    expect(request.voice).toBe("茉莉");

    const ok = await prepareNarrationAudio(request);
    expect(ok.model).toBe("mimo-v2.5-tts");
    expect(ok.voice).toBe("茉莉");
    expect(ok.format).toBe("mp3");
    expect(synthesizeMimoTtsAudioMock).toHaveBeenCalledWith({
      text: "你好",
      voice: "茉莉",
      mode: "zh",
      model: "mimo-v2.5-tts",
    });

    synthesizeMimoTtsAudioMock.mockRejectedValueOnce(
      new MimoTtsError("MiMo unavailable", 502),
    );
    await expect(prepareNarrationAudio(request)).rejects.toThrow("MiMo unavailable");
    expect(synthesizeGeminiTtsAudioMock).not.toHaveBeenCalled();
    expect(synthesizeEdgeTtsAudioMock).not.toHaveBeenCalled();
  });

  it("reports Bailian failure without substituting Edge or Gemini", async () => {
    process.env.DASHSCOPE_TOKEN_KEY = "test-token";
    synthesizeTokenPlanTtsAudioMock.mockRejectedValue(
      new TokenPlanTtsError("Token Plan unavailable", 502),
    );
    const request = await resolveNarrationRequest({ text: "你好", mode: "zh" });
    expect(request.model).toBe("qwen-audio-3.0-tts-plus");
    await expect(prepareNarrationAudio(request)).rejects.toThrow("Token Plan unavailable");
    expect(synthesizeTokenPlanTtsAudioMock).toHaveBeenCalledOnce();
    expect(synthesizeGeminiTtsAudioMock).not.toHaveBeenCalled();
    expect(synthesizeEdgeTtsAudioMock).not.toHaveBeenCalled();
  });

  it("does not replace a failed family voice with a default provider", async () => {
    vi.stubEnv("MIMO_API_KEY", "test-key");
    synthesizeMimoMock.mockRejectedValue(
      new Error("family voice unavailable"),
    );
    const request = await resolveNarrationRequest(
      { text: "你好", mode: "zh" },
      {
        familyVoice: {
          familyCharacterId: "11111111-1111-4111-8111-111111111111",
          sample: { path: "owned/sample.wav", sha256: "a".repeat(64) },
          revision: "mimo-revision",
        },
      },
    );

    await expect(prepareNarrationAudio(request)).rejects.toThrow(
      "family voice unavailable",
    );
    expect(synthesizeMimoMock).toHaveBeenCalledWith("你好", request.familySample);
    expect(synthesizeTokenPlanTtsAudioMock).not.toHaveBeenCalled();
    expect(synthesizeGeminiTtsAudioMock).not.toHaveBeenCalled();
    expect(synthesizeEdgeTtsAudioMock).not.toHaveBeenCalled();
  });

  it("returns a safe label for successful family voice audio", async () => {
    vi.stubEnv("MIMO_API_KEY", "test-key");
    synthesizeMimoMock.mockResolvedValue({
      bytes: Buffer.from([0x49, 0x44, 0x33, 0x04]),
      contentType: "audio/mpeg",
      usage: { characters: 2 },
    });
    const request = await resolveNarrationRequest(
      { text: "你好", mode: "zh" },
      {
        familyVoice: {
          familyCharacterId: "11111111-1111-4111-8111-111111111111",
          sample: { path: "owned/sample.wav", sha256: "a".repeat(64) },
          revision: "mimo-revision",
        },
      },
    );

    const result = await prepareNarrationAudio(request);

    expect(result.voice).toBe("family-voice");
    expect(result.familyCharacterId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(result.storage).toBe("inline");
  });

  it("uses Gemini 3.1 when Gemini 2.5 fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    synthesizeGeminiTtsAudioMock
      .mockRejectedValueOnce(new GeminiTtsAudioError("Gemini 2.5 unavailable", 502))
      .mockResolvedValueOnce({
        bytes: Buffer.from("RIFF-test-WAVE"),
        contentType: "audio/wav",
        usage: { characters: 2 },
      });

    const request = await resolveNarrationRequest({ text: "你好", mode: "zh" });
    const result = await prepareNarrationAudio(request);

    expect(synthesizeGeminiTtsAudioMock.mock.calls.map(([input]) => input.model)).toEqual([
      "gemini-2.5-flash-preview-tts",
      "gemini-3.1-flash-tts-preview",
    ]);
    expect(synthesizeEdgeTtsAudioMock).not.toHaveBeenCalled();
    expect(result.model).toBe("gemini-3.1-flash-tts-preview");
    expect(result.format).toBe("wav");
    expect(warn).toHaveBeenCalledWith(
      "[audio] TTS provider failed; using fallback",
      expect.objectContaining({
        model: "gemini-2.5-flash-preview-tts",
        fallbackModel: "gemini-3.1-flash-tts-preview",
      }),
    );
  });

  it("returns correctly labelled Edge MP3 when Gemini fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const request = await resolveNarrationRequest({ text: "你好", mode: "zh" });
    const result = await prepareNarrationAudio(request);

    expect(synthesizeGeminiTtsAudioMock).toHaveBeenCalledTimes(2);
    expect(synthesizeGeminiTtsAudioMock.mock.calls.map(([input]) => input.model)).toEqual([
      "gemini-2.5-flash-preview-tts",
      "gemini-3.1-flash-tts-preview",
    ]);
    expect(synthesizeEdgeTtsAudioMock).toHaveBeenCalledOnce();
    expect(synthesizeEdgeTtsAudioMock).toHaveBeenCalledWith(
      expect.objectContaining({ maxAttempts: 1 }),
    );
    expect(result.model).toBe("edge-tts");
    expect(result.voice).toBe("zh-CN-XiaoxiaoNeural");
    expect(result.format).toBe("mp3");
    expect(result.audioUrl).toMatch(/^data:audio\/mpeg;base64,/);
    expect(warn).toHaveBeenCalledWith(
      "[audio] TTS provider failed; using fallback",
      expect.objectContaining({
        model: "gemini-3.1-flash-tts-preview",
        fallbackModel: "edge-tts",
      }),
    );
  });
});
