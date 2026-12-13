import { trackA7sEvent } from "./a7s";
import type { StoryPage } from "@/types";

export function createStoryTiming(hasReferences: boolean, pageCount = 8) {
  const start = performance.now();
  const decoded = new Set<number>();
  const sent = new Set<string>();
  let paused = false;
  function mark(stage: string, page?: StoryPage) {
    if (sent.has(stage)) return;
    sent.add(stage);
    const duration = Math.round(performance.now() - start);
    try { performance.measure("storybloom." + stage, { start, duration }); }
    catch { /* Older webviews can lack User Timing Level 3. */ }
    trackA7sEvent("story_timing", { stage, duration_ms: duration, has_references: hasReferences,
      paused, provider: page?.imageProvider, attempts: page?.imageRequestCount });
  }
  return {
    mark,
    pause() { paused = true; },
    image(page: StoryPage, img: HTMLImageElement) {
      if (page.imageStatus !== "complete" || !img.naturalWidth || !img.naturalHeight) return;
      decoded.add(page.page);
      mark("first_image", page);
      if (page.page === 1) mark("page_one_image", page);
      if (decoded.size === pageCount) mark("all_images", page);
    },
  };
}
export type StoryTiming = ReturnType<typeof createStoryTiming>;
