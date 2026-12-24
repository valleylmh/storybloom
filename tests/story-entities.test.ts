import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createPendingTextGenerationTask } from "@/lib/text-generation-task";
import {
  analyzeStoryProtagonist,
  extractStoryEntitiesLocally,
  orderStoryCast,
} from "@/lib/story-input";
import { generateSchema } from "@/lib/story-generation-schema";
import { buildStoryVisualBible } from "@/lib/story-visual-bible";
import { resolveStoryFamilyCast } from "@/lib/story-family-cast";
import { albumOpenings, backCoverPage, normalizeEdition, pageRange } from "@/lib/story-edition";

describe("story entity extraction and multi-reference schema", () => {
  it.each([["第一次骑自行车", "自行车"], ["今天去公园玩", "公园"]])("keeps a blank lead ahead of references in %s", (idea, name) => {
    const entities = extractStoryEntitiesLocally(idea, "zh");
    expect(orderStoryCast(entities, "zh")[0]).toMatchObject({ name:"", kind:"person" });
    expect(orderStoryCast(entities, "zh")[1].name).toBe(name);
    const child = { name: "乐乐", kind: "person", relation: "孩子", isProtagonist: true } as const;
    expect(orderStoryCast([...entities, child], "zh")).toEqual([child,...entities]);
  });

  it("keeps a child slot in an adaptation when only companions are detected", () => {
    const family = extractStoryEntitiesLocally("妈妈和兔子在田边", "zh");
    expect(orderStoryCast(family, "zh")[0].name).toBe("妈妈");
    expect(orderStoryCast(family, "zh", true).map(item => item.name)).toEqual(["", "妈妈", "兔子"]);
    const named = extractStoryEntitiesLocally("果果带着橙色水壶，和妈妈在田边遇见一只兔子", "zh");
    expect(orderStoryCast(named, "zh", true)[0]).toMatchObject({ name: "果果", relation: "孩子" });
  });

  it("does not absorb trailing time words like 周六 into the protagonist name and extracts scene", () => {
    const idea = "童童周六在家和爸爸玩“四脚游戏”匍匐地板上跑着玩耍";
    expect(analyzeStoryProtagonist(idea, "zh").candidateName).toBe("童童");

    const entities = extractStoryEntitiesLocally(idea, "zh");
    expect(entities.map((item) => [item.name, item.relation, item.kind, item.isProtagonist])).toEqual([
      ["童童", "孩子", "person", true],
      ["爸爸", "爸爸", "person", false],
      ["家里", "场景", "scene", false],
    ]);
  });

  it("extracts protagonist, companions, pets, concrete toys, and scene locally", () => {
    const idea = "童童今天抱着蓝色小恐龙和爸爸、小狗在客厅玩积木";
    const entities = extractStoryEntitiesLocally(idea, "zh", 6);
    expect(entities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "童童", kind: "person", isProtagonist: true }),
        expect.objectContaining({ name: "爸爸", kind: "person", isProtagonist: false }),
        expect.objectContaining({ name: "小狗", kind: "pet", isProtagonist: false }),
        expect.objectContaining({ name: "蓝色小恐龙", kind: "object", isProtagonist: false }),
        expect.objectContaining({ name: "积木", kind: "object", isProtagonist: false }),
        expect.objectContaining({ name: "家里客厅", kind: "scene", isProtagonist: false }),
      ]),
    );
  });

  it("accepts temporary person, pet, object, and scene storyReferences and locks visual bible cleanly", () => {
    const parsed = generateSchema.parse({
      childName: "童童",
      ageGroup: "4-5",
      theme: "custom",
      customTheme: "童童周六在家和爸爸玩“四脚游戏”匍匐地板上跑着玩耍",
      style: "watercolor",
      language: "zh-en",
      storyReferences: [
        {
          id: "ref-1",
          name: "童童",
          relation: "孩子",
          kind: "person",
          appearance: "cheerful 4-year-old boy with short black hair",
          storyReferenceToken: "A".repeat(40),
          isProtagonist: true,
        },
        {
          id: "ref-2",
          name: "爸爸",
          relation: "爸爸",
          kind: "person",
          appearance: "father wearing round glasses",
          storyReferenceToken: "B".repeat(40),
        },
        {
          id: "ref-3",
          name: "蓝色小恐龙",
          relation: "玩具",
          kind: "object",
          appearance: "soft sky-blue plush dinosaur toy",
          storyReferenceToken: "C".repeat(40),
        },
        {
          id: "ref-4",
          name: "家里客厅",
          relation: "场景",
          kind: "scene",
          appearance: "warm wooden floor living room with cream sofa and sunlight",
          storyReferenceToken: "D".repeat(40),
        },
      ],
    });
    expect(parsed.storyReferences).toHaveLength(4);

    const familyCharacters = parsed.storyReferences!.map((ref) => ({
      id: ref.id,
      name: ref.name,
      relation: ref.relation,
      appearance: ref.appearance || ref.name,
      storyReferenceToken: ref.storyReferenceToken,
      isProtagonist: ref.isProtagonist,
    }));

    const bible = buildStoryVisualBible({
      theme: "custom",
      style: "watercolor",
      familyCharacters,
    });
    const sceneLock = bible.characters.find((c) => c.id === "ref-4");
    const toyLock = bible.characters.find((c) => c.id === "ref-3");
    expect(sceneLock?.identityLock).toContain("BACKGROUND SETTING");
    expect(sceneLock?.outfitLock).toContain("no clothing");
    expect(toyLock?.identityLock).toContain("KEY PROP / TOY");

    // Scene reference stays active on pages even if the scene's exact label isn't repeated.
    const castIds = resolveStoryFamilyCast(
      { childName: "童童", familyCharacters },
      { zhText: "童童咯咯笑着往前爬。", enText: "Tongtong crawls forward giggling.", illustrationPrompt: "Tongtong crawls across the floor." },
    );
    expect(castIds).toContain("ref-1");
    expect(castIds).toContain("ref-4");
  });

  it("validates configurable pageCount up to 20 pages and adapts edition openings", () => {
    const base = {
      childName: "童童",
      ageGroup: "4-5" as const,
      theme: "custom" as const,
      customTheme: "童童周六在家和爸爸玩四脚游戏",
      style: "watercolor" as const,
      language: "zh-en" as const,
    };
    expect(generateSchema.parse({ ...base, pageCount: 12 }).pageCount).toBe(12);
    expect(generateSchema.parse({ ...base, pageCount: 20 }).pageCount).toBe(20);
    expect(() => generateSchema.parse({ ...base, pageCount: 21 })).toThrow();
    expect(() => generateSchema.parse({ ...base, pageCount: 3 })).toThrow();

    const edition20 = normalizeEdition(undefined, "", 20);
    expect(edition20.spans).toHaveLength(20);
    expect(edition20.fonts).toHaveLength(22);
    expect(backCoverPage(edition20)).toBe(21);
    const openings = albumOpenings(edition20);
    expect(openings[0]).toEqual([0]);
    expect(openings[openings.length - 1]).toEqual([21]);
    expect(pageRange([21], false, 20)).toBe("封底");
    expect(pageRange([16], false, 20)).toBe("第 16 页");

    const pending = createPendingTextGenerationTask({
      taskId: "task_123456789012",
      storyId: "story_123456",
      reviewBeforeIllustrations: false,
      expectedPages: 12,
    });
    expect(pending.draft?.totalPages).toBe(12);

    const entrySource = readFileSync(
      path.join(process.cwd(), "src/components/book/MinimalStoryEntry.tsx"),
      "utf8",
    );
    expect(entrySource).toContain("pageCount: options.pageCount");
    expect(entrySource).toContain("pageCount: result.pageCount");
  });
});
