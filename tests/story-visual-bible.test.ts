import { describe, expect, it } from "vitest";
import {
  buildStoryVisualBible,
  formatStoryVisualBible,
} from "@/lib/story-visual-bible";
import type { StoryInput } from "@/types";

function createInput(overrides: Partial<StoryInput> = {}): StoryInput {
  return {
    childName: "童童",
    ageGroup: "4-5",
    theme: "custom",
    customTheme: "童童第一次一个人在卧室睡觉",
    style: "fairytale",
    language: "zh-en",
    familyCharacters: [
      {
        id: "child",
        name: "童童",
        relation: "孩子",
        appearance: "五岁短发孩子",
        sourceReferenceAssetPath: "user/child/source.webp",
        canonicalReferenceAssetPath: "user/child/canonical.png",
        referenceAssetPath: "user/child/canonical.png",
        isProtagonist: true,
      },
      {
        id: "mother",
        name: "妈妈",
        relation: "妈妈",
        appearance: "长发妈妈",
        canonicalReferenceAssetPath: "user/mother/canonical.png",
        referenceAssetPath: "user/mother/canonical.png",
      },
    ],
    ...overrides,
  };
}

describe("story visual bible", () => {
  it("locks an adult protagonist's age and proportions even with a childlike legacy description", () => {
    const bible = buildStoryVisualBible(createInput({
      childName: "童童爸", customTheme: "今天很开心",
      familyCharacters: [{
        id: "dad", name: "童童爸", relation: "爸爸", isProtagonist: true,
        appearance: "童童爸，爸爸，4-5 岁年龄感，保持日常发型、脸型和显著特征，穿舒适简洁的绘本服装",
        sourceReferenceAssetPath: "user/dad/source.png", canonicalReferenceAssetPath: "user/dad/canonical.png",
      }],
    }));
    expect(bible.characters[0].identityLock).toContain("ADULT IDENTITY LOCK");
    expect(bible.characters[0].identityLock).not.toContain("4-5 岁");
    expect(bible.characters[0].referenceGuidance).toContain("adult age, height, build, and body proportions");
    expect(bible.characters[0].referenceGuidance).toContain("rendering style only");
  });

  it("locks one exact bedtime outfit and separates face from cartoon reference roles", () => {
    const bible = buildStoryVisualBible(createInput());
    const child = bible.characters[0];

    expect(child.outfitLock).toContain("powder-blue long-sleeve pajama");
    expect(child.outfitLock).toContain("no print and no stripes");
    expect(child.referenceGuidance).toContain(
      "real-photo reference is authoritative for face identity",
    );
    expect(child.referenceGuidance).toContain(
      "canonical cartoon reference is authoritative for hairstyle silhouette",
    );
    expect(bible.continuityPolicy).toContain("never from the previous page");
  });

  it("formats only the characters visible on the current page", () => {
    const prompt = formatStoryVisualBible(
      buildStoryVisualBible(createInput()),
      ["child"],
    );

    expect(prompt).toContain("name=童童");
    expect(prompt).not.toContain("name=妈妈");
    expect(prompt).toContain("OUTFIT LOCK");
  });

  it("chooses distinct concrete outfits for the readers' child and adult roles", () => {
    const bible = buildStoryVisualBible(
      createInput({ theme: "friendship", customTheme: undefined }),
    );

    expect(bible.characters[0].outfitLock).toContain("striped cotton tee, tan trousers");
    expect(bible.characters[1].outfitLock).toContain("button-front shirt, charcoal straight-leg trousers");
    expect(bible.characters[0].outfitLock).not.toContain("reference");
  });

  it("locks confirmed recurring props and parent facts across all pages", () => {
    const bible = buildStoryVisualBible(
      createInput({
        favoriteToy: "蓝色小恐龙",
        favoriteFood: "草莓蛋糕",
        parentFacts: "童童一直抱着小恐龙，蛋糕放在白色盘子里。",
      }),
    );

    expect(bible.continuityPolicy).toContain("RECURRING TOY LOCK");
    expect(bible.continuityPolicy).toContain("蓝色小恐龙");
    expect(bible.continuityPolicy).toContain("FOOD PROP LOCK");
    expect(bible.continuityPolicy).toContain("草莓蛋糕");
    expect(bible.continuityPolicy).toContain("白色盘子");
    expect(bible.continuityPolicy).toContain("do not let it disappear");
  });
});
