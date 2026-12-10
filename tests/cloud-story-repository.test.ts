import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createCloudStoryRepository } from "@/lib/repositories/cloud-story-repository";
import type { GenerateResponse } from "@/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const STORY_CLOUD_ID = "22222222-2222-4222-8222-222222222222";
const VALID_WEBP_DATA_URI = `data:image/webp;base64,${Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20, 0x00, 0x00, 0x00, 0x00,
]).toString("base64")}`;

function createMockSupabase() {
  const uploadedPaths: string[] = [];
  let savedStoryPayload: Record<string, unknown> | undefined;

  const supabase = {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "token" } },
      }),
    },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async (path: string) => {
          uploadedPaths.push(path);
          return { error: null };
        }),
        createSignedUrls: vi.fn(async (paths: string[]) => ({
          data: paths.map((path) => ({
            path,
            signedUrl: `https://signed.example/${path}`,
          })),
          error: null,
        })),
        remove: vi.fn().mockResolvedValue({ error: null }),
      })),
    },
    from: vi.fn((table: string) => {
      if (table === "saved_stories") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              })),
            })),
          })),
          upsert: vi.fn((payload: Record<string, unknown>) => {
            savedStoryPayload = payload;
            const row = {
              ...payload,
              created_at: "2026-12-10T00:00:00.000Z",
              updated_at: "2026-12-10T00:00:00.000Z",
            };
            return {
              select: vi.fn(() => ({
                single: vi.fn().mockResolvedValue({ data: row, error: null }),
              })),
            };
          }),
        };
      }
      if (table === "saved_story_assets") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: [], error: null }),
            })),
          })),
          upsert: vi.fn().mockResolvedValue({ error: null }),
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                in: vi.fn().mockResolvedValue({ error: null }),
              })),
            })),
          })),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  } as unknown as SupabaseClient;

  return {
    supabase,
    uploadedPaths,
    getSavedStoryPayload: () => savedStoryPayload,
  };
}

describe("cloud-story-repository placeholder demo SVG handling", () => {
  it("skips demo SVG pages while still uploading real completed WebP pages", async () => {
    const { supabase, uploadedPaths, getSavedStoryPayload } =
      createMockSupabase();
    const repo = createCloudStoryRepository(supabase, USER_ID);
    const result: GenerateResponse = {
      storyId: "story-mixed-demo",
      input: {
        childName: "安安",
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "看星星",
        style: "watercolor",
        language: "zh-en",
      },
      coverTitle: "《安安看星星》",
      pages: [
        {
          page: 1,
          zhText: "第一页",
          enText: "Page one",
          illustrationPrompt: "Stars",
          imageUrl: VALID_WEBP_DATA_URI,
          imageStatus: "complete",
        },
        {
          page: 2,
          zhText: "第二页",
          enText: "Page two",
          illustrationPrompt: "Moon",
          imageUrl:
            "data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3CforeignObject%3EStoryBloom%20Demo%3C/foreignObject%3E%3C/svg%3E",
          imageStatus: "demo",
        },
      ],
      totalPages: 2,
      generationMode: "live",
      freeChanceLabel: "",
    };

    const saved = await repo.save({
      result,
      preferredCloudId: STORY_CLOUD_ID,
    });

    expect(uploadedPaths).toEqual([
      `${USER_ID}/${STORY_CLOUD_ID}/page-01.webp`,
      `${USER_ID}/${STORY_CLOUD_ID}/cover.webp`,
    ]);
    const serialized = JSON.stringify(getSavedStoryPayload());
    expect(serialized).not.toContain("data:image/");
    expect(saved.result.pages[0].imageUrl).toContain("page-01.webp");
    expect(saved.result.pages[1].imageUrl).toBeUndefined();
    expect(saved.result.pages[1].imageStatus).toBe("demo");
  });
});
