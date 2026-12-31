import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryPage } from "@/types";

const mocks = vi.hoisted(() => ({
  cacheStory: vi.fn(),
  cacheTask: vi.fn(),
  getStory: vi.fn(),
  mutateTask: vi.fn(),
  mutateStory: vi.fn(),
  preload: vi.fn(async () => undefined),
  publishStory: vi.fn(),
  generateStoryText: vi.fn(),
  createAnchor: vi.fn(),
  logEvent: vi.fn(),
  getReferenceProvider: vi.fn(),
}));

vi.mock("@/lib/storage", () => ({
  cacheStory: mocks.cacheStory,
  cacheTextGenerationTask: mocks.cacheTask,
  getCachedStory: mocks.getStory,
  mutateCachedTextGenerationTask: mocks.mutateTask,
  mutateCachedStory: mocks.mutateStory,
  publishTextGenerationStory: mocks.publishStory,
}));
vi.mock("@/lib/story-generator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/story-generator")>()),
  generateStoryText: mocks.generateStoryText,
}));
vi.mock("@/lib/story-character-anchor", () => ({
  createStoryCharacterAnchorToken: mocks.createAnchor,
}));
vi.mock("@/lib/image-generator", () => ({
  createDemoPages: (pages: StoryPage[]) =>
    pages.map((page) => ({
      ...page,
      imageStatus: "demo" as const,
      imageUrl: `demo:${page.illustrationPrompt}`,
    })),
  getImageToImageProviderForPage: mocks.getReferenceProvider,
  getSlowIllustrationProvider: vi.fn(async () => "orbitix"),
  preloadStoryReferences: mocks.preload,
}));
vi.mock("@/lib/generation-observability", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/lib/generation-observability")
  >();
  return { ...original, logGenerationEvent: mocks.logEvent };
});

import { computeTextGeneration, executeTextGeneration } from "@/lib/text-generation-executor";

const task = {
  taskId: "task_123456789012",
  storyId: "story-123456",
  status: "generating_text" as const,
  reviewBeforeIllustrations: true,
  durableJob: true,
  durableJobId: "job_123456789012",
  durableJobAttempt: 1,
  createdAt: "2026-08-13T02:00:00.000Z",
  updatedAt: "2026-08-13T02:00:00.000Z",
};
const publishIdentity = {
  durableJobId: task.durableJobId,
  durableJobAttempt: task.durableJobAttempt,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getReferenceProvider.mockReturnValue("cpa");
  mocks.generateStoryText.mockResolvedValue({
    coverTitle: "童童的故事",
    pages: [
      {
        page: 1,
        zhText: "第一页",
        enText: "Page one",
        illustrationPrompt: "scene one",
      },
    ],
  });
  mocks.publishStory.mockImplementation(async ({ story }) => ({
    ...story,
    textGenerationJobId: task.durableJobId,
    textGenerationJobAttempt: task.durableJobAttempt,
    revision: 1,
  }));
  mocks.mutateTask.mockImplementation(async (_taskId, mutator) => {
    const decision = await mutator(task);
    return decision
      ? {
          task: decision.nextTask || task,
          value: decision.value,
          updated: Boolean(decision.nextTask),
        }
      : null;
  });
  mocks.getStory.mockResolvedValue(null);
});

afterEach(() => vi.unstubAllEnvs());

describe("durable text publication fencing", () => {
  it("creates a family anchor without CPA keys and plans all pages through the reference order", async () => {
    vi.stubEnv("CPA_API_KEY", "");
    vi.stubEnv("CPA_BASE_URL", "");
    mocks.getReferenceProvider.mockImplementation((page: number) => page <= 4 ? "openai" : "orbitix");
    mocks.createAnchor.mockResolvedValue("new-story-anchor-token");
    mocks.generateStoryText.mockResolvedValue({
      coverTitle: "童童的故事",
      pages: Array.from({ length: 8 }, (_, index) => ({
        page: index + 1, zhText: "童童读书", enText: "Tongtong reads",
        illustrationPrompt: "A child reads", castIds: ["child"],
        wardrobe: [{ characterId: "child", outfit: index ? "yellow coat" : "blue tee and tan trousers", footwear: "red sneakers" }],
      })),
    });
    const protagonist = {
      id: "child", name: "童童", relation: "孩子", appearance: "短发",
      sourceReferenceAssetPath: "user/child/source.png", isProtagonist: true,
    };
    const generated = await computeTextGeneration({
      storyId: "reference-story",
      storyInput: {
        childName: "童童", ageGroup: "4-5", theme: "custom", customTheme: "给爸爸画画",
        style: "fairytale", language: "zh-en", familyCharacters: [protagonist],
        visualBible: { version: 1, seriesStyleLock: "clay", paletteLock: "warm",
          continuityPolicy: "fixed identity", characters: [{
            id: "child", name: "童童", identityLock: "same person", outfitLock: "default shirt", referenceGuidance: "preserve face",
          }] },
      },
      protagonistCharacter: protagonist, familyCharacters: [protagonist],
      dailyLimit: 3, reviewBeforeIllustrations: true,
    });
    expect(mocks.createAnchor).toHaveBeenCalledOnce();
    expect(mocks.createAnchor.mock.calls[0][0].visualBible.characters[0].outfitLock)
      .toBe("blue tee and tan trousers, red sneakers");
    expect(generated.story.input.familyCharacters?.[0].storyReferenceToken).toBe("new-story-anchor-token");
    expect(generated.story.pages.map((page) => page.imagePlannedProvider)).toEqual([
      "openai", "openai", "openai", "openai", "orbitix", "orbitix", "orbitix", "orbitix",
    ]);
    expect(mocks.generateStoryText).toHaveBeenCalledOnce();
  });

  it("lets the manuscript open before a reference, then merges the anchor without touching concurrent edits", async () => {
    const child = { id: "child", name: "童童", relation: "孩子", appearance: "短发", isProtagonist: true,
      sourceReferenceAssetPath: "private/child.webp" };
    mocks.generateStoryText.mockResolvedValueOnce({
      coverTitle: "春天", pages: [
        { page: 1, zhText: "第一", enText: "One", illustrationPrompt: "child", castIds: ["child"] },
        { page: 2, zhText: "第二", enText: "Two", illustrationPrompt: "sky", castIds: [] },
      ],
    });
    const generated = await computeTextGeneration({
      taskId: "task_123456789012", storyId: "book-a", protagonistCharacter: child,
      familyCharacters: [child], dailyLimit: 3, reviewBeforeIllustrations: false,
      storyInput: {
        childName: "童童", style: "watercolor", language: "zh-en", theme: "custom", ageGroup: "4-5",
        familyCharacters: [child], visualBible: { version: 1, seriesStyleLock: "style",
          paletteLock: "warm", continuityPolicy: "same", characters: [] },
      },
    });
    expect(mocks.preload).toHaveBeenCalledWith("book-a", [child]);
    expect(mocks.createAnchor).not.toHaveBeenCalled();
    expect(generated.response.pages[0].referencePendingUntil).toBeGreaterThan(Date.now());
    expect(generated.response.pages[1].referencePendingUntil).toBeUndefined();
    const latest = { ...generated.story, pages: generated.story.pages.map(p => ({ ...p, zhText: "新稿" })) };
    mocks.createAnchor.mockResolvedValueOnce("anchor");
    mocks.mutateStory.mockImplementationOnce((_id, update) => {
      const { nextStory } = update(latest);
      expect(nextStory.input.familyCharacters[0].storyReferenceToken).toBe("anchor");
      expect(nextStory.pages[0].referencePendingUntil).toBeUndefined();
      expect(nextStory.pages[0].zhText).toBe("新稿");
      return { story: nextStory };
    });
    await generated.finishReference?.();
    expect(mocks.mutateStory).toHaveBeenCalledOnce();
  });

  it("returns the remaining free-generation count captured at reservation time", async () => {
    const result = await executeTextGeneration({
      task,
      storyInput: {
        childName: "童童",
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "整理书包",
        style: "watercolor",
        language: "zh",
      },
      familyCharacters: [],
      dailyLimit: 3,
      freeGenerationsRemaining: 2,
      persistTerminalFailure: false,
      publishIdentity,
      publishFence: vi.fn().mockResolvedValue(true),
    });

    expect(result.outcome).toBe("succeeded");
    if (result.outcome === "succeeded") {
      expect(result.generated.response.freeChanceLabel).toBe("今日剩余 2 / 3 次");
      expect(result.generated.response.freeGenerationsRemaining).toBe(2);
      expect(result.generated.response.freeGenerationsLimit).toBe(3);
    }
  });

  it("does not publish the task result when the lease is lost after Story publication", async () => {
    const publishFence = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const outcome = await executeTextGeneration({
      task,
      storyInput: {
        childName: "童童",
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "整理书包",
        style: "watercolor",
        language: "zh",
      },
      familyCharacters: [],
      dailyLimit: 3,
      persistTerminalFailure: false,
      publishIdentity,
      publishFence,
    });

    expect(outcome.outcome).toBe("failed");
    expect(mocks.publishStory).toHaveBeenCalledWith(
      expect.objectContaining(publishIdentity),
    );
    expect(mocks.mutateTask).not.toHaveBeenCalled();
    expect(mocks.cacheTask).not.toHaveBeenCalled();
  });

  it("rejects task publication when a newer attempt takes ownership after Story publication", async () => {
    const newerTask = { ...task, durableJobAttempt: 2 };
    mocks.mutateTask.mockImplementationOnce(async (_taskId, mutator) => {
      const decision = await mutator(newerTask);
      return decision ? { task: newerTask, value: decision.value, updated: false } : null;
    });

    const outcome = await executeTextGeneration({
      task,
      storyInput: {
        childName: "童童",
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "整理书包",
        style: "watercolor",
        language: "zh",
      },
      familyCharacters: [],
      dailyLimit: 3,
      persistTerminalFailure: false,
      publishIdentity,
      publishFence: vi.fn().mockResolvedValue(true),
    });

    expect(outcome.outcome).toBe("failed");
    expect(mocks.publishStory).toHaveBeenCalled();
    expect(mocks.mutateTask).toHaveBeenCalledWith(
      task.taskId,
      expect.any(Function),
      {
        publishStoryFence: {
          storyId: task.storyId,
          ...publishIdentity,
        },
      },
    );
    expect(mocks.cacheTask).not.toHaveBeenCalled();
  });

  it("reuses a parent-confirmed story Anchor instead of generating another one", async () => {
    const protagonist = {
      id: "123e4567-e89b-42d3-a456-426614174000",
      name: "童童",
      relation: "孩子",
      appearance: "齐耳短发、圆框眼镜、黄色外套",
      sourceReferenceAssetPath: "user/child/source.webp",
      canonicalReferenceAssetPath: "user/child/canonical.png",
      storyReferenceToken:
        "abcdefghijklmnopqrstuvwxyzABCDEF1234567890_-storyanchor",
      isProtagonist: true,
    };
    await executeTextGeneration({
      task,
      storyInput: {
        childName: "童童",
        protagonistFamilyCharacterId: protagonist.id,
        ageGroup: "4-5",
        theme: "custom",
        customTheme: "家庭专属版石猴出世",
        style: "fairytale",
        language: "zh-en",
        familyCharacters: [protagonist],
        visualBible: {
          version: 1,
          seriesStyleLock: "style",
          paletteLock: "palette",
          continuityPolicy: "continuity",
          characters: [],
        },
      },
      protagonistCharacter: protagonist,
      familyCharacters: [protagonist],
      dailyLimit: 3,
      persistTerminalFailure: false,
      publishIdentity,
      publishFence: vi.fn().mockResolvedValue(true),
    });

    expect(mocks.createAnchor).not.toHaveBeenCalled();
    expect(mocks.generateStoryText).toHaveBeenCalledWith(
      expect.objectContaining({
        familyCharacters: [expect.objectContaining({ storyReferenceToken: protagonist.storyReferenceToken })],
      }),
    );
  });
});

it("publishes the same reduced initial pool to the worker and the workbench", async () => {
  vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY", "4");
  const pool = ["magpie", "orbitix", "mengmaai", "lupi"];
  mocks.getReferenceProvider.mockImplementation((n: number) => pool[(n - 1) % 4]);
  mocks.generateStoryText.mockResolvedValue({
    coverTitle: "米粒和小满的红风筝",
    pages: Array.from({ length: 8 }, (_, i) => ({
      page: i+1, zhText: "一起放飞风筝", enText: "Fly a kite together", illustrationPrompt: "Two children",
    })),
  });
  const result = await computeTextGeneration({
    storyId: "kite-replay", familyCharacters: [], dailyLimit: 3, reviewBeforeIllustrations: false,
    storyInput: {
      childName: "米粒", style: "watercolor", language: "zh-en", theme: "custom", ageGroup: "4-5",
      customCharacterReferenceToken: "local-reference",
    },
  });
  for (const pages of [result.story.pages, result.response.pages]) {
    expect(pages.map(p => p.imageDeferredProvider)).toEqual(Array(8).fill("orbitix"));
  }
});

it("bounds Worker draft writes across a revision while publishing every final page", async () => {
  vi.stubEnv("STORYBLOOM_WORKER_ASSETS", "1");
  const pages = Array.from({ length: 8 }, (_, i) => ({
    page: i + 1, zhText: "小鸟飞", enText: "Fly", illustrationPrompt: "A bird",
  }));
  mocks.generateStoryText.mockImplementationOnce(async (_, publish) => {
    for (let pass = 0; pass < 2; pass++) {
      if (pass) await publish({ pages: [], revising: true });
      for (let i = 0; i <= pages.length; i++) {
        await publish({ totalPages: 8, pages: pages.slice(0, i) });
      }
    }
    return { pages, coverTitle: "小鸟飞" };
  });
  const result = await computeTextGeneration({
    taskId: task.taskId, storyId: task.storyId, publishIdentity,
    familyCharacters: [], dailyLimit: 3, reviewBeforeIllustrations: false,
    storyInput: { childName: "小鸟", style: "watercolor", language: "zh-en", theme: "custom", ageGroup: "4-5" },
  });
  expect(mocks.mutateTask).toHaveBeenCalledTimes(5);
  expect(result.response.pages).toHaveLength(8);
  expect(result.story.pages).toHaveLength(8);
});
