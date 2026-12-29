import { afterEach, expect, it, vi } from "vitest";
import { admit, emptyState, HOUR, prune } from "@/lib/library/collection-window";
import { limitMedia, observeCollection } from "@/lib/library/collection-monitor";

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const burst = 600000;
const start = Date.UTC(2026,11,28,3);

it.each([["image",300,500],["audio",30,100]] as const)(
  "%s enforces both rolling limits without extending cooldown or interrupting repeats",
  (kind, short, long) => {
    const state = emptyState();
    const hit = (id: number, t: number) => admit(state,{kind, id:String(id)},start+t);
    for(let i=0;i<short;i++) expect(hit(i,0).retryAt).toBe(0);
    expect(hit(short,1)).toMatchObject({retryAt:start+burst,alerts:[kind+"_limited"]});
    expect(hit(short,burst-1)).toMatchObject({retryAt:start+burst,alerts:[]});
    expect(hit(0,burst-1).retryAt).toBe(0);
    for(let i=short;i<long;i++) expect(hit(i,Math.floor(i/short)*burst).retryAt).toBe(0);
    expect(hit(long,HOUR-1).retryAt).toBe(start+HOUR);
    expect(hit(long,HOUR).retryAt).toBe(0);
    expect(prune(state,start+2*HOUR)).toBe(false);
  },
);

it("observes distinct books without blocking, deduplicates alerts and cleans idle windows",()=>{
  const state=emptyState();
  const alerts:string[]=[];
  for(let i=0;i<70;i++){
    const page=admit(state,{kind:"book",id:String(i)},start+i);
    const image=admit(state,{kind:"image",id:String(i),book:String(i)},start+i);
    expect(page.retryAt+image.retryAt).toBe(0);
    alerts.push(...page.alerts,...image.alerts);
  }
  expect(alerts).toEqual(["innerBooks10m","pages1h"]);
  expect(state.pages.length).toBe(51);
  expect(state.books.length).toBe(21);
  expect(prune(state,start+burst+100)).toBe(true);
  expect(state.books).toHaveLength(0);
  expect(prune(state,start+HOUR+100)).toBe(false);
});

it("uses short-lived per-resource cache entries, never exposing source identifiers to the object",async()=>{
  vi.stubEnv("STORYBLOOM_ASSET_PRINCIPAL_SECRET",crypto.randomUUID());
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const check=vi.fn().mockResolvedValueOnce({validUntil:start+HOUR,retryAt:0,alerts:[]})
    .mockResolvedValue({validUntil:start+65000,retryAt:start+65000,alerts:[]});
  const binding={idFromName:vi.fn((s:string)=>s),get:()=>({check})};
  const source="192.0.2.41", path="/library/series/title/3.webp";
  expect(await limitMedia(path,source,binding)).toBe(0);
  expect(await limitMedia(path,source,binding)).toBe(0);
  expect(check).toHaveBeenCalledOnce();
  vi.setSystemTime(start+60000);
  expect(await limitMedia(path,source,binding)).toBe(5);
  vi.setSystemTime(start+63000);
  expect(await limitMedia(path,source,binding)).toBe(2);
  expect(check).toHaveBeenCalledTimes(2);
  await limitMedia(path,"192.0.2.42",binding);
  expect(check).toHaveBeenCalledTimes(3);
  const logs=JSON.stringify([check.mock.calls,binding.idFromName.mock.calls]);
  expect(logs).not.toContain("title");
  expect(logs).not.toContain(source);
});

it("ignores prefetch and private pages and sends one observation for an actual public HTML response",async()=>{
  vi.stubEnv("STORYBLOOM_ASSET_PRINCIPAL_SECRET",crypto.randomUUID());
  const check=vi.fn().mockResolvedValue({validUntil:0,retryAt:0,alerts:[]});
  const binding={idFromName:(s:string)=>s,get:()=>({check})};
  for(const [path,headers] of [["/library/a/b",{rsc:"1"}],["/me",{}],["/library/a/b",{}]] as const) {
    await observeCollection(new Request("https://example.test"+path,{headers:{"cf-connecting-ip":"192.0.2.2",...headers}}),
      new Response("ok",{headers:{"content-type":"text/html"}}),binding);
  }
  expect(check).toHaveBeenCalledOnce();
  expect(check.mock.calls[0][0].kind).toBe("book");
});
