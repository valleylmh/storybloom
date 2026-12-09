import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSupabaseAdmin: vi.fn(),
}));

vi.mock("@/lib/email/supabase-admin", () => ({
  getSupabaseAdmin: mocks.getSupabaseAdmin,
}));

import {
  FamilyCharacterVoiceError,
  getFamilyCharacterVoiceForNarration,
} from "@/lib/family-character-voice-server";

function createQuery(result: { data: unknown; error: unknown }) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {};
  query.select = vi.fn(() => query);
  query.eq = vi.fn(() => query);
  query.maybeSingle = vi.fn(async () => result);
  return query;
}

function mockVoiceResult(
  result: { data: unknown; error: unknown },
  characterResult: { data: unknown; error: unknown } = {
    data: { kind: "person" },
    error: null,
  },
) {
  const query = createQuery(result);
  const characterQuery = createQuery(characterResult);
  mocks.getSupabaseAdmin.mockReturnValue({
    from: vi.fn((table: string) =>
      table === "family_characters" ? characterQuery : query,
    ),
  });
  return query;
}

describe("family character voice narration lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED = "1";
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;
  });

  it("does not read or use a cloned voice while the feature is disabled", async () => {
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining("暂未开放"),
    } satisfies Partial<FamilyCharacterVoiceError>);
    expect(mocks.getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it("returns only the authorized sample for the current user and character", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    const characterId = "22222222-2222-4222-8222-222222222222";
    const path = `${userId}/${characterId}/sample.wav`;
    const sha256 = "a".repeat(64);
    const consent = "2026-11-25T12:00:00.000Z";
    const query = mockVoiceResult({ data: {
      status: "ready", target_model: "mimo-v2.5-tts-voiceclone",
      consent_version: "mimo-2026-11", consent_confirmed_at: consent,
      sample_audio_path: path, sample_sha256: sha256,
    }, error: null });
    await expect(getFamilyCharacterVoiceForNarration(userId, characterId)).resolves.toEqual({
      familyCharacterId: characterId, sample: { path, sha256 }, revision: consent,
    });
    expect(query.eq).toHaveBeenCalledWith("user_id", userId);
    expect(query.eq).toHaveBeenCalledWith("family_character_id", characterId);
  });

  it("requires renewed consent before using a legacy recording", async () => {
    mockVoiceResult({ data: { status: "ready", consent_version: "2026-08", voice_id: "legacy" }, error: null });
    await expect(getFamilyCharacterVoiceForNarration("user", "character")).rejects.toMatchObject({
      status: 409, message: expect.stringContaining("授权"),
    });
  });

  it("keeps the existing narration path when no cloned voice exists", async () => {
    mockVoiceResult({ data: null, error: null });

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).resolves.toBeNull();
  });

  it("fails closed when the voice relation is missing from the schema cache", async () => {
    mockVoiceResult({
      data: null,
      error: {
        code: "PGRST205",
        message: "Could not find the table family_character_voices in the schema cache",
      },
    });

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining("数据库部署"),
    } satisfies Partial<FamilyCharacterVoiceError>);
  });

  it("fails closed for a PostgreSQL missing-relation error", async () => {
    mockVoiceResult({
      data: null,
      error: {
        code: "42P01",
        message: 'relation "public.family_character_voices" does not exist',
      },
    });

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 503,
    } satisfies Partial<FamilyCharacterVoiceError>);
  });

  it("does not silently use another voice while enrollment is incomplete", async () => {
    mockVoiceResult({
      data: {
        voice_id: null,
        status: "processing",
        updated_at: "2026-08-09T00:00:00.000Z",
      },
      error: null,
    });

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 409,
    } satisfies Partial<FamilyCharacterVoiceError>);
  });

  it("rejects a stale voice binding after a character becomes a pet", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    const characterId = "22222222-2222-4222-8222-222222222222";
    mockVoiceResult(
      {
        data: {
          target_model: "mimo-v2.5-tts-voiceclone",
          consent_version: "mimo-2026-11",
          sample_audio_path: `${userId}/${characterId}/sample.wav`, sample_sha256: "a".repeat(64),
          status: "ready",
          updated_at: "2026-08-09T00:00:00.000Z",
        },
        error: null,
      },
      { data: { kind: "pet" }, error: null },
    );

    await expect(
      getFamilyCharacterVoiceForNarration(userId, characterId),
    ).rejects.toMatchObject({ status: 409 } satisfies Partial<FamilyCharacterVoiceError>);
  });
});
