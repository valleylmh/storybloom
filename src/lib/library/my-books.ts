import type { SeriesPlaylistItem } from "@/lib/reader/continuous-playback";
import type { SavedStory } from "@/lib/repositories/story-repository";

export const MY_BOOKS_SERIES_ID = "my-books";
export const MY_BOOKS_SERIES_TITLE = "我的绘本";
export const MY_BOOKS_SERIES_SUBTITLE = "你和孩子一起创作的专属绘本，随时在绘本馆睡前连播";
export const MY_BOOKS_SERIES_ACCENT = "#c85b37";

export function getSavedStoryKey(story: SavedStory): string {
  return story.clientStoryId || story.result.storyId || story.id;
}

export function myBookHref(storyId: string, options?: { autoplay?: boolean }): string {
  if (process.env.NEXT_PUBLIC_STUDIO_WORKER === "1") {
    const params = new URLSearchParams({ book: storyId });
    if (options?.autoplay) params.set("autoplay", "1");
    return "/me/read?" + params;
  }
  const base = `/library/my-books/${encodeURIComponent(storyId)}`;
  return options?.autoplay ? `${base}?autoplay=1` : base;
}

export function getMyBookCover(story: SavedStory): string | undefined {
  const pageCover = story.result.pages.find(
    (page) =>
      typeof page.imageUrl === "string" &&
      page.imageUrl.trim().length > 0 &&
      !page.imageUrl.startsWith("data:image/svg+xml"),
  )?.imageUrl;
  return pageCover;
}

export function isPlayableSavedStory(story: SavedStory): boolean {
  const pages = story.result?.pages;
  if (!Array.isArray(pages) || pages.length === 0) {
    return false;
  }
  return pages.some(
    (page) => Boolean(page.zhText?.trim()) || Boolean(page.enText?.trim()),
  );
}

export function sortPlayableSavedStories(
  stories: readonly SavedStory[],
): SavedStory[] {
  const deduped = new Map<string, SavedStory>();
  for (const story of stories) {
    if (!isPlayableSavedStory(story)) continue;
    const key = getSavedStoryKey(story);
    const existing = deduped.get(key);
    if (!existing || story.updatedAt.localeCompare(existing.updatedAt) > 0) {
      deduped.set(key, story);
    }
  }
  return Array.from(deduped.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function toMyBookPlaylistItem(story: SavedStory): SeriesPlaylistItem {
  const key = getSavedStoryKey(story);
  const title = story.result.coverTitle?.trim() || "我的专属绘本";
  return {
    id: key,
    title,
    href: myBookHref(key),
    cover: getMyBookCover(story),
    pages: story.result.pages,
    storyKey: `my-book:${key}`,
    contentType: "personalized",
  };
}

export function buildMyBooksPlaylist(
  stories: readonly SavedStory[],
): SeriesPlaylistItem[] {
  return sortPlayableSavedStories(stories).map(toMyBookPlaylistItem);
}

export function findSavedStoryByRouteId(
  stories: readonly SavedStory[],
  routeId: string,
): SavedStory | undefined {
  let decoded = routeId;
  try {
    decoded = decodeURIComponent(routeId);
  } catch {
    decoded = routeId;
  }
  return stories.find(
    (story) =>
      story.clientStoryId === decoded ||
      story.id === decoded ||
      story.result.storyId === decoded,
  );
}

export function formatSavedStorySubtitle(story: SavedStory): string {
  const parts: string[] = [];
  const protagonist = story.result.input?.childName?.trim();
  if (protagonist) {
    parts.push(`主角：${protagonist}`);
  }
  parts.push(`${story.result.pages.length} 页`);
  if (story.status !== "complete") {
    parts.push("配图未完成");
  }
  return parts.join(" · ");
}
