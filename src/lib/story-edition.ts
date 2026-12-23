import type { GenerateResponse, StoryPage } from "@/types";

export const pageLayouts = [
  "overlay", "note", "top", "bottom", "left", "right", "arch", "gallery", "night",
] as const;
export const coverLayouts = ["arch", "full", "band", "frame", "circle"] as const;
export type CoverLayout = typeof coverLayouts[number];
export const typefaces = ["serif", "sans", "playful", "xiaowei", "brush"] as const;
export type Typeface = typeof typefaces[number];

const serif = 'Georgia, "Songti SC", "Noto Serif CJK SC", "STSong", serif';
const sans = 'Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
export const fontOptions = {
  serif: { name: "经典宋体", en: "Serif", family: serif, sample: serif, weight: 600, web: "" },
  sans: { name: "清新黑体", en: "Sans", family: sans, sample: sans, weight: 500, web: "" },
  playful: { name: "站酷快乐体", en: "KuaiLe", family: "SBKuaiLe, " + sans, sample: "SBKuaiLeSample", weight: 400, web: "SBKuaiLe" },
  xiaowei: { name: "站酷小薇体", en: "XiaoWei", family: "SBXiaoWei, " + serif, sample: "SBXiaoWeiSample", weight: 400, web: "SBXiaoWei" },
  brush: { name: "毛笔楷书", en: "Ma Shan Zheng", family: "SBMaShan, " + serif, sample: "SBMaShanSample", weight: 400, web: "SBMaShan" },
};
export const positions = [
  ["左上","Top left"], ["上方居中","Top center"], ["右上","Top right"],
  ["左侧居中","Middle left"], ["正中","Center"], ["右侧居中","Middle right"],
  ["左下","Bottom left"], ["下方居中","Bottom center"], ["右下","Bottom right"],
] as const;
export function isOverprint(layout: PageLayout) {
  return layout === "overlay" || layout === "note";
}
export function isPanorama(layout: PageLayout) {
  return isOverprint(layout) || layout === "top" || layout === "bottom";
}
export type PageLayout = typeof pageLayouts[number];
export const paperThemes = {
  pine: { paper: "#faf6e9", ink: "#244840", lining: "#e8eee0", gold: "#b07839", name: "松林绿", en: "Pine" },
  cherry: { paper: "#fff5ee", ink: "#813e40", lining: "#f9ded3", gold: "#ba6048", name: "野蔷薇", en: "Rose" },
  ocean: { paper: "#f4f7f8", ink: "#274872", lining: "#dfeaf2", gold: "#aa7133", name: "远山蓝", en: "Ocean" },
  cocoa: { paper: "#fff6e3", ink: "#664436", lining: "#f4e5c9", gold: "#a6682a", name: "蜂蜜棕", en: "Honey" },
};
export type PaperTheme = keyof typeof paperThemes;
export type CopyLanguage = "zh" | "en";
export type CaptionPoint = { x: number; y: number };
export type CaptionStyle = {
  font?: Typeface;
  size?: number;
  color?: string;
  // Center relative to the story's own canvas, never the viewport or the facing page.
  point?: CaptionPoint;
  width?: number;
};
type Captions = Record<CopyLanguage, CaptionStyle> & {
  separate?: boolean;
  pairedPoint?: CaptionPoint;
};
export type PageSpan = 1 | 2;
export const minTextSize = 20;
export const maxTextSize = 96;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high,v));

function cleanCaption(style?: CaptionStyle): CaptionStyle {
  const next: CaptionStyle = {};
  if (!style || typeof style !== "object") return next;
  if (style.font && typefaces.includes(style.font)) next.font = style.font;
  if (typeof style.size === "number" && Number.isFinite(style.size)) {
    next.size = clamp(Math.round(style.size),minTextSize,maxTextSize);
  }
  if (typeof style.width === "number" && Number.isFinite(style.width)) next.width = clamp(Math.round(style.width),25,87);
  if (typeof style.color === "string" && /^#[0-9a-f]{6}$/i.test(style.color)) next.color = style.color.toLowerCase();
  const pt = style.point;
  if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
    next.point = {x:clamp(pt.x,0,1), y:clamp(pt.y,0,1)};
  }
  return next;
}

function cleanPair(pair?: Captions): Captions {
  const zh = cleanCaption(pair?.zh);
  const en = cleanCaption(pair?.en);
  const pairedPoint = cleanCaption({point:pair?.pairedPoint}).point;
  return {
    zh, en, ...(pairedPoint ? {pairedPoint} : {}),
    ...(pair?.separate === true ? {separate:true} : {}),
  };
}

export type Edition = {
  byline: string;
  dedication: string;
  cover: number;
  coverLayout: CoverLayout;
  theme: PaperTheme;
  layouts: PageLayout[];
  sizes: number[];
  // Unlike interior layouts, typography also applies to cover (0) and back (9).
  fonts: Typeface[];
  positions: number[];
  focusY: number[];
  spans: PageSpan[];
  captions: Captions[];
};
const defaults: PageLayout[] = ["left", "arch", "right", "gallery", "left", "right", "arch", "left"];
export function backCoverPage(editionOrCount: Edition | number) {
  return (typeof editionOrCount === "number" ? editionOrCount : editionOrCount.spans.length) + 1;
}

export function normalizeEdition(source?: Partial<Edition>, dedication = "", pageCount?: number): Edition {
  const clean = (text: unknown, length: number) => typeof text === "string" ? text.trim().slice(0, length) : "";
  const { cover = 1, layouts = [], sizes = [] } = source ?? {};
  const inferredCount =
    typeof pageCount === "number" && Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= 20
      ? pageCount
      : Array.isArray(source?.spans) && source.spans.length >= 4 && source.spans.length <= 20
        ? source.spans.length
        : 8;
  const pageDefaults = Array.from({ length: inferredCount }, (_, i) => defaults[i % defaults.length]);
  return {
    byline: clean(source?.byline, 48),
    dedication: clean(source?.dedication ?? dedication, 180),
    cover: Number.isInteger(cover) && cover >= 1 && cover <= inferredCount ? cover : 1,
    coverLayout: source?.coverLayout && coverLayouts.includes(source.coverLayout) ? source.coverLayout : "arch",
    theme: source?.theme && Object.hasOwn(paperThemes, source.theme) ? source.theme : "pine",
    layouts: pageDefaults.map((layout, i) => pageLayouts.includes(layouts?.[i]) ? layouts[i] : layout),
    sizes: pageDefaults.map((_, i) => [0.86, 1, 1.15].includes(sizes?.[i]) ? sizes[i] : 1),
    fonts: Array.from({ length: inferredCount + 2 }, (_, i) => {
      const face = source?.fonts?.[i] ?? "serif";
      return typefaces.includes(face) ? face : "serif";
    }),
    positions: pageDefaults.map((_, i) => {
      const pos = source?.positions?.[i] ?? 7;
      return Number.isInteger(pos) && pos >= 0 && pos < positions.length ? pos : 7;
    }),
    // Existing editions were all spreads, including text over art.
    spans: pageDefaults.map((_, i) => source?.spans?.[i] === 1 ? 1 : 2),
    captions: pageDefaults.map((_, i) => {
      const pair = source?.captions?.[i];
      return cleanPair(pair);
    }),
    focusY: pageDefaults.map((_, i) => {
      const value = source?.focusY?.[i] ?? 50;
      return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 50;
    }),
  };
}

export function updateLayout(edition: Edition, page: number, layout: PageLayout, size: number, all = false) {
  const target = page - 1;
  return normalizeEdition({
    ...edition, layouts: edition.layouts.map((value, i) => all || target === i ? layout : value),
    sizes: edition.sizes.map((value, i) => all || target === i ? size : value),
  }, edition.dedication, edition.spans.length);
}

export function changeFont(edition: Edition, n: number, font: Typeface, all = false): Edition {
  return {
    ...edition, fonts: edition.fonts.map((old,i) => all || n === i ? font : old),
    captions: edition.captions.map((pair,i) => all || n === i+1
      ? {...pair,zh:cleanCaption({...pair.zh,font:undefined}),en:cleanCaption({...pair.en,font:undefined})} : pair),
  };
}

export function applyInteriorStyle(edition: Edition, page: number): Edition {
  const i = page-1;
  if (!edition.layouts[i]) return edition;
  const base = updateLayout(edition,page,edition.layouts[i],edition.sizes[i],true);
  const back = base.spans.length + 1;
  return {
    ...base,
    fonts: base.fonts.map((font, n) => n === 0 || n === back ? font : base.fonts[page]),
    positions: isOverprint(base.layouts[i]) ? base.positions.map(() => base.positions[i]) : base.positions,
    spans: base.spans.map(() => base.spans[i]),
    captions: base.captions.map(() => cleanPair(base.captions[i])),
    // Each scene retains its own crop.
  };
}

export function setCaption(
  edition: Edition, page: number, language: CopyLanguage, patch: CaptionStyle, all = false,
): Edition {
  return { ...edition, captions: edition.captions.map((pair,i) => all || page === i+1
    ? { ...pair, [language]: cleanCaption({...pair[language], ...patch}) } : pair) };
}

export function arrangeCaptions(edition: Edition, page: number, patch: Partial<Captions>) {
  return { ...edition, captions: edition.captions.map((pair,i) => i === page-1
    ? cleanPair({...pair,...patch}) : pair) };
}

export function moveCaption(edition: Edition, page: number, lang: CopyLanguage | "pair", point: CaptionPoint) {
  return lang === "pair" ? arrangeCaptions(edition,page,{pairedPoint:point})
    : setCaption(edition,page,lang,{point});
}

export function setPageSpan(edition: Edition, page: number, span: PageSpan, all = false): Edition {
  return { ...edition, spans: edition.spans.map((value,i) => all || page === i+1 ? span : value) };
}

export function captionStyle(edition: Edition, n: number, language: CopyLanguage, hasChinese = true) {
  const i = n-1;
  const style = edition.captions[i][language];
  const layout = edition.layouts[i];
  const zh = language === "zh";
  const single = edition.spans[i] === 1;
  const px = zh || !hasChinese ? (single ? 43 : 52) : (single ? 33 : 39);
  const direct = layout === "overlay";
  const dark = layout === "night";
  const autoColor = direct ? (zh ? "#fffdf5" : "#fff6e1")
    : dark ? (zh ? "#fff7e6" : "#d3dcee")
    : zh ? paperThemes[edition.theme].ink : "#50463f";
  return {
    font: style.font ?? edition.fonts[n],
    size: style.size ?? Math.round(edition.sizes[i]*px),
    color: style.color ?? autoColor,
    point: style.point,
    width: style.width ?? (single ? 84 : edition.positions[i]%3 === 1 ? 72 : 39),
  };
}

// Indexes always name the original story pages. Only printing and turning
// combine them. A lone leaf before a spread stays in sequence by itself.
export function albumOpenings(edition: Edition): number[][] {
  const groups: number[][] = [[0]];
  for (let i = 0; i < edition.spans.length; i++) {
    if (edition.spans[i] === 1 && edition.spans[i+1] === 1) {
      groups.push([i+1,i+2]);
      i++;
    } else groups.push([i+1]);
  }
  groups.push([edition.spans.length+1]);
  return groups;
}

export function openingFor(edition: Edition, page: number): number[] {
  return albumOpenings(edition).find(group => group.includes(page)) ?? [page];
}
export function loneSinglePartner(edition: Edition, page: number): number | null {
  if (page < 1 || page > edition.spans.length || edition.spans[page - 1] !== 1) return null;
  if (openingFor(edition, page).length !== 1) return null;
  if (page < edition.spans.length && edition.spans[page] === 2) return page + 1;
  if (page > 1 && edition.spans[page - 2] === 2) return page - 1;
  return null;
}
export function turnTo(edition: Edition, page: number, delta: -1 | 1) {
  const groups = albumOpenings(edition);
  const index = groups.findIndex(group => group.includes(page));
  return groups[index+delta]?.[0] ?? page;
}
export function pageRange(group: number[], en: boolean, totalPages = 8) {
  if (group[0] === 0) return en ? "Cover" : "封面";
  if (group[0] > totalPages) return en ? "Back cover" : "封底";
  return en ? (group.length === 1 ? "Page " : "Pages ") + group.join("–")
    : "第 " + group.join("–") + " 页";
}

export type Album = Pick<GenerateResponse, "coverTitle" | "pages"> & { edition: Edition; coverImageUrl?: string };
export function getAlbumImage(book: Album, n: number) {
  if (n === 0 && book.coverImageUrl) return book.coverImageUrl;
  if (n > book.pages.length) return undefined;
  const page = book.pages[(n || book.edition.cover) - 1];
  return page?.imageStatus === "complete" ? page.imageUrl : undefined;
}

const zhWeight = (s: string) => Math.max(1, (s.match(/[\p{Script=Han}\p{L}\p{N}]/gu) || []).length);
const enWeight = (s: string) => Math.max(1, (s.match(/[\p{L}\p{N}’']+/gu) || []).length);
const splitZhSentences = (s: string) =>
  s.split(/(?<=[。！？!?；][”’」』]?)\s*(?=[^”’」』。！？!?；\s])/u).map(v => v.trim()).filter(Boolean);
const splitEnSentences = (s: string) =>
  s.split(/(?<=[.!?;][”’"']?)\s+(?=[A-Z“"‘0-9])/u).map(v => v.trim()).filter(Boolean);
const splitZhClauses = (s: string) =>
  s.split(/(?<=[。！？!?；，,、][”’」』]?)\s*(?=[^”’」』。！？!?；，,、\s])/u).map(v => v.trim()).filter(Boolean);
const splitEnClauses = (s: string) =>
  s.split(/(?<=[.!?;,:][”’"']?)\s+(?=[\p{L}“"‘0-9])/u).map(v => v.trim()).filter(Boolean);

function cumulativeShares(items: string[], weight: (s: string) => number) {
  const weights = items.map(weight);
  const total = weights.reduce((a, b) => a + b, 0);
  let sum = 0;
  return weights.slice(0, -1).map(w => {
    sum += w;
    return sum / total;
  });
}

function alignClauses(
  clauses: string[],
  targets: string[],
  clauseWeight: (s: string) => number,
  targetWeight: (s: string) => number,
  joiner: string,
  sentenceEnd: RegExp,
): { groups: string[]; maxErr: number; score: number } | null {
  const k = targets.length;
  const m = clauses.length;
  if (k < 2 || m < k || k > 6) return null;
  const targetCum = cumulativeShares(targets, targetWeight);
  const clauseCum = cumulativeShares(clauses, clauseWeight);
  // The next cut's cost depends only on its target and position. Keep the
  // cheapest prefix for each cut count, descending so no cut is reused.
  type Prefix = { cuts: number[]; maxErr: number; score: number };
  const prefixes: (Prefix | undefined)[] = [{ cuts: [], maxErr: 0, score: 0 }];
  for (let j = 0; j < clauseCum.length; j++) {
    const bonus = sentenceEnd.test(clauses[j]) ? 0.035 : 0;
    for (let i = Math.min(j, k - 2); i >= 0; i--) {
      const prior = prefixes[i];
      if (!prior) continue;
      const err = Math.abs(clauseCum[j] - targetCum[i]);
      if (err > 0.16) continue;
      const score = prior.score + err - bonus;
      if (score >= (prefixes[i + 1]?.score ?? Infinity)) continue;
      prefixes[i + 1] = {
        cuts: [...prior.cuts, j], maxErr: Math.max(prior.maxErr, err), score,
      };
    }
  }
  const best = prefixes[k - 1];
  if (!best) return null;
  const { cuts, maxErr, score } = best;
  const groups: string[] = [];
  let start = 0;
  for (const cut of cuts) {
    groups.push(clauses.slice(start, cut + 1).join(joiner));
    start = cut + 1;
  }
  groups.push(clauses.slice(start).join(joiner));
  return { groups, maxErr, score };
}

function alignBilingualParagraph(zh: string, en: string) {
  const pair = (a: string[], b: string[]) => a.map((item, i) => ({ zh: item, en: b[i] ?? "" }));
  const zhSents = splitZhSentences(zh);
  const enSents = splitEnSentences(en);
  if (zhSents.length === 1 && enSents.length === 1) return [{ zh, en }];
  const sameCount = zhSents.length === enSents.length;
  if (sameCount) {
    const zhCum = cumulativeShares(zhSents, zhWeight);
    const enCum = cumulativeShares(enSents, enWeight);
    const maxErr = Math.max(...zhCum.map((v, i) => Math.abs(v - enCum[i])));
    if (maxErr <= 0.16) return pair(zhSents, enSents);
  }
  const byEnSents = alignClauses(splitZhClauses(zh), enSents, zhWeight, enWeight, "", /[。！？!?；][”’」』]?$/u);
  const byZhSents = alignClauses(splitEnClauses(en), zhSents, enWeight, zhWeight, " ", /[.!?;][”’"']?$/u);
  // Equal sentence counts are the stronger signal. Only repair a shifted
  // boundary in legacy text when both languages have a close alternative.
  // A comma in just one translation (e.g. "really, really") is not a split.
  if (sameCount && (!byEnSents || !byZhSents ||
      Math.max(byEnSents.maxErr, byZhSents.maxErr) > 0.08)) {
    return pair(zhSents, enSents);
  }
  if (byEnSents && (!byZhSents || byEnSents.score <= byZhSents.score)) {
    return pair(byEnSents.groups, enSents);
  }
  if (byZhSents) {
    return pair(zhSents, byZhSents.groups);
  }
  return [{ zh, en }];
}

// Preserve explicit line-by-line alignment first. For single-paragraph legacy
// pages, pair sentences only when their boundaries align (re-aligning along
// clause boundaries if one language merged or split sentences).
export function bilingualPairs(zhText: string, enText: string) {
  const lines = (s: string) => s.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
  const zh = lines(zhText);
  const en = lines(enText);
  const pair = (a: string[], b: string[]) => Array.from({length:Math.max(a.length,b.length)}, (_,i) =>
    ({zh:a[i] ?? "", en:b[i] ?? ""}));
  if (!zh.length || !en.length) return pair(zh,en);
  if (zh.length > 1 && zh.length === en.length) return pair(zh, en);
  return alignBilingualParagraph(zh.join(""), en.join(" "));
}

export function narrationForPage(page: Pick<StoryPage, "zhText" | "enText">, mode: "zh" | "en" | "zh-en") {
  if (mode === "zh-en") return bilingualPairs(page.zhText,page.enText).flatMap(row => [row.zh,row.en]).filter(Boolean).join("\n");
  return mode === "zh" ? page.zhText || page.enText : page.enText || page.zhText;
}
