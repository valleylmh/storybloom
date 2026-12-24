import { isDynamicPool } from "./illustration-dispatch";
import { getInitialIllustrationAction } from "./illustration-request-policy";
import type { StoryPage } from "@/types";

// Keep ordinary providers below the burst that previously caused several
// pages to time out together. CPA remains strictly serialized below.
export const DEFAULT_LIVE_ILLUSTRATION_CONCURRENCY = 2;

export function getLiveIllustrationConcurrency(
  pages: Array<Pick<StoryPage, "imagePlannedProvider" | "imageProvider" | "imageDeferredProvider">>,
) {
  if (
    pages.length > 0 &&
    pages.every(
      (page) =>
        page.imagePlannedProvider === "cpa" || page.imageProvider === "cpa",
    )
  ) {
    return 1;
  }

  if (process.env.NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY === "4") {
    if (pages.length && pages.every(p => p.imageDeferredProvider)) return 3;
    const routes = new Set(pages.map(p => p.imagePlannedProvider || p.imageProvider).filter(Boolean));
    if (routes.size >= 4 && pages.every(p => p.imagePlannedProvider || p.imageProvider)) return 4;
  }
  return DEFAULT_LIVE_ILLUSTRATION_CONCURRENCY;
}

/** Re-evaluate priorities whenever a slot opens. Existing jobs only need GETs,
 * even when the user paused new illustrations. Never overlap CPA submissions. */
export function nextIllustrations(
  pages: StoryPage[], active: Set<number>, selected: number, paused: boolean,
  held: ReadonlySet<number>, now = Date.now(),
) {
  const provider = (p: StoryPage) => p.imagePlannedProvider || p.imageProvider;
  const candidates = pages.filter(p => !active.has(p.page) && getInitialIllustrationAction(p) !== "wait");
  const resume = candidates.filter(p => getInitialIllustrationAction(p) === "resume");
  if (paused) return resume;
  const running = pages.filter(p => active.has(p.page)).concat(resume);
  const queued = candidates.filter(p => getInitialIllustrationAction(p) === "start" &&
    !held.has(p.page) && (p.referencePendingUntil ?? 0) <= now);
  const providers = new Set([...running, ...queued].map(provider).filter(Boolean));
  const limit = process.env.NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY === "3" && providers.size > 1
    ? 3 : getLiveIllustrationConcurrency(pages);
  const dynamic = (limit === 4 && isDynamicPool(new Set(pages.map(provider)))) ||
    (limit === 3 && pages.every(p => p.imageDeferredProvider));
  const chosen = [...resume];
  while (running.length < limit && queued.length) {
    const busy = new Set(running.map(provider).filter(Boolean));
    // Dynamic jobs receive a lane atomically on the server, so keep reading order.
    const rank = (p: StoryPage) => p.page === 1 ? 0 : p.page === selected ? 1
      : 2 + p.page + (!dynamic && busy.has(provider(p)) ? 8 : 0);
    queued.sort((a, b) => rank(a) - rank(b));
    const page = queued.shift()!;
    const route = provider(page);
    if (limit === 4 && !dynamic && (!route || busy.has(route))) continue;
    if (route === "cpa" && busy.has("cpa")) continue;
    running.push(page);
    chosen.push(page);
  }
  return chosen;
}
