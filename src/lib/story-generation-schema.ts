import { z } from "zod";
import { MIN_STORY_PAGE_COUNT, MAX_STORY_PAGE_COUNT } from "./story-page-count";

export const storyReferenceId = z.string().regex(/^[a-z0-9_-]{3,40}$/i);

const personalizationAnchorSchema = z.object({
  version: z.literal(1),
  displayName: z.string().trim().min(1).max(80),
  relationship: z.string().trim().min(1).max(80),
  appearance: z.string().trim().min(1).max(1200),
  referenceType: z.enum(["canonical", "source", "text"]),
  characterId: z.string().uuid().optional(),
  storyReferenceToken: z
    .string()
    .regex(/^[A-Za-z0-9_-]{32,96}$/)
    .optional(),
  confirmedAt: z.string().datetime({ offset: true }),
});

export const generateSchema = z.object({
  generationRequestMode: z.enum(["async"]).optional(),
  generationTaskId: z.string().regex(/^[A-Za-z0-9_-]{12,80}$/).optional(),
  reviewBeforeIllustrations: z.boolean().optional(),
  childName: z.string().min(1).max(20),
  narrativePerspective: z.enum(["third-person", "first-person"]).optional(),
  protagonistFamilyCharacterId: z.string().uuid().optional(),
  ageGroup: z.enum(["2-3", "4-5", "6-8"]),
  favoriteToy: z.string().trim().max(80).optional(),
  favoriteFood: z.string().trim().max(80).optional(),
  bestFriend: z.string().trim().max(80).optional(),
  otherDetails: z.string().trim().max(200).optional(),
  theme: z.enum(["courage", "friendship", "nature", "family", "fear", "creativity", "custom"]),
  customTheme: z.string().max(100).optional(),
  parentFacts: z.string().trim().max(300).optional(),
  allowedImaginations: z.string().trim().max(300).optional(),
  storyTreatment: z
    .enum(["documentary", "warm-imagination", "fairytale"])
    .optional(),
  style: z.enum(["watercolor", "cartoon", "fairytale"]),
  language: z.enum(["zh-en", "en-zh", "zh", "en"]),
  pageCount: z.number().int().min(MIN_STORY_PAGE_COUNT).max(MAX_STORY_PAGE_COUNT).optional(),
  characterReferenceId: z.string().max(80).optional(),
  characterReferenceLabel: z.string().max(80).optional(),
  characterReferencePrompt: z.string().max(800).optional(),
  customCharacterReferenceToken: z.string().regex(/^[A-Za-z0-9_-]{32,96}$/).optional(),
  characterDescription: z.string().max(1200).optional(),
  dedication: z.string().max(100).optional(),
  sourceLibraryBookId: z
    .string()
    .regex(/^[a-z0-9-]+\/[a-z0-9-]+$/)
    .optional(),
  personalizationDraftId: z.string().uuid().optional(),
  personalizationAnchor: personalizationAnchorSchema.optional(),
  familyCharacterIds: z.array(z.string().uuid()).max(8).optional(),
  storyReferences: z
    .array(
      z.object({
        id: storyReferenceId,
        name: z.string().trim().min(1).max(40),
        relation: z.string().trim().min(1).max(30),
        kind: z.enum(["person", "pet", "object", "scene"]).default("person"),
        appearance: z.string().trim().max(600).optional(),
        storyReferenceToken: z
          .string()
          .regex(/^[A-Za-z0-9_-]{32,96}$/)
          .optional(),
        isProtagonist: z.boolean().optional(),
      }),
    )
    .max(5)
    .optional(),
  browserFingerprint: z.string().min(8).max(256).optional(),
  turnstileToken: z.string().max(2048).optional(),
});

