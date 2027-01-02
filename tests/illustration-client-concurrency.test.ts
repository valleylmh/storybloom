import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LIVE_ILLUSTRATION_CONCURRENCY,
  getLiveIllustrationConcurrency,
  nextIllustrations,
} from "@/lib/illustration-client-concurrency";

describe("live illustration request concurrency", () => {
  it("submits an all-CPA family book one page at a time", () => {
    expect(
      getLiveIllustrationConcurrency([
        { imagePlannedProvider: "cpa" },
        { imagePlannedProvider: "cpa" },
        { imagePlannedProvider: "cpa" },
      ]),
    ).toBe(1);
  });

  it("keeps ordinary and mixed-provider books concurrent", () => {
    expect(
      getLiveIllustrationConcurrency([
        { imagePlannedProvider: "cpa" },
        { imagePlannedProvider: "agnes" },
      ]),
    ).toBe(DEFAULT_LIVE_ILLUSTRATION_CONCURRENCY);
  });
});

describe("four-channel scheduling", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const pages = (["magpie","orbitix","mengmaai","lupi","magpie","orbitix","mengmaai","lupi"] as const)
    .map((imagePlannedProvider, i) => ({page:i+1, imageStatus:"pending", imagePlannedProvider})) as import("@/types").StoryPage[];
  it("fills four slots and only refills an idle route", () => {
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
    expect(nextIllustrations(pages,new Set(),1,false,new Set()).map(p=>p.page)).toEqual([1,2,3,4]);
    const done = pages.map(p=>p.page === 4 ? {...p,imageStatus:"complete" as const} : p);
    expect(nextIllustrations(done,new Set([1,2,3]),5,false,new Set()).map(p=>p.page)).toEqual([5]);
    expect(getLiveIllustrationConcurrency(pages.slice(0,3))).toBe(3);
    expect(getLiveIllustrationConcurrency([...pages,{}])).toBe(2);
  });
  it("respects pending references and held pages", () => {
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
    const waiting = pages.map(p=>({...p,referencePendingUntil:p.page%4===1 ? 100 : 0}));
    expect(nextIllustrations(waiting,new Set(),1,false,new Set([3,7]),10).map(p=>p.page)).toEqual([2,4,6,8]);
  });
});

describe("server lane assignment", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("lets the first free channel take a different page, then prefers the faster of two free channels", async () => {
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
    const { chooseIdleProvider } = await import("@/lib/illustration-dispatch");
    const routes = new Set(["magpie","orbitix","mengmaai","lupi"] as const);
    const pages = [...routes].map((imagePlannedProvider, i) => ({
      page:i+1, imageStatus:"pending", imagePlannedProvider, imageStartedAt:new Date().toISOString(),
    })) as import("@/types").StoryPage[];
    Object.assign(pages[3], {imageStatus:"complete", imageDurationMs:25000, imageProvider:"lupi",imageAttempts:[{}]});
    expect(chooseIdleProvider(routes,pages,"magpie")).toBe("lupi");
    Object.assign(pages[0], {imageStatus:"complete", imageDurationMs:32000, imageProvider:"magpie",imageAttempts:[{}]});
    expect(chooseIdleProvider(routes,pages,"magpie")).toBe("lupi");
    expect(chooseIdleProvider(new Set(["magpie","orbitix"]),pages,"orbitix")).toBe("orbitix");
  });
});

it("prefers a healthy idle channel to one that just failed even if the latter has no timing", async () => {
  vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY", "4");
  try {
    const { chooseIdleProvider } = await import("@/lib/illustration-dispatch");
    const routes = new Set(["magpie","orbitix","mengmaai","lupi"] as const);
    const pages = [...routes].map((imagePlannedProvider,i) => ({
      page:i+1, imageStatus:i<2?"complete":"pending", imagePlannedProvider,
      imageStartedAt:new Date().toISOString(), imageProvider:i<2?"magpie":undefined,
      imageDurationMs:44000, imageAttempts:i<2?[{provider:imagePlannedProvider,
        status:i===0?"success":"failed", completedAt:new Date().toISOString()}]:[],
    })) as import("@/types").StoryPage[];
    expect(chooseIdleProvider(routes,pages,"orbitix")).toBe("magpie");
  } finally { vi.unstubAllEnvs(); }
});

describe("configurable illustration limits", () => {
  afterEach(()=>vi.unstubAllEnvs());
  const pages = (["magpie","ai-first","ai-second","lupi"] as const)
    .map((imagePlannedProvider,i)=>({page:i+1,imageStatus:"pending",imagePlannedProvider})) as import("@/types").StoryPage[];
  it.each([1,2,3,4])("caps distinct lanes at %i",limit=>{
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY",String(limit));
    expect(nextIllustrations(pages,new Set(),1,false,new Set())).toHaveLength(limit);
  });
  it("keeps a deferred channel out of the first wave", async()=>{
    vi.stubEnv("NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY","4");
    const {chooseIdleProvider}=await import("@/lib/illustration-dispatch");
    const work=pages.map(p=>({...p,imageDeferredProvider:"ai-first" as const}));
    expect(getLiveIllustrationConcurrency(work)).toBe(3);
    const routes=new Set(work.map(p=>p.imagePlannedProvider));
    expect(chooseIdleProvider(routes,work,"ai-first")).not.toBe("ai-first");
  });
});
