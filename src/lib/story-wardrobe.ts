import {
  getFamilyCharacterLifeStage,
  getStoryProtagonist,
} from "@/lib/family-character-identity";
import { getRelationshipAliases, hasVisibleMention, resolveStoryFamilyCast } from "@/lib/story-family-cast";
import type { FamilyCharacterInput, StoryInput, StoryPage, StoryPageOutfit } from "@/types";

type Wearer = Pick<
  FamilyCharacterInput,
  "id" | "name" | "relation" | "appearance" | "isProtagonist"
>;
type Clothes = Pick<StoryPageOutfit, "outfit" | "outerLayer" | "footwear">;
type WardrobeInput = Pick<StoryInput,
  | "childName" | "theme" | "customTheme" | "parentFacts" | "familyCharacters"
  | "protagonistFamilyCharacterId" | "characterDescription" | "narrativePerspective" | "personalizationAnchor"
>;

const SLEEP = /独睡|入睡|睡觉|睡前|晚安|\b(?:bedtime|going to bed|fall(?:s|ing)? asleep|goodnight)\b/i;
const SWIM = /游泳|下水|\b(?:swim(?:s|ming)?|dives? into the pool)\b/i;
const YOGA = /(?:练|做)瑜伽|瑜伽体式|\b(?:yoga (?:class|practice|pose)|practi[cs](?:es?|ing) yoga|doing yoga)\b/i;
const SWIM_BASE = "teal rash guard and plain navy swim shorts";
const YOGA_BASE = "lavender athletic tee and charcoal stretch leggings";
const DRESS_ACTION = /穿上|穿好|穿着|换上|换成|换穿|脱下|脱掉|披上|戴上|围上|套上|系上|系好|系紧|光脚|赤脚|\b(?:puts? on|putting on|pulls? on|changes? (?:into|out of)|gets? dressed|takes? off|(?:ties?|tied|tying) (?:on\b|.{0,20}(?:shoes?|apron))|barefoot)\b/i;
const ACTIVITY = /练瑜伽|做瑜伽|舒展.{0,10}瑜伽|游泳|下水|上场|上冰|滑冰|滑雪|跳舞|登台|上台|睡觉|入睡|睡前|\b(?:practi[cs](?:es?|ing) yoga|doing yoga|yoga pose|swim(?:s|ming)?|skating|skiing|dancing|takes? the stage|goes to bed|bedtime)\b/i;
const NEXT_DAY = /第二天|次日|隔天|另一天|\b(?:the next (?:day|morning)|the following (?:day|morning))\b/i;
const SHOES = /鞋|靴|袜|赤脚|光脚|\b(?:shoes?|sneakers?|boots?|sandals?|slippers?|socks?|barefoot)\b/i;
const LAYER = /外套|外衣|夹克|棉袄|围裙|雨衣|披风|\b(?:jackets?|coats?|aprons?|parkas?|raincoats?|capes?)\b/i;
const BASE_GARMENT = /恤|衫|上衣|卫衣|毛衣|校服|睡衣|运动服|泳衣|球衣|裤|裙子|连衣裙|\b(?:tees?|shirts?|tops?|hoodies?|sweaters?|dresses?|jeans|leggings|pants|shorts|trousers|pajamas|pyjamas|swimsuits?|uniforms?)\b/i;
const CLAUSE_END = /[，,。.!！？?；;\n]/;
const NON_ACTION = /加油|打算|想去|准备去|期待|(?:没(?:有)?|不(?:会|必)?|别|不用|无需)(?:再)?(?:换|穿|脱|练|游|戴|系)|\b(?:will|tomorrow|hopes? to|going to class|does not|doesn't|did not|didn't|never)\b/i;

function namesWearer(text: string, wearer: Wearer, others: Wearer[]) {
  // 童童 is not the wearer just because 童童妈 is mentioned.
  for (const other of others) {
    if (other.id !== wearer.id && other.name.length > wearer.name.length && other.name.includes(wearer.name)) {
      text = text.split(other.name).join("");
    }
  }
  const aliases = [wearer.name, ...getRelationshipAliases(wearer.relation)];
  if (getFamilyCharacterLifeStage(wearer.relation) === "child") aliases.push("child", "孩子");
  return aliases.some(name => hasVisibleMention(text, name));
}

function wearerAction(clause: string) {
  // "Mom helps the child put on shoes" and "the child sees Mom doing yoga"
  // establish clothing for the second person.
  const parts = clause.split(/帮(?:助)?|替|看见|看到|看着|望着|\b(?:helps?|helping|sees?|watches|watching|saw)\s+/i);
  return parts.at(-1) || clause;
}

function defaultClothes(
  input: Pick<StoryInput, "customTheme" | "parentFacts" | "familyCharacters">,
  wearer: Wearer,
): Clothes {
  const stage = getFamilyCharacterLifeStage(wearer.relation);
  if (stage === "pet") return { outfit: "natural coat and markings, with the pet's confirmed accessories" };
  const cast = input.familyCharacters ?? [];
  const premise = [input.customTheme, input.parentFacts].filter(Boolean).join("。");
  const actions = premise.split(CLAUSE_END).map(wearerAction).filter(action => {
    if (cast.some(other => other.id !== wearer.id && namesWearer(action, other, cast))) return false;
    return namesWearer(action, wearer, cast) || (cast.length <= 1 && wearer.isProtagonist);
  });
  if (actions.some(action => SLEEP.test(action))) {
    return { outfit: "powder-blue long-sleeve pajama top and matching pants, cream piping, no print and no stripes", footwear: "bare feet" };
  }
  if (actions.some(action => SWIM.test(action))) {
    return { outfit: SWIM_BASE, footwear: "bare feet" };
  }
  if (actions.some(action => YOGA.test(action))) {
    return {
      outfit: YOGA_BASE,
      outerLayer: "lavender zip-up warm-up jacket",
      footwear: "cream sneakers",
    };
  }
  if (stage === "unspecified") {
    return { outfit: "teal crewneck top and sand trousers, fitted to the wearer's own proportions", footwear: "gray slip-ons" };
  }

  const colors = stage === "adult" ? ["sage", "lavender", "ochre"] : ["blue", "green", "coral"];
  const colorIndex = Array.from(wearer.id).reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const color = colors[colorIndex % colors.length];
  return stage === "adult"
    ? { outfit: color + " button-front shirt, charcoal straight-leg trousers", footwear: "cream sneakers" }
    : { outfit: color + " and cream striped cotton tee, tan trousers", footwear: "red sneakers" };
}

export function getStartingOutfit(
  input: Pick<StoryInput, "customTheme" | "parentFacts" | "familyCharacters">,
  wearer: Wearer,
): Clothes {
  const clothes = defaultClothes(input, wearer);
  const base: string[] = [];
  for (const part of wearer.appearance.split(/[，,。；;]/).map(text => text.trim())) {
    if (LAYER.test(part)) clothes.outerLayer = part;
    else if (SHOES.test(part)) clothes.footwear = part;
    else if (BASE_GARMENT.test(part)) base.push(part);
  }
  if (base.length) clothes.outfit = base.join(", ");
  return clothes;
}

// Pre-wardrobe storyboards described clothing in the visible action, followed
// by a long cast/bible section that could contradict it. Use only the scene.
function legacyOpeningLooks(page: StoryPage, cast: Wearer[]) {
  const looks = new Map<string, Partial<Clothes>>();
  if (page.wardrobe || !cast.length) return looks;
  const scene = page.illustrationPrompt.split(/Story-first composition:|Characters visible on this page only:|SERIES STYLE LOCK:/i)[0];
  const action = scene.split(/Visible action:/i).at(-1) || scene;
  const aliases = cast.flatMap(wearer => {
    const names = new Set([wearer.name, ...getRelationshipAliases(wearer.relation)]);
    if (getFamilyCharacterLifeStage(wearer.relation) === "child") {
      for (const alias of ["child", "boy", "girl", "孩子"]) names.add(alias);
    }
    return [...names].filter(Boolean).map(name => ({ wearer, name: name.toLowerCase() }));
  });
  const wearing = /\bwear(?:s|ing)\s+([^,.;!?\n]{1,180})|(?:身穿|穿着)([^，。；！？\n]{1,65})/gi;
  let start = 0;
  for (const match of action.matchAll(wearing)) {
    const index = match.index!;
    const context = action.slice(start, index).split(/[.!?。！？；;]/).at(-1)?.toLowerCase() || "";
    start = index + match[0].length;
    const mentions = aliases
      .filter(({ name }) => hasVisibleMention(context, name))
      .map(({ wearer, name }) => ({ wearer, end: context.lastIndexOf(name) + name.length, length: name.length }))
      .sort((a, b) => b.end - a.end || b.length - a.length);
    const closest = mentions[0];
    const ambiguous = closest && mentions.some(other => other.end === closest.end &&
      other.length === closest.length && other.wearer.id !== closest.wearer.id);
    const wearer = ambiguous ? undefined : closest?.wearer ?? (cast.length === 1 ? cast[0] : undefined);
    if (!wearer) continue;

    const garments = (match[1] || match[2]).split(/\s+and\s+|和|、/).map(part => part.trim());
    const base = garments.filter(part => BASE_GARMENT.test(part));
    const layer = garments.find(part => LAYER.test(part));
    const shoes = garments.find(part => SHOES.test(part));
    if (layer && /activewear|athletic|warm-up|运动/i.test(layer) && !base.some(part => /tee|top|shirt|衫|上衣/i.test(part))) {
      const color = layer.match(/\b(lavender|purple|blue|green|pink|black|white|navy|gray|red)\b/i)?.[1] || "neutral";
      base.unshift(color + " athletic tee");
    }
    if (base.length || layer || shoes) {
      looks.set(wearer.id, {
        ...looks.get(wearer.id),
        ...(base.length ? { outfit: compactText(base.join(", "), 160) } : {}),
        ...(layer ? { outerLayer: compactText(layer, 70) } : {}),
        ...(shoes ? { footwear: compactText(shoes, 70) } : {}),
      });
    }
  }
  return looks;
}

function compactText(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  return Array.from(value.trim().replace(/\s+/g, " ")).slice(0, limit).join("");
}

function garmentDetail(value: unknown, limit: number) {
  const text = compactText(value, limit);
  if (/^(?:unchanged\b|same as\b|as (?:before|above|pictured|in the ref)|(?:copy|match) (?:the )?(?:reference|photo)|同上|照旧|与?上一页相同|沿用上一页|参考图同款)/i.test(text)) {
    return "";
  }
  return text;
}

function groundedChangeAction(cue: string, page: StoryPage, wearer: Wearer, cast: Wearer[], input: WardrobeInput) {
  if (!cue || ![page.zhText, page.enText].some(text => text?.replace(/\s+/g, " ").includes(cue))) {
    return null;
  }
  if (NEXT_DAY.test(cue)) return cue;
  let attributedToWearer = cast.length === 1;
  for (const clause of cue.split(CLAUSE_END)) {
    const action = wearerAction(clause);
    const firstPerson = input.narrativePerspective === "first-person" && wearer.isProtagonist && /我|\b(?:I|me|my)\b/i.test(action);
    const named = cast.filter(person => namesWearer(action, person, cast));
    if (named.length || firstPerson) {
      attributedToWearer = named.length ? named.length === 1 && named[0].id === wearer.id : Boolean(firstPerson);
    }
    if (!attributedToWearer) continue;
    if (NON_ACTION.test(clause)) continue;
    if (DRESS_ACTION.test(action) || ACTIVITY.test(action)) return action;
  }
  return null;
}

export function describeOutfit(clothes: Clothes) {
  return [clothes.outfit, clothes.outerLayer, clothes.footwear].filter(Boolean).join(", ");
}

function applyCostumeChange(previous: Clothes, proposed: Partial<Clothes>, cue: string): Clothes {
  const shoes = SHOES.test(cue);
  const layer = LAYER.test(cue);
  // Tying shoes or removing a jacket is not a reason to replace a shirt,
  // trousers or another layer, even if the model supplied a whole new look.
  if ((shoes || layer) && !BASE_GARMENT.test(cue) && !NEXT_DAY.test(cue)) {
    return {
      ...previous,
      ...(layer && proposed.outerLayer ? { outerLayer: proposed.outerLayer } : {}),
      ...(shoes && proposed.footwear ? { footwear: proposed.footwear } : {}),
    };
  }
  return { ...previous, ...proposed };
}

// Older stories and parent-edited outlines may have no model costume proposal.
// An explicit garment in the narration still takes effect for its own wearer.
function narratedChange(page: StoryPage, wearer: Wearer, cast: Wearer[], input: WardrobeInput, clothes: Clothes) {
  for (const sentence of [page.zhText, page.enText].join("\n").split(/[。.!！？?\n]/)) {
    const cue = compactText(sentence, 180);
    const action = groundedChangeAction(cue, page, wearer, cast, input);
    if (!action) continue;
    if (!DRESS_ACTION.test(action)) {
      if (Array.isArray(page.wardrobe)) continue;
      if (YOGA.test(action)) {
        const activewear = /athletic|activewear|leggings|yoga|运动|瑜伽/i.test(clothes.outfit);
        return {
          cue,
          clothes: {
            outfit: activewear ? clothes.outfit : YOGA_BASE,
            outerLayer: "no outer layer",
            footwear: /grip socks|yoga socks|防滑袜|瑜伽袜/i.test(clothes.footwear ?? "") ? clothes.footwear : "bare feet",
          },
        };
      }
      if (SWIM.test(action)) {
        const swimwear = /swim|rash guard|泳衣|泳裤/i.test(clothes.outfit);
        return {
          cue,
          clothes: { outfit: swimwear ? clothes.outfit : SWIM_BASE, outerLayer: "no outer layer", footwear: "bare feet" },
        };
      }
      continue;
    }
    const removes = /脱下|脱掉|\btakes? off\b/i.test(action);
    const item = action.match(/(?:穿上|换上|披上|戴上|系上|系好|围上|套上|脱下|脱掉)了?(?:一[件条双只])?([^，,。！？]{0,20}?(?:外套|夹克|雨衣|围裙|拖鞋|运动鞋|球鞋|雨靴|鞋子|长靴|短靴))/)?.[1]
      ?? action.match(/\b(?:puts? on|pulls? on|ties? on|changes? into|takes? off)\s+(?:a |an |the |her |his |their )?([^,.!?]{0,35}?\b(?:jacket|raincoat|coat|apron|boots|slippers|shoes|sneakers|sandals))\b/i)?.[1];
    if (!item) {
      if (/系.{0,6}鞋带|\bti(?:es?|ed) .{0,15}(?:shoes|shoelaces)\b/i.test(action) && /socks|bare feet|袜|赤脚|光脚/i.test(clothes.footwear ?? "")) {
        return { cue, clothes: { footwear: getStartingOutfit(input, wearer).footwear || "sneakers" } };
      }
      continue;
    }
    // A terse action such as “叔叔系上围裙” can inherit the color already
    // established for that exact garment in the narration or confirmed facts.
    const context = [page.zhText, input.parentFacts, input.customTheme]
      .filter(Boolean).join("。").split(CLAUSE_END)
      .filter(clause => namesWearer(clause, wearer, cast)).join("。");
    const namedItem = /^[\u4e00-\u9fff]{1,3}$/.test(item)
      ? context.match(new RegExp("([红橙黄绿青蓝紫粉黑白灰棕米]色的?" + item + ")"))?.[1] ?? item
      : item;
    if (LAYER.test(item)) return { cue, clothes: { outerLayer: removes ? "no outer layer" : namedItem } };
    if (SHOES.test(item)) {
      return { cue, clothes: { footwear: removes ? "shoes off" : namedItem } };
    }
  }
  return null;
}

function storyOnlyWearer(name: string, relation = name, appearance = ""): Wearer {
  return { id: "story:" + name, name, relation, appearance };
}

/** Resolve the whole storyboard before any page is rendered or retried out of order. */
export function resolveStoryWardrobe(input: WardrobeInput, pages: StoryPage[]): StoryPageOutfit[][] {
  const family = input.familyCharacters ?? [];
  const protagonist = getStoryProtagonist(input);
  const mainRole = input.personalizationAnchor?.relationship ||
    (getFamilyCharacterLifeStage(input.childName) === "adult" ? input.childName : "孩子");
  const main = protagonist ?? {
    ...storyOnlyWearer(input.childName, mainRole, input.characterDescription),
    isProtagonist: true,
  };
  const current = new Map<string, Clothes>();
  const storyCast: Wearer[] = [];

  return pages.map(page => {
    const ids = page.castIds ?? resolveStoryFamilyCast(input, page, { fromNarration: true });
    const cast: Wearer[] = family.filter(person => ids.includes(person.id));
    const entries = Array.isArray(page.wardrobe) ? page.wardrobe.slice(0, 16) : [];
    if (!protagonist && (!Array.isArray(page.wardrobe) || entries.some(entry => entry?.characterId === main.id))) {
      cast.unshift(main);
    }
    const proposals = new Map<string, StoryPageOutfit>();
    const sceneText = [page.zhText, page.enText, page.illustrationPrompt].join("\n");
    for (const entry of entries) {
      if (typeof entry?.characterId !== "string" || proposals.has(entry.characterId)) continue;
      let id = entry.characterId;
      if (id.startsWith("story:") && id !== main.id) {
        const name = id.slice(6).trim();
        if (!name || name !== id.slice(6) || name.length > 64 || /[\r\n:]/.test(name)) continue;
        if (family.some(person => [person.name, ...getRelationshipAliases(person.relation)]
          .some(alias => alias.toLowerCase() === name.toLowerCase()))) continue;
        const aliases = getRelationshipAliases(name);
        if (!aliases.some(alias => hasVisibleMention(sceneText, alias))) continue;
        const existing = storyCast.find(person => person.id === id);
        const matches = storyCast.filter(person => aliases.includes(person.name.toLowerCase()));
        const wearer = existing ?? (matches.length === 1 ? matches[0] : storyOnlyWearer(name));
        if (!storyCast.includes(wearer)) storyCast.push(wearer);
        id = wearer.id;
      }
      proposals.set(id, entry);
    }
    for (const wearer of storyCast) {
      if (getRelationshipAliases(wearer.name).some(alias => hasVisibleMention(sceneText, alias))) {
        cast.push(wearer);
      }
    }

    const openingLooks = legacyOpeningLooks(page, cast);
    return cast.map(wearer => {
      const proposal = proposals.get(wearer.id);
      const previous = current.get(wearer.id);
      const base = garmentDetail(proposal?.outfit, 160);
      const layer = garmentDetail(proposal?.outerLayer, 70);
      const shoes = garmentDetail(proposal?.footwear, 70);
      const proposed = {
        ...(base ? { outfit: base } : {}),
        ...(layer ? { outerLayer: layer } : {}),
        ...(shoes ? { footwear: shoes } : {}),
      };
      let cue = compactText(proposal?.changeCue, 180);
      let clothes = previous ?? {
        ...getStartingOutfit(input, wearer),
        ...openingLooks.get(wearer.id),
        ...proposed,
      };
      if (!previous && !page.wardrobe && !openingLooks.get(wearer.id)?.footwear &&
          getFamilyCharacterLifeStage(wearer.relation) === "child" && !SHOES.test(wearer.appearance)) {
        const waking = [page.zhText, page.enText].join("。").split(CLAUSE_END).some(clause =>
          namesWearer(clause, wearer, cast) && /揉.{0,4}眼睛|刚(?:刚)?起床|醒来|\b(?:wakes? up|rub(?:s|bing) .{0,16}eyes)\b/i.test(clause),
        );
        if (waking) clothes.footwear = "plain socks";
      }
      const action = groundedChangeAction(cue, page, wearer, cast, input);
      if (previous && action) {
        clothes = applyCostumeChange(previous, proposed, action);
      } else if (!action) {
        const explicit = narratedChange(page, wearer, cast, input, clothes);
        if (explicit) {
          clothes = { ...clothes, ...explicit.clothes };
          cue = explicit.cue;
        }
      }
      const changed = previous && describeOutfit(previous) !== describeOutfit(clothes);
      current.set(wearer.id, clothes);
      return { characterId: wearer.id, ...clothes, ...(changed ? { changeCue: cue } : {}) };
    });
  });
}

export function formatPageWardrobe(
  wardrobe: StoryPageOutfit[] | undefined,
  family: FamilyCharacterInput[] = [],
  budget = 1_800,
) {
  if (!wardrobe?.length) return "";
  const header = "PAGE WARDROBE. Use each wearer's listed garments, layers and footwear. Match the references for identity. ";
  // Divide the short providers' budget before truncating. Even the last
  // wearer gets a label and a share of the available garment details.
  const perWearer = Math.floor((budget - header.length - 1) / wardrobe.length) - 3;
  const lines = wardrobe.map(({ characterId, ...clothes }) => {
    const wearer = family.find(person => person.id === characterId);
    const name = wearer ? wearer.name + " (" + wearer.relation + ")" : characterId.replace(/^story:/, "");
    // Include ids for namesakes so both looks can be matched to the correct images.
    const namesake = wearer && family.some(other => other.id !== wearer.id && other.name === wearer.name);
    const label = compactText(namesake ? characterId.slice(-8) + " " + name : name, Math.floor(perWearer / 2));
    const share = perWearer - label.length - 2;
    const look = describeOutfit(clothes);
    if (look.length <= share) return label + ": " + look;
    const parts = [clothes.outfit, clothes.outerLayer, clothes.footwear].filter(Boolean);
    const partLimit = Math.max(1, Math.floor(share / parts.length) - 2);
    return label + ": " + parts.map(part => compactText(part, partLimit)).join(", ");
  });
  return header + lines.join(" | ") + ".";
}
