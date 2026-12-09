import { describe, expect, it } from "vitest";
import { rebuildStoryPagesFromOutline } from "@/lib/story-outline-server";
import { formatPageWardrobe, resolveStoryWardrobe } from "@/lib/story-wardrobe";
import type { StoryInput, StoryPage, StoryPageOutfit } from "@/types";

const family = [
  { id: "child", name: "小禾", relation: "孩子", appearance: "黑短发", isProtagonist: true },
  { id: "mother", name: "小禾妈", relation: "妈妈", appearance: "齐肩发" },
  { id: "father", name: "小禾爸", relation: "爸爸", appearance: "短发" },
];
const input: StoryInput = {
  childName: "小禾", theme: "custom", customTheme: "一起准备早饭，上学后妈妈练瑜伽",
  language: "zh-en", style: "fairytale", ageGroup: "4-5",
  protagonistFamilyCharacterId: "child", familyCharacters: family,
};
const child = { characterId: "child", outfit: "blue striped tee, tan trousers", outerLayer: "no jacket", footwear: "white socks" };
const mom = { characterId: "mother", outfit: "lavender tee, charcoal leggings", outerLayer: "lavender warm-up jacket", footwear: "white sneakers" };

function scene(n: number, text: string, wardrobe?: StoryPageOutfit[], castIds = ["child", "mother"]): StoryPage {
  return { page: n, zhText: text, enText: "", illustrationPrompt: text, castIds, wardrobe };
}

describe("per-character scene wardrobe", () => {
  it("carries both outfits across eight scenes, changes only the recipient's shoes and the athlete's clothes", () => {
    const shoeCue = "妈妈帮小禾穿上红色运动鞋";
    const yogaCue = "小禾看见小禾妈正在做瑜伽";
    const pages = [
      scene(1, "小禾起床了，妈妈在做早饭。", [child, mom]),
      scene(2, "妈妈在煎鸡蛋，小禾在等。", [{ ...child, outfit: "green school uniform" }]),
      scene(3, "小禾看见瑜伽垫。", [{ ...mom, outerLayer: "black parka", changeCue: "小禾看见瑜伽垫" }]),
      scene(4, shoeCue, [
        { ...child, outfit: "green uniform", footwear: "red sneakers", changeCue: shoeCue },
        { ...mom, footwear: "red sneakers", changeCue: shoeCue },
      ]),
      scene(5, "小禾走在树荫下。", undefined, ["child"]),
      scene(6, "妈妈在校门口抱抱小禾。"),
      scene(7, "妈妈练瑜伽也要加油！", [{ ...mom, outerLayer: "no jacket", changeCue: "妈妈练瑜伽也要加油" }]),
      scene(8, yogaCue, [
        { ...mom, outerLayer: "no jacket", footwear: "bare feet", changeCue: yogaCue },
        { ...child, outfit: "yoga top", footwear: "bare feet", changeCue: yogaCue },
      ]),
    ];
    const wardrobe = resolveStoryWardrobe(input, pages);
    for (const [i, cast] of wardrobe.entries()) {
      expect(cast[0]).toMatchObject({ ...child, footwear: i < 3 ? "white socks" : "red sneakers" });
      if (i === 4) expect(cast).toHaveLength(1);
      else expect(cast[1]).toMatchObject(i === 7 ? { ...mom, outerLayer: "no jacket", footwear: "bare feet" } : mom);
    }
    const replay = pages.map((p, i) => ({ ...p, wardrobe: wardrobe[i] }));
    expect(resolveStoryWardrobe(input, replay)).toEqual(wardrobe);
  });

  it("recomputes a removed wardrobe change on later pages when the parent edits the narration", () => {
    const before = [
      scene(1, "妈妈和小禾出门。", [child, mom]),
      scene(2, "妈妈穿上绿色雨衣。", [{ ...mom, outerLayer: "green raincoat", changeCue: "妈妈穿上绿色雨衣" }]),
      scene(3, "妈妈走到门口。"),
    ];
    const looks = resolveStoryWardrobe(input, before);
    const saved = before.map((p, i) => ({ ...p, wardrobe: looks[i] }));
    const after = rebuildStoryPagesFromOutline(input, saved, [
      before[0], { ...before[1], zhText: "妈妈帮小禾穿上红色雨靴。" }, before[2],
    ]);
    expect(after[1].wardrobe?.[0].footwear).toBe("红色雨靴");
    expect(after[2].wardrobe?.[0].footwear).toBe("红色雨靴");
    expect(after[2].wardrobe?.find(p => p.characterId === "mother")?.outerLayer).toBe(mom.outerLayer);
  });

  it("uses only an adult's own apron action and color when a model omits the change", () => {
    const before = [
      scene(1, "妈妈和小禾做早餐。", [child, mom]),
      scene(2, "妈妈拿出橙色的围裙。妈妈系上围裙，小禾看着她。"),
      scene(3, "小禾没有穿上雨衣。妈妈递给小禾一盘煎蛋。"),
    ];
    const outfits = resolveStoryWardrobe(input, before);
    expect(outfits[2][0]).toMatchObject(child);
    expect(outfits[2][1]).toMatchObject({ ...mom, outerLayer: "橙色的围裙" });
  });

  it("supplies a concrete opening outfit if a model only points back to a reference", () => {
    const [cast] = resolveStoryWardrobe(input, [
      scene(1, "小禾走向餐桌。", [{ ...child, outfit: "same as the photo" }], ["child"]),
    ]);
    expect(cast[0].outfit).toContain("striped cotton tee");
    expect(cast[0].footwear).toBe(child.footwear);
  });

  it("resolves a legacy yoga scene for the parent while keeping the schoolchild in their day clothes", () => {
    const looks = resolveStoryWardrobe(input, [
      scene(1, "妈妈递给小禾一杯牛奶。"),
      scene(2, "小禾看见妈妈背着瑜伽垫。"),
      scene(3, "妈妈练瑜伽也要加油哦！"),
      scene(4, "小禾看见妈妈正在做瑜伽。"),
    ]);
    expect(looks.map(cast => cast[0].outfit)).toEqual(Array(4).fill(looks[0][0].outfit));
    expect(looks[2][1]).toEqual(looks[0][1]);
    expect(looks[3][1]).toMatchObject({ characterId: "mother", outerLayer: "no outer layer", footwear: "bare feet" });
  });

  it("reads separate opening looks from an older English scene and preserves both through the school gate", () => {
    const first = scene(1, "妈妈正在厨房。小禾揉了揉眼睛。");
    first.illustrationPrompt = "Visible action: A child wearing a blue-and-white striped tee and beige trousers, looks at his mother, an adult wearing a lavender activewear jacket and charcoal leggings, cooking breakfast. Story-first composition: keep a clear scene.";
    const looks = resolveStoryWardrobe(
      { ...input, customTheme: "做早餐，送孩子去幼儿园，然后去练瑜伽。" },
      [first, scene(2, "妈妈帮小禾背上书包，系好鞋带。"), scene(3, "小禾看见妈妈在做瑜伽。")],
    );
    expect(looks[0][0]).toMatchObject({ outfit: "a blue-and-white striped tee, beige trousers", footwear: "plain socks" });
    expect(looks[1][0].footwear).toBe("red sneakers");
    expect(looks[2][0].outfit).toBe(looks[0][0].outfit);
    expect(looks[0][1]).toMatchObject({ outfit: "lavender athletic tee, charcoal leggings", outerLayer: "a lavender activewear jacket" });
    expect(looks[1][1].outerLayer).toBe(looks[0][1].outerLayer);
    expect(looks[2][1]).toMatchObject({ outfit: looks[0][1].outfit, outerLayer: "no outer layer", footwear: "bare feet" });
  });

  it("keeps story-only people independent of saved references and skips people who are off screen", () => {
    const band = { characterId: "story:乐手", outfit: "white shirt and black trousers" };
    const pages = [
      scene(1, "小禾听乐手演奏。", [{ ...child, characterId: "story:小禾" }, band], []),
      scene(2, "乐手独自在台上。", [band], []),
      scene(3, "小禾在家想念乐手。", [{ ...child, characterId: "story:小禾" }, band], []),
    ];
    const plan = resolveStoryWardrobe({ ...input, familyCharacters: [], protagonistFamilyCharacterId: undefined }, pages);
    expect(plan.map(cast => cast.map(look => look.characterId))).toEqual([
      ["story:小禾", "story:乐手"], ["story:乐手"], ["story:小禾"],
    ]);
    const onlyChild = resolveStoryWardrobe(input, [
      scene(1, "小禾想念爸爸。", [child, { ...mom, characterId: "father" }, { ...mom, characterId: "story:爸爸" }], ["child"]),
    ]);
    expect(onlyChild[0]).toEqual([child]);
  });

  it("keeps a compact outfit for every listed wearer before a short provider's scene text", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      ...mom, characterId: "story:actor" + i, outfit: "silver cotton blouse with narrow stripes ".repeat(4),
    }));
    const text = formatPageWardrobe(many, [], 800);
    expect(text.length).toBeLessThanOrEqual(800);
    for (let i = 0; i < 8; i++) expect(text).toContain("actor" + i + ":");
  });

  it("reuses an unsaved parent's design across translated role names and omitted proposals", () => {
    const mother = { characterId: "story:Mom", outfit: "sage dress and cream shoes" };
    const onlyChild = { ...child, characterId: "story:小禾" };
    const plan = resolveStoryWardrobe({ ...input, familyCharacters: [] }, [
      scene(1, "小禾和妈妈读书。", [onlyChild, mother], []),
      scene(2, "妈妈递来苹果。", [{ ...mother, characterId: "story:妈妈", outfit: "pink suit" }], []),
      scene(3, "小禾和妈妈去公园。", [onlyChild], []),
    ]);
    expect(plan.map(cast => cast.find(p => p.characterId === "story:Mom")?.outfit))
      .toEqual(Array(3).fill(mother.outfit));
  });
});
