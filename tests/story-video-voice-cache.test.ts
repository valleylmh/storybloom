import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/audio/route";
import { verifiedAudioCache } from "@/lib/render-story-video";

vi.mock("@/components/video/AlbumFlipVideoComposition", () => ({}));
vi.mock("@/components/video/StoryVideoComposition", () => ({}));

const { family, trial, synth } = vi.hoisted(() => ({
  family: vi.fn(), trial: vi.fn(), synth: vi.fn(),
}));
vi.mock("@/lib/audio-rate-limit", () => ({checkAudioRateLimit: async () => ({success:true})}));
vi.mock("@/lib/supabase/server-auth", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/supabase/server-auth")>(),
  requireAuthenticatedUser: async () => ({id:"owner"}),
}));
vi.mock("@/lib/family-character-voice-server", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/family-character-voice-server")>(),
  getFamilyCharacterVoiceForNarration: family,
}));
vi.mock("@/lib/story-asset-principal", () => ({resolveStoryAssetRequestPrincipal: async () => ({})}));
vi.mock("@/lib/trial-voice-sample-server", () => ({getCachedTrialVoiceSample:trial}));
vi.mock("@/lib/mimo-family-voice-server", () => ({hasMimoVoiceConfig:()=>true}));
vi.mock("@/lib/narration-audio-server", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/narration-audio-server")>(),
  prepareNarrationAudio:synth,
}));

const cached = [{page:1,text:"one",audioDataUrl:"audio",durationSeconds:1}];
const signal = new AbortController().signal;
const validate = (voice: Parameters<typeof verifiedAudioCache>[1]) =>
  verifiedAudioCache(cached, voice, "fixture", signal);

afterEach(() => {vi.unstubAllGlobals();vi.clearAllMocks();});
describe("authorization before reusing a video narration", () => {
  it("checks the current family revision and temporary sample without synthesizing again", async () => {
    const request = vi.fn(async (url:string,init:RequestInit) => POST(new NextRequest("http://localhost"+url,init)));
    vi.stubGlobal("fetch",request);
    const characterId = crypto.randomUUID();
    const voice = {familyCharacterId:characterId, familyVoiceRevision:"original"};
    family.mockResolvedValueOnce({revision:"original"}).mockResolvedValueOnce({revision:"changed"}).mockResolvedValueOnce(null);
    expect((await validate(voice)).get(1)).toEqual(cached[0]);
    expect(family).toHaveBeenCalledWith("owner",characterId);
    await expect(validate(voice)).rejects.toThrow(/撤回/);
    await expect(validate(voice)).rejects.toThrow(/撤回/);
    const sample = {voiceSampleToken:"t".repeat(40)};
    trial.mockResolvedValueOnce({contentType:"audio/wav"}).mockResolvedValueOnce(null);
    expect((await validate(sample)).size).toBe(1);
    await expect(validate(sample)).rejects.toThrow(/过期/);
    expect(request).toHaveBeenCalledTimes(5);
    expect(synth).not.toHaveBeenCalled();
  });
  it("does not request a check for a standard voice or an empty cache", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch",request);
    expect((await validate({})).size).toBe(1);
    expect((await verifiedAudioCache([], {voiceSampleToken:"x".repeat(40)},undefined,signal)).size).toBe(0);
    expect(request).not.toHaveBeenCalled();
  });
});
