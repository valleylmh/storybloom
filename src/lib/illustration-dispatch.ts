import type { ImageProvider, StoryPage } from "@/types";
import { isRecentPendingIllustration } from "./illustration-request-policy";

// Validate each mode separately. Never add an unconfigured route to either pool.
export function isDynamicPool(routes: Set<ImageProvider | undefined>) {
  return process.env.NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY === "4" &&
    routes.size === 4 && !routes.has(undefined) &&
    (Array.from(routes).every(route => route?.startsWith("ai-")) ||
      (routes.has("magpie") && routes.has("orbitix") && routes.has("mengmaai") && routes.has("lupi")));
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
