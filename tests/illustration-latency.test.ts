import { describe, expect, it, vi, afterEach } from "vitest";
import { recordIllustrationTime, slowIllustrationProvider } from "@/lib/illustration-latency";
import { getLiveIllustrationConcurrency, nextIllustrations } from "@/lib/illustration-client-concurrency";
import { chooseIdleProvider } from "@/lib/illustration-dispatch";
import type { ImageProvider, StoryPage } from "@/types";

vi.mock("@/lib/redis-configuration", () => ({ resolveRedisConfiguration: () => ({status:"missing"}) }));
const pool: ImageProvider[] = ["magpie","orbitix","mengmaai","lupi"];
describe("recent illustration speed", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  it("demotes sustained outliers only, expires old samples and isolates models", async () => {
    vi.useFakeTimers();
    const model = (p: ImageProvider) => "rolling-" + p;
    for (const p of pool) await recordIllustrationTime(p,model(p),p === "orbitix" ? 90000 : 30000);
    expect(await slowIllustrationProvider(pool,model)).toBeUndefined();
    await recordIllustrationTime("orbitix",model("orbitix"),80000);
    expect(await slowIllustrationProvider(pool,model)).toBe("orbitix");
    expect(await slowIllustrationProvider(pool,() => "other")).toBeUndefined();
    vi.advanceTimersByTime(1800001);
    expect(await slowIllustrationProvider(pool,model)).toBeUndefined();
  });
  it("replays the kite timeout without reserving a second Orbitix page and recovers after five minutes", async () => {
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
    vi.useFakeTimers();
    const model = (p: ImageProvider) => "kite-" + p;
    await recordIllustrationTime("orbitix",model("orbitix"),120009,true);
    const deferred = await slowIllustrationProvider(pool, model);
    const pages = Array.from({length:8}, (_,i)=>({
      page:i+1,imagePlannedProvider:pool[i%4],imageDeferredProvider:deferred,imageStatus:"demo",
    })) as StoryPage[];
    expect(getLiveIllustrationConcurrency(pages)).toBe(3);
    const initial = nextIllustrations(pages,new Set(),1,false,new Set());
    for (const p of initial) {
      p.imagePlannedProvider = chooseIdleProvider(new Set(pool),pages,p.imagePlannedProvider);
      p.imageStatus="pending";
      p.imageStartedAt=new Date().toISOString();
    }
    expect(initial.map(p=>p.imagePlannedProvider)).toEqual(["magpie","mengmaai","lupi"]);
    vi.advanceTimersByTime(300001);
    expect(await slowIllustrationProvider(pool,model)).toBeUndefined();
  });
});
