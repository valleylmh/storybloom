import { imageUrlToDataUrl } from "@/lib/client-images";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import { createIndexedDbSyncMetaStore } from "./sync-meta";
import { isActiveRecordOwner } from "./account-ownership";
import type { GenerateResponse } from "@/types";
export async function openAccountStory(story: GenerateResponse, userId: string, cloudId?: string) {
  if (!isActiveRecordOwner(userId)) throw new Error("账号已切换，请重新选择绘本");
  const pages = await Promise.all(story.pages.map(async page => {
    if (!page.imageUrl || page.imageUrl.startsWith("data:")) return page;
    const dataUrl = await imageUrlToDataUrl(page.imageUrl);
    if (!dataUrl) throw new Error("图片加载失败，请联网后重试");
    return { ...page, imageUrl: dataUrl };
  }));
  if (!isActiveRecordOwner(userId)) throw new Error("账号已切换，请重新选择绘本");
  const cached = await localStoryRepository.save({ result: { ...story, pages } });
  if (cloudId) await createIndexedDbSyncMetaStore(userId).put({ entityType: "story", localId: story.storyId, cloudId, status: "synced", localUpdatedAt: cached.updatedAt, lastSyncedAt: new Date().toISOString() });
  if (isActiveRecordOwner(userId)) window.location.href = `/?mode=minimal&book=${encodeURIComponent(story.storyId)}`;
}
