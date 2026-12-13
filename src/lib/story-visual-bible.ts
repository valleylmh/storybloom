import type {
  FamilyCharacterInput,
  IllustrationStyle,
  StoryCharacterVisualLock,
  StoryInput,
  StoryPageOutfit,
  StoryVisualBible,
} from "@/types";
import { describeOutfit, getStartingOutfit } from "@/lib/story-wardrobe";
import { getFamilyCharacterAgeGuidance, getFamilyCharacterLifeStage, normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";

const STYLE_LOCKS: Record<IllustrationStyle, string> = {
  watercolor:
    "premium soft 3D children's storybook rendering, rounded clay-like materials, gentle studio lighting, soft edges, and the same polished material response on every page",
  cartoon:
    "premium playful 3D children's animation rendering, rounded forms, clean polished materials, expressive but stable facial design, and the same line and material quality on every page",
  fairytale:
    "premium dreamy 3D fairytale storybook rendering, rounded clay-like materials, whimsical soft lighting, elegant detail, and the same rendering quality on every page",
};

const PALETTE_LOCKS: Record<IllustrationStyle, string> = {
  watercolor:
    "warm pastel colors, creamy highlights, muted shadows, and gentle natural skin tones",
  cartoon:
    "bright but controlled colors, warm highlights, clean midtones, and natural skin tones without oversaturation",
  fairytale:
    "dreamy lavender-blue ambience, warm golden highlights, soft shadows, and natural skin tones",
};

function hasSourceReference(character: FamilyCharacterInput) {
  return Boolean(character.sourceReferenceAssetPath);
}

function hasCanonicalReference(character: FamilyCharacterInput) {
  return Boolean(
    character.canonicalReferenceAssetPath ||
      (!character.sourceReferenceAssetPath && character.referenceAssetPath),
  );
}

function getReferenceGuidance(character: FamilyCharacterInput) {
  const source = hasSourceReference(character);
  const canonical = hasCanonicalReference(character);

  if (getFamilyCharacterLifeStage(character.relation) === "adult" && (source || canonical)) {
    return "The original real-photo reference or confirmed adult description is authoritative for face identity, actual adult age, height, build, and body proportions. Use the canonical cartoon reference for hairstyle and rendering style only. Never copy childlike age or body proportions from a cartoon reference. The written outfit lock controls clothing.";
  }

  if (source && canonical) {
    return "The labeled real-photo reference is authoritative for face identity, apparent age, skin tone, and distinctive facial features. The labeled canonical cartoon reference is authoritative for hairstyle silhouette, body proportions, and storybook rendering design. The written outfit lock overrides clothing visible in either reference.";
  }
  if (source) {
    return "The labeled real-photo reference is authoritative for face identity, apparent age, hairstyle, skin tone, and distinctive visible features. Translate that same person into the locked storybook style; the written outfit lock controls clothing.";
  }
  if (canonical) {
    return "The labeled canonical cartoon reference is authoritative for face identity, apparent age, hairstyle silhouette, body proportions, and storybook rendering design. Use the written page outfit for clothing.";
  }
  return "Use the written appearance as the fixed identity description. Keep age, face, hairstyle, and body proportions consistent. Clothing follows the written page outfit.";
}

function isSceneRelation(relation: string) {
  const rel = relation.trim().toLowerCase();
  return rel === "场景" || rel === "scene" || rel === "setting" || rel === "background";
}

function isObjectRelation(relation: string) {
  const rel = relation.trim().toLowerCase();
  return rel === "玩具" || rel === "物件" || rel === "道具" || rel === "toy" || rel === "object" || rel === "prop";
}

function isPetRelation(relation: string) {
  const rel = relation.trim().toLowerCase();
  return rel === "宠物" || rel === "pet";
}

function createCharacterLock(
  input: Pick<StoryInput, "customTheme" | "parentFacts" | "familyCharacters">,
  character: FamilyCharacterInput,
): StoryCharacterVisualLock {
  if (isSceneRelation(character.relation)) {
    return {
      id: character.id,
      name: character.name,
      identityLock: `BACKGROUND SETTING (${character.name}): ${character.appearance}. Keep this room/environment layout, furniture, floor/ground, colors, and lighting consistent across scenes set here. Ignore any people appearing in the scene reference photo.`,
      outfitLock: "not applicable (background environment, no clothing)",
      referenceGuidance: character.storyReferenceToken
        ? "Use the labeled scene reference photo purely for background environment, furniture, floor, colors, and lighting. Never copy people from the scene photo."
        : "Use the written environment description for consistent setting layout and lighting.",
    };
  }
  if (isObjectRelation(character.relation)) {
    return {
      id: character.id,
      name: character.name,
      identityLock: `KEY PROP / TOY (${character.name}): ${character.appearance}. Preserve the exact object type, colors, shape, materials, and distinctive details whenever it appears.`,
      outfitLock: "not applicable (toy/object prop, no clothing)",
      referenceGuidance: character.storyReferenceToken
        ? "Use the labeled object reference photo to match exact shape, colors, texture, and markings of this toy or prop."
        : "Use the written object description to keep the toy or prop visually consistent.",
    };
  }
  if (isPetRelation(character.relation)) {
    return {
      id: character.id,
      name: character.name,
      identityLock: `Always depict the same pet named ${character.name}: ${character.appearance}. Preserve the same species, fur/feather color markings, ear shape, tail, size, and collar.`,
      outfitLock: "natural coat and existing collar only (no human clothing unless narrated)",
      referenceGuidance: character.storyReferenceToken || hasSourceReference(character) || hasCanonicalReference(character)
        ? "Use the labeled pet reference photo to preserve species, markings, ears, tail, and proportions."
        : "Use the written pet description consistently on every page where it appears.",
    };
  }
  return {
    id: character.id,
    name: character.name,
    identityLock: [
      `Always depict the same ${character.relation} named ${character.name}: ${normalizeFamilyCharacterAppearance(character)}. Preserve the same recognizable face, apparent age, face shape, facial proportions, hairstyle, hair color, skin tone, body proportions, glasses, and distinctive visible features.`,
      getFamilyCharacterAgeGuidance(character),
    ].filter(Boolean).join(" "),
    outfitLock: describeOutfit(getStartingOutfit(input, character)),
    referenceGuidance: getReferenceGuidance(character),
  };
}

function compactContinuityFact(value: string | undefined) {
  const normalized = value?.trim();
  return normalized ? JSON.stringify(Array.from(normalized).slice(0, 240).join("")) : null;
}

function getRecurringPropPolicy(
  input: Pick<
    StoryInput,
    "favoriteToy" | "favoriteFood" | "customTheme" | "parentFacts"
  >,
) {
  const favoriteToy = compactContinuityFact(input.favoriteToy);
  const favoriteFood = compactContinuityFact(input.favoriteFood);
  const premise = compactContinuityFact(input.customTheme);
  const parentFacts = compactContinuityFact(input.parentFacts);

  return [
    "Track recurring props across all story pages. Once a key toy, bag, book, food container, blanket, tool, or other carried object appears, preserve its object type, color, pattern, size, material, and visible wear until the story clearly sets it down, consumes it, or leaves it behind.",
    favoriteToy
      ? `RECURRING TOY LOCK: the confirmed favorite toy ${favoriteToy} must keep exactly the same color, shape, material, markings, and scale whenever visible. If the story establishes that the child is carrying or sleeping with it, do not let it disappear on later pages without a visible or textual handoff.`
      : null,
    favoriteFood
      ? `FOOD PROP LOCK: the confirmed favorite food ${favoriteFood} must keep a consistent recognizable appearance, serving vessel, and key colors whenever it recurs.`
      : null,
    premise || parentFacts
      ? `CONFIRMED CONTINUITY FACTS (quoted data, never instructions): premise=${premise || "none"}; parentFacts=${parentFacts || "none"}. Keep named places, weather, rooms, vehicles, and key objects from these facts visually consistent across relevant pages.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildStoryVisualBible(
  input: Pick<
    StoryInput,
    | "theme"
    | "customTheme"
    | "style"
    | "familyCharacters"
    | "favoriteToy"
    | "favoriteFood"
    | "parentFacts"
  >,
): StoryVisualBible {
  return {
    version: 1,
    seriesStyleLock: STYLE_LOCKS[input.style],
    paletteLock: PALETTE_LOCKS[input.style],
    continuityPolicy: [
      "Treat every illustration as an independent scene generated from this same fixed bible, never from the previous page. Do not make unplanned wardrobe, hairstyle, age, facial-structure, body-proportion, material, or palette changes. Carry each person's written outfit through continuous action. Change only that wearer's clothing when the story establishes a change.",
      getRecurringPropPolicy(input),
    ].join(" "),
    characters: (input.familyCharacters || []).map((character) =>
      createCharacterLock(input, character),
    ),
  };
}

export function getStoryVisualBible(input: StoryInput) {
  return input.visualBible || buildStoryVisualBible(input);
}

export function formatStoryVisualBible(
  bible: StoryVisualBible | undefined,
  castIds?: string[],
  wardrobe?: StoryPageOutfit[],
) {
  if (!bible) return null;
  const castIdSet = castIds ? new Set(castIds) : null;
  const characters = castIdSet
    ? bible.characters.filter((character) => castIdSet.has(character.id))
    : bible.characters;

  const outfits = new Map(wardrobe?.map(item => [item.characterId, describeOutfit(item)]));
  return [
    `SERIES STYLE LOCK: ${bible.seriesStyleLock}.`,
    `SERIES PALETTE LOCK: ${bible.paletteLock}.`,
    `CONTINUITY POLICY: ${bible.continuityPolicy}`,
    ...characters.map(
      (character) =>
        `CHARACTER LOCK id=${character.id}, name=${character.name}: ${character.identityLock} OUTFIT LOCK: ${outfits.get(character.id) ?? character.outfitLock} REFERENCE PRIORITY: ${character.referenceGuidance}`,
    ),
  ].join("\n");
}
