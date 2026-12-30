import { canSaveRecord, signalAccountChange } from "@/lib/sync/account-ownership";
import {
  deleteHistory,
  listHistory,
  upsertHistory,
  type StoryHistoryRecord,
} from "@/lib/client-history";
import type {
  SavedStory,
  StoryRepository,
  StorySaveInput,
} from "@/lib/repositories/story-repository";
import { materializeTemporaryStoryImages, type StoryImageCache } from "@/lib/client-images";

function fromHistory(record: StoryHistoryRecord): SavedStory {
  return {
    ...record,
    id: record.storyId,
    clientStoryId: record.storyId,
    assetManifest: { version: 1, pages: [] },
  };
}

async function save(input: StorySaveInput, cache?: StoryImageCache) {
  // Temporary server assets expire. A local save must own its image bytes so
  // reopening a device story never depends on the 24-hour generation cache.
  if (!canSaveRecord("story", input.result.storyId)) throw new Error("record-owned-by-another-account");
  const durableResult = await materializeTemporaryStoryImages(input.result, cache);
  const records = await upsertHistory(durableResult);
  const saved = records.find(
    (record) => record.storyId === input.result.storyId,
  );
  if (!saved) throw new Error("local-story-save-failed");
  signalAccountChange();
  return fromHistory(saved);
}

export function createEditorSave() {
  let current: { storyId: string; images: StoryImageCache } | undefined;
  return (input: StorySaveInput) => {
    if (current?.storyId !== input.result.storyId) {
      current = { storyId: input.result.storyId, images: new Map() };
    }
    return save(input, current.images);
  };
}

export const localStoryRepository: StoryRepository = {
  async list() {
    return (await listHistory()).map(fromHistory);
  },

  async get(id) {
    const record = (await listHistory()).find((item) => item.storyId === id);
    return record ? fromHistory(record) : undefined;
  },

  save,

  async update(id, patch) {
    const existing = await this.get(id);
    if (!existing) throw new Error("local-story-not-found");
    const title = patch.title?.trim();
    if (patch.title !== undefined && (!title || title.length > 120)) {
      throw new Error("local-story-title-invalid");
    }
    const nextResult = patch.result ||
      (title
        ? { ...existing.result, coverTitle: title }
        : undefined);
    if (!nextResult) {
      return existing;
    }
    if (nextResult.storyId !== id) {
      throw new Error("local-story-id-mismatch");
    }
    return save({ result: nextResult });
  },

  async remove(id) {
    await deleteHistory(id);
  },
};
