import { leafWidth, turnProfile } from "@/lib/album-turn";
import { describe, expect, it } from "vitest";
import { applyInteriorStyle, bilingualPairs, changeFont, isOverprint, loneSinglePartner, normalizeEdition, narrationForPage, updateLayout, getAlbumImage } from "@/lib/story-edition";
import { drawExportOpening, drawOpening, editionLines, overlaps } from "@/lib/story-edition-canvas";
import { SAMPLE_BOOKS } from "@/lib/sample-books";
import { fromPersistedStorySnapshot, toPersistedStorySnapshot } from "@/lib/persistence/story-snapshot";
import { createHistoryRecord } from "@/lib/client-history";

describe("personal book editions", () => {
  it("assigns an editable design to legacy stories and preserves the other pages on a local change", () => {
    const base = normalizeEdition(undefined, "晚安");
    expect(base.layouts.length).toBe(8);
    expect(base.dedication).toBe("晚安");
    const next = updateLayout(base, 3, "night", 1.15);
    expect(next.layouts[2]).toBe("night");
    expect(next.sizes[2]).toBe(1.15);
    expect(next.layouts.filter((_,i) => i !== 2)).toEqual(base.layouts.filter((_,i) => i !== 2));
    expect(updateLayout(next, 2, "arch", .86, true).layouts).toEqual(Array(8).fill("arch"));
  });
  it("rejects unknown layout values, invalid cover pages and credential-bearing bylines", () => {
    const edition = normalizeEdition({theme:"constructor" as "pine",cover:15,coverLayout:"fake" as "arch",layouts:["fake" as "arch"], sizes:[5]});
    expect(edition).toEqual(normalizeEdition());
    expect(edition.coverLayout).toBe("arch");
    const saved = toPersistedStorySnapshot({...SAMPLE_BOOKS[1],edition:{...edition,byline:"Bearer dummy-token"}});
    expect(saved.edition?.byline).not.toContain("dummy-token");
  });
  it("preserves title, byline, cover and design through the account snapshot and a task refresh", () => {
    const original = SAMPLE_BOOKS[1];
    const edition = updateLayout(normalizeEdition({cover:6,coverLayout:"band",byline:"安安和妈妈",dedication:"晚安"}), 3, "night", 1);
    const book = { ...original, coverTitle:"我的月亮",edition };
    const restored = fromPersistedStorySnapshot(toPersistedStorySnapshot(book));
    expect(restored.edition).toEqual(edition);
    expect(createHistoryRecord(original,createHistoryRecord(book)).result).toMatchObject({coverTitle:"我的月亮",edition});
    expect(getAlbumImage(book,0)).toBe(book.pages[5].imageUrl);
    expect(getAlbumImage(book,9)).toBeUndefined();
  });
  it("retains old layouts and defaults legacy pages to a centered crop and book typeface", () => {
    const legacy = normalizeEdition({ layouts:["left","arch","right","night"] });
    expect(legacy.fonts).toEqual(Array(10).fill("serif"));
    expect(legacy.focusY).toEqual(Array(8).fill(50));
    expect(legacy.positions).toEqual(Array(8).fill(7));
    expect(legacy.layouts.slice(0,4)).toEqual(["left","arch","right","night"]);
    const invalid = normalizeEdition({ fonts:["fake" as "sans"], positions:[10, -1, 3.5], focusY:[-20, 180, NaN] });
    expect(invalid.fonts[0]).toBe("serif");
    expect(invalid.positions.slice(0,3)).toEqual([7,7,7]);
    expect(invalid.focusY.slice(0,3)).toEqual([0,100,50]);
  });
  it("applies design to the eight interiors without changing the cover fonts or individual crops", () => {
    const book = normalizeEdition({fonts:["brush"],positions:[7,2],focusY:[30,60]});
    const second = updateLayout(changeFont(book,2,"playful"),2,"overlay",1.15);
    expect(second.fonts[2]).toBe("playful");
    expect(second.fonts[1]).toBe("serif");
    const applied = applyInteriorStyle(second,2);
    expect(applied.fonts).toEqual(["brush",...Array(8).fill("playful"),"serif"]);
    expect(applied.layouts).toEqual(Array(8).fill("overlay"));
    expect(applied.positions).toEqual(Array(8).fill(2));
    expect(applied.sizes).toEqual(Array(8).fill(1.15));
    expect(applied.focusY).toEqual(book.focusY);
    expect(isOverprint("note")).toBe(true);
    expect(isOverprint("top")).toBe(false);
    expect(isOverprint("bottom")).toBe(false);
    expect(changeFont(second,2,"xiaowei",true)).toEqual({...second, fonts:Array(10).fill("xiaowei")});
  });
  it("persists the cover, interior and dedication typefaces with placement in the approved book only", () => {
    const edition = normalizeEdition({
      layouts:["note","overlay","top","bottom"],positions:[0,8],focusY:[12,80],
      fonts:["playful","brush","sans","xiaowei",...Array(5).fill("serif"),"brush"],
    });
    const book = {...SAMPLE_BOOKS[1],edition};
    const snapshot = toPersistedStorySnapshot(book);
    expect(fromPersistedStorySnapshot(snapshot).edition).toEqual(edition);
    expect(createHistoryRecord(SAMPLE_BOOKS[1],createHistoryRecord(book)).result.edition).toEqual(edition);
  });
  it("formats the adopted page for each narration language and handles missing translations", () => {
    const page = { zhText: "星光", enText:"Starlight" };
    expect(narrationForPage(page, "zh-en")).toBe("星光\nStarlight");
    expect(narrationForPage(page, "en")).toBe("Starlight");
    expect(narrationForPage({...page,zhText:""}, "zh")).toBe("Starlight");
    // Explicit newline alignment is preserved verbatim line-by-line.
    expect(bilingualPairs(
      "客厅里，阳光暖暖的，童童和爸爸准备好啦。\n投篮比赛开始！",
      "In the warm living room, Tongtong and Dad are ready.\nThe shooting game begins!",
    )).toEqual([
      { zh: "客厅里，阳光暖暖的，童童和爸爸准备好啦。", en: "In the warm living room, Tongtong and Dad are ready." },
      { zh: "投篮比赛开始！", en: "The shooting game begins!" },
    ]);
    // Legacy single-paragraph text with shifted sentence boundaries re-aligns
    // along matching clause boundaries instead of pairing mismatched sentences.
    const shifted = bilingualPairs(
      "客厅里，阳光暖暖的。童童和爸爸准备好啦，投篮比赛开始！",
      "In the warm living room, Tongtong and Dad are ready. The shooting game begins!",
    );
    expect(shifted).toHaveLength(2);
    expect(shifted[0]).toEqual({ zh: "客厅里，阳光暖暖的。", en: "In the warm living room," });
    expect(shifted[1]).toEqual({ zh: "童童和爸爸准备好啦，投篮比赛开始！", en: "Tongtong and Dad are ready. The shooting game begins!" });
    // Legacy 3-sentence Chinese paired with 2-sentence English aligns cleanly.
    expect(bilingualPairs(
      "客厅里，阳光暖暖的。童童和爸爸准备好啦。投篮比赛开始！",
      "In the warm living room, Tongtong and Dad are ready. The shooting game begins!",
    )).toEqual([
      { zh: "客厅里，阳光暖暖的。童童和爸爸准备好啦。", en: "In the warm living room, Tongtong and Dad are ready." },
      { zh: "投篮比赛开始！", en: "The shooting game begins!" },
    ]);
  });
  it("wraps words, long strings and Chinese punctuation without truncation", () => {
    expect(editionLines("Good night,\nMoon", 7, s => s.length)).toEqual(["Good","night,","Moon"]);
    expect(editionLines("每晚安安。",4,s=>s.length)).toEqual(["每晚安","安。"]);
    expect(editionLines("ABCDEFGHI",4,s=>s.length).join("")).toBe("ABCDEFGHI");
  });
  it.each([
    ["真好！", "我喜欢你。", "This is really, really wonderful!", "I like you."],
    ["我爱你。", "晚安。", "I love you so much.", "Goodnight."],
    ["再见。", "你好。", "Bye.", "Hello, my dear friend."],
  ])("keeps complete translations for %s%s despite length differences", (a, b, first, second) => {
    const zhText = a + b;
    const enText = first + " " + second;
    expect(bilingualPairs(zhText, enText)).toEqual([{zh:a, en:first}, {zh:b, en:second}]);
    expect(narrationForPage({zhText,enText}, "zh-en")).toBe([a,first,b,second].join("\n"));
  });
  it("aligns dense text up to the editor limit without dropping or duplicating a clause", () => {
    const zh = "啊，".repeat(999) + "啊。";
    const en = "One. Two. Three. Four. Five. Six.";
    const rows = bilingualPairs(zh, en);
    expect(rows).toHaveLength(6);
    expect(rows.map(row => row.zh).join("")).toBe(zh);
    expect(rows.map(row => row.en).join(" ")).toBe(en);
  });
  it("suggests an adjacent spread partner when a single page stands alone", () => {
    const onlySecond = normalizeEdition({ spans: [2, 1, 2, 2, 2, 2, 2, 2] });
    expect(loneSinglePartner(onlySecond, 2)).toBe(3);
    expect(loneSinglePartner(onlySecond, 1)).toBeNull();
    const onlyLast = normalizeEdition({ spans: [2, 2, 2, 2, 2, 2, 2, 1] });
    expect(loneSinglePartner(onlyLast, 8)).toBe(7);
    const paired = normalizeEdition({ spans: [2, 1, 1, 2, 2, 2, 2, 2] });
    expect(loneSinglePartner(paired, 2)).toBeNull();
    expect(loneSinglePartner(paired, 3)).toBeNull();
  });
});

describe("caption layout in PDF and flipbook exports", () => {
  // Use fixed glyph metrics and the editor's no-image placeholder in Node.
  function canvas() {
    const noop = () => undefined;
    const surface = { getContext: () => ({
      canvas: surface, measureText: (value: string) => ({width: Array.from(value).length * 24}),
      createLinearGradient: () => ({addColorStop:noop}),
      fillRect:noop, save:noop, restore:noop, translate:noop, beginPath:noop, lineTo:noop,
      quadraticCurveTo:noop, rotate:noop, fill:noop, fillText:noop,
    }) };
    return surface as unknown as HTMLCanvasElement;
  }
  function book(zhText: string, enText: string, separate = false) {
    const point = { x: 0.45, y: 0.6 };
    const edition = normalizeEdition({
      layouts:["left","overlay"],
      captions:[{zh:{},en:{}}, {zh:{point}, en:{point}, separate}],
    });
    return { edition, coverTitle:"晚安", pages: [1,2].map(page => ({
      page, zhText, enText, illustrationPrompt:"",
    })) };
  }
  it.each([
    ["zh", "第一行\n第二行", ""],
    ["en", "", "First line\nSecond line"],
  ])("moves multiline %s text as one box with separate baselines", async (language, zh, en) => {
    const drawn = await drawExportOpening(canvas(),book(zh,en),[2],false);
    expect(drawn.boxes).toHaveLength(1);
    expect(drawn.boxes[0].language).toBe(language);
    expect(drawn.textLines.map(line => line.text)).toEqual((zh || en).split("\n"));
    expect(drawn.textLines[0].centerY).toBeLessThan(drawn.textLines[1].centerY);
    expect(overlaps(drawn.boxes)).toBe(false);
  });
  it.each([
    ["早安。\n晚安。", "Morning.\nNight."],
    ["早安。晚安。", "Morning. Night."],
  ])("orders independent caption highlights by narration without moving the text boxes (%s)", async (zh, en) => {
    const separated = book(zh, en, true);
    separated.edition.captions[1].en.point = { x: .5, y: .2 };
    const { boxes, textLines } = await drawExportOpening(canvas(),separated,[2],false);
    expect(boxes).toHaveLength(2);
    expect(textLines.map(line => line.text).join("\n")).toBe(narrationForPage(separated.pages[1], "zh-en"));
    expect(textLines[0].centerY).toBeGreaterThan(textLines[1].centerY);
    if (!zh.includes("\n")) expect(textLines[2].left).toBeGreaterThan(textLines[0].left);
  });
  it("keeps linked pairs alternating while rejecting overlapping independent captions at export", async () => {
    const linked = await drawExportOpening(canvas(),book("早安。\n晚安。","Morning.\nNight."),[2],false);
    expect(linked.textLines.map(line => line.language)).toEqual(["zh","en","zh","en"]);
    const conflict = book("早安。","Morning.",true);
    expect(overlaps((await drawOpening(canvas(),conflict,[2],false)).boxes)).toBe(true);
    await expect(drawExportOpening(canvas(),conflict,[2],false)).rejects.toThrow("第 2 页中英文重叠");
  });
  it("allows overflow in a draft but rejects the offending page at export", async () => {
    const tooLong = book("晚安。".repeat(600),"");
    expect((await drawOpening(canvas(),tooLong,[2],false)).overflow).toBe(2);
    await expect(drawExportOpening(canvas(),tooLong,[2],true)).rejects.toThrow("Page 2 is too long");
  });
});

describe("book turn geometry", () => {
  it("centers the hinge, projects lifted paper and ends on the opposite face", () => {
    for (const rigid of [true,false]) {
      const start = turnProfile(0,rigid), end = turnProfile(1,rigid);
      expect(start[0]).toEqual({x:0,h:1000});
      expect(start.at(-1)!.x).toBeCloseTo(leafWidth);
      expect(end.at(-1)!.x).toBeCloseTo(-leafWidth);
      expect(turnProfile(.5,rigid).at(-1)!.h).toBeGreaterThan(1000);
      const forward = turnProfile(.33,rigid), reverse = turnProfile(.67,rigid);
      // The tip travels symmetrically. Interior sections of a curling leaf
      // lead or trail the tip, while a board stays planar throughout.
      expect(forward.at(-1)!.x).toBeCloseTo(-reverse.at(-1)!.x);
      expect(forward.at(-1)!.h).toBeCloseTo(reverse.at(-1)!.h);
      const unproject = (point: { x: number; h: number }) =>
        ({ x: point.x * 1000 / point.h, z: 8600 * (1 - 1000 / point.h) });
      const world = forward.map(unproject);
      const arcLength = world.slice(1).reduce((length, v, i) =>
        length + Math.hypot(v.x - world[i].x, v.z - world[i].z), 0);
      expect(arcLength).toBeCloseTo(leafWidth);
      if (rigid) forward.forEach((point,i) => {
        expect(point.x).toBeCloseTo(-reverse[i].x);
        expect(point.h).toBeCloseTo(reverse[i].h);
      });
    }
  });
  it("turns both cover boards as rigid planes and lets the interior bow", () => {
    const middle = (rigid: boolean) => turnProfile(.5,rigid)[48].x;
    expect(middle(true)).toBeCloseTo(0);
    expect(Math.abs(middle(false))).toBeGreaterThan(25);
  });
});

it("preserves the complete illustration at the workbench aspect ratios", async () => {
  const { fitIllustration } = await import("@/lib/story-edition-canvas");
  for (const [w,h] of [[1536,1024],[1199,1312],[1254,1254],[1024,1024]]) {
    for (const box of [{x:0,y:0,w:900,h:1000},{x:70,y:125,w:760,h:800}]) {
      const rect = fitIllustration(box,w,h);
      expect(rect.x).toBeGreaterThanOrEqual(box.x-0.001);
      expect(rect.y).toBeGreaterThanOrEqual(box.y-0.001);
      expect(rect.x+rect.w).toBeLessThanOrEqual(box.x+box.w+0.001);
      expect(rect.y+rect.h).toBeLessThanOrEqual(box.y+box.h+0.001);
      expect(rect.w/rect.h).toBeCloseTo(w/h);
    }
  }
});
