import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAnonymousStoryAssetPrincipal } from "@/lib/story-asset-principal";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_TARGET_MODEL,
  LEGACY_BAILIAN_VOICE_MODEL,
  encodeFamilyVoicePcm16Wav,
} from "@/lib/family-voice";
import { isReadyMimoFamilyVoice } from "@/lib/family-voice-client";
import {
  TRIAL_VOICE_MAX_BYTES,
  cacheTrialVoiceSample,
  deleteCachedTrialVoiceSample,
  getCachedTrialVoiceSample,
  validateTrialVoiceUpload,
} from "@/lib/trial-voice-sample-server";
import {
  TRIAL_VOICE_MAX_UPLOAD_BYTES,
  clearTrialVoiceSample,
  readStoredTrialVoice,
  downsampleMonoPcm,
  encodeTrialVoiceWav,
} from "@/lib/trial-voice-client";

async function makeWav(seconds = 1) {
  const sampleRate = 16_000;
  const pcm = new Float32Array(sampleRate * seconds);
  return Buffer.from(await encodeFamilyVoicePcm16Wav([pcm], sampleRate).arrayBuffer());
}

describe("MiMo trial voice cloning", () => {
  let tempDir = "";

  beforeEach(async () => {
    vi.stubEnv("STORYBLOOM_ASSET_PRINCIPAL_SECRET", "z".repeat(48));
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "storybloom-trial-voice-"));
    vi.stubEnv("STORYBLOOM_LOCAL_CACHE_DIR", tempDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("validates WAV and MP3 headers and enforces the size cap", async () => {
    expect(validateTrialVoiceUpload(await makeWav(1), "audio/wav")).toEqual({
      contentType: "audio/wav",
    });
    const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
    expect(validateTrialVoiceUpload(mp3, "audio/mpeg")).toEqual({
      contentType: "audio/mpeg",
    });
    expect(() => validateTrialVoiceUpload(Buffer.alloc(0), "audio/wav")).toThrow(/为空/);
    expect(() =>
      validateTrialVoiceUpload(Buffer.alloc(TRIAL_VOICE_MAX_BYTES + 1), "audio/wav"),
    ).toThrow(/750 KB/);
    expect(() =>
      validateTrialVoiceUpload(Buffer.from("not-audio-bytes"), "text/plain"),
    ).toThrow(/仅支持 WAV 或 MP3/);
  });

  it("isolates cached temporary voice samples to the uploading session and supports deletion", async () => {
    const owner = {
      anonymousPrincipal: createAnonymousStoryAssetPrincipal("a".repeat(32)),
      userPrincipal: null,
    };
    const guest = {
      anonymousPrincipal: createAnonymousStoryAssetPrincipal("b".repeat(32)),
      userPrincipal: null,
    };

    const saved = await cacheTrialVoiceSample({
      bytes: await makeWav(1),
      contentType: "audio/wav",
      actor: owner,
    });
    expect(saved.token).toMatch(/^[A-Za-z0-9_-]{32,96}$/);
    expect(saved.expiresAt).toBeGreaterThan(Date.now());

    const loaded = await getCachedTrialVoiceSample(saved.token, owner);
    expect(loaded?.contentType).toBe("audio/wav");
    expect(loaded?.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Another browser session cannot read or delete the owner's sample.
    expect(await getCachedTrialVoiceSample(saved.token, guest)).toBeNull();
    expect(await deleteCachedTrialVoiceSample(saved.token, guest)).toBe(false);

    expect(await deleteCachedTrialVoiceSample(saved.token, owner)).toBe(true);
    expect(await getCachedTrialVoiceSample(saved.token, owner)).toBeNull();
  });

  it("honors revocation on a different instance and surfaces deletion failure", async () => {
    const owner = {anonymousPrincipal:createAnonymousStoryAssetPrincipal("a".repeat(32)),userPrincipal:null};
    const entries = new Map<string,unknown>();
    const del = vi.fn(async (key:string) => Number(entries.delete(key)));
    vi.stubEnv("UPSTASH_REDIS_REST_URL","https://fixture.invalid");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN","fixture");
    vi.doMock("@upstash/redis", () => ({Redis: class {
      set(key:string, value:unknown) { entries.set(key,value); }
      get(key:string) { return entries.get(key); }
      del = del;
    }}));
    try {
      vi.resetModules();
      const first = await import("@/lib/trial-voice-sample-server");
      vi.resetModules();
      const second = await import("@/lib/trial-voice-sample-server");
      const {token} = await first.cacheTrialVoiceSample({bytes:await makeWav(),contentType:"audio/wav",actor:owner});
      expect(await second.getCachedTrialVoiceSample(token,owner)).toBeTruthy();
      del.mockRejectedValueOnce(new Error("unavailable"));
      await expect(first.deleteCachedTrialVoiceSample(token,owner)).rejects.toThrow("unavailable");
      expect(await first.deleteCachedTrialVoiceSample(token,owner)).toBe(true);
      expect(await second.getCachedTrialVoiceSample(token,owner)).toBeNull();
    } finally {
      vi.doUnmock("@upstash/redis");
      vi.resetModules();
    }
  });

  it("retains the local sample until a delete is confirmed, including on network failure", async () => {
    const token = "s".repeat(40);
    const sample = {token,expiresAt:Date.now()+60000,label:"fixture"};
    let local:string|null = JSON.stringify(sample);
    const request = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({deleted:false}))
      .mockResolvedValueOnce(Response.json({deleted:true}));
    vi.stubGlobal("window",{localStorage:{getItem:()=>local,removeItem:()=>{local=null;}},dispatchEvent:vi.fn()});
    vi.stubGlobal("fetch",request);
    try {
      await expect(clearTrialVoiceSample(token)).rejects.toThrow("offline");
      expect(readStoredTrialVoice()).toEqual(sample);
      await expect(clearTrialVoiceSample(token)).rejects.toThrow(/未删除/);
      expect(readStoredTrialVoice()).toEqual(sample);
      await clearTrialVoiceSample(token);
      expect(readStoredTrialVoice()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("downsamples 48kHz PCM to compact 16kHz mono WAV within the upload budget", () => {
    // 25 seconds at 48kHz should be downsampled to 16kHz and trimmed to 20s (~640 KB).
    const chunk = new Float32Array(48_000 * 25);
    const downsampled = downsampleMonoPcm([chunk], 48_000, 16_000);
    expect(downsampled.length).toBe(16_000 * 25);

    const encoded = encodeTrialVoiceWav([chunk], 48_000);
    expect(encoded.durationSeconds).toBe(20);
    expect(encoded.blob.size).toBeLessThanOrEqual(TRIAL_VOICE_MAX_UPLOAD_BYTES);
  });

  it("recognizes only ready MiMo family voices with current consent version", () => {
    const base = {
      id: "v1",
      family_character_id: "c1",
      profile_id: "p1",
      user_id: "u1",
      sample_audio_path: "u1/c1/sample.wav",
      sample_duration_seconds: 14,
      target_model: FAMILY_VOICE_TARGET_MODEL,
      status: "ready" as const,
      error_message: null,
      consent_confirmed_at: "2026-12-12T10:00:00.000Z",
      consent_version: FAMILY_VOICE_CONSENT_VERSION,
      created_at: "2026-12-12T10:00:00.000Z",
      updated_at: "2026-12-12T10:00:00.000Z",
    };
    expect(isReadyMimoFamilyVoice(base)).toBe(true);
    expect(isReadyMimoFamilyVoice({ ...base, status: "processing" })).toBe(false);
    expect(isReadyMimoFamilyVoice({ ...base, target_model: LEGACY_BAILIAN_VOICE_MODEL })).toBe(false);
    expect(isReadyMimoFamilyVoice({ ...base, consent_version: "legacy-2025" })).toBe(false);
    expect(isReadyMimoFamilyVoice(undefined)).toBe(false);
  });
});
