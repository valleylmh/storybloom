import type { ImageProvider, StoryPage } from "@/types";
import { isRecentPendingIllustration } from "./illustration-request-policy";

// This setting is shared by the browser build and the server. Limit each
// book to four simultaneous submissions even with a larger provider list.
export function illustrationLimit() {
  const raw = process.env.NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY;
  return raw && /^[1-4]$/.test(raw) ? Number(raw) : 2;
}

export function isDynamicPool(routes: Set<ImageProvider | undefined>) {
  return illustrationLimit() >= 3 && routes.size >= 3 &&
    !routes.has(undefined) && !routes.has("cpa") && !routes.has("pollinations");
}

export function chooseIdleProvider(
  routes: Set<ImageProvider | undefined>, pages: StoryPage[], preferred: ImageProvider | undefined,
) {
  if (!isDynamicPool(routes)) return preferred;
  const busy = new Set(pages.filter(p => isRecentPendingIllustration(p)).map(p => p.imagePlannedProvider));
  const deferred = pages[0]?.imageDeferredProvider;
  const idle = [...routes].filter(route => route !== deferred && !busy.has(route));
  // The first wave samples each lane. Later the first free lane takes the
  // next page. When several are free, prefer the fastest measured successes.
  const attempts = pages.flatMap(p => p.imageAttempts ?? [])
    .filter(attempt => attempt.provider && typeof attempt.completedAt === "string")
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  const mean = (route: ImageProvider | undefined) => {
    // An untried route gets an initial sample. A route whose last attempt
    // failed should not jump ahead of a healthy idle one with a positive time.
    const latest = attempts.find(attempt => attempt.provider === route);
    if (latest?.status === "failed") return Infinity;
    const samples = pages.flatMap(p => p.imageStatus === "complete" && p.imageProvider === route &&
      p.imageDurationMs && p.imageAttempts?.length === 1 ? [p.imageDurationMs] : []);
    return samples.length ? samples.reduce((a,b) => a+b, 0) / samples.length : 0;
  };
  idle.sort((a,b) => mean(a) - mean(b) || Number(b === preferred) - Number(a === preferred));
  return idle[0] ?? preferred;
}
