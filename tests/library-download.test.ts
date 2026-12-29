import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STORY_ASSET_SESSION_COOKIE } from "@/lib/story-asset-principal";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/library/download/route";
import { checkScope, claimDownload, decideDownload, nextMidnight, windowMs } from "@/lib/library/download-quota";
import { saveLibraryDownload } from "@/lib/library/download-client";
import { collectionSignal } from "@/lib/library/collection-monitor";
import { getBookAgentCatalog } from "@/lib/library/book-agent-catalog";
import { A7S_IGNORE_KEY } from "@/lib/analytics-consent";
import mediaWorker from "../cloudflare/library-media/worker";

vi.mock("@/lib/supabase/server-auth", () => ({
  getAuthenticatedUser: async (req: Request) =>
    req.headers.get("authorization")?.startsWith("Bearer valid") ? { id: req.headers.get("authorization")! } : null,
}));

const origin = "https://storybloom.test";
const books = getBookAgentCatalog().slice(0, 12).map(book => book.contentId);
const browserCookie = (char: string) => STORY_ASSET_SESSION_COOKIE + "=" + char.repeat(32);
const now = Date.parse("2026-12-28T01:00:00+08:00");
function request(id: string, headers: Record<string, string> = {}) {
  return POST(new NextRequest(origin + "/api/library/download", {
    method: "POST", headers: { origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ contentId: id }),
  }));
}

beforeEach(() => {
  for (const key of ["UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"]) vi.stubEnv(key, "");
  vi.stubEnv("STORYBLOOM_ASSET_PRINCIPAL_SECRET", crypto.randomUUID());
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("requires an existing cookie and validates the catalog, origin and authentication", async () => {
  expect((await request("private/book")).status).toBe(400);
  expect((await request(books[0], { origin: "https://other.test" })).status).toBe(403);
  expect((await request(books[0], { authorization: "Bearer expired" })).status).toBe(401);
  const seed = await request(books[0]);
  expect(await seed.json()).toEqual({ initialize: true });
  const cookie = seed.headers.get("set-cookie")!.split(";")[0];
  expect(seed.headers.get("cache-control")).toContain("no-store");
  for (const id of books.slice(0,5)) expect((await request(id, {cookie})).status).toBe(200);
  const blocked = await request(books[5], {cookie});
  expect(blocked.status).toBe(429);
  expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await (await request(books[0], {cookie})).json()).toEqual({allowed:true, repeat:true});
});

it("shares a signed-in quota across browsers, enforcing rolling and Beijing daily limits", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const headers = { authorization: "Bearer valid", cookie: browserCookie("a") };
  for (const id of books.slice(0,5)) expect((await request(id, headers)).status).toBe(200);
  vi.setSystemTime(now + windowMs - 1);
  expect((await request(books[5], {...headers, cookie: browserCookie("b")})).status).toBe(429);
  vi.setSystemTime(now + windowMs);
  for (const id of books.slice(5,10)) expect((await request(id, headers)).status).toBe(200);
  expect(await (await request(books[0], headers)).json()).toEqual({allowed:true,repeat:true});
  vi.setSystemTime(now + 2*windowMs);
  expect(await (await request(books[10], headers)).json()).toMatchObject({ reason:"daily" });
  expect((await request(books[0], headers)).status).toBe(200);
  vi.setSystemTime(nextMidnight(now));
  expect((await request(books[10], headers)).status).toBe(200);
});

it("does not reset the five-hour window at midnight or extend it on repeated clicks", () => {
  const midnight = nextMidnight(now);
  const ledger = { recent: Object.fromEntries(books.slice(0,5).map(id=>[id,midnight-1000])),
    today: books.slice(0,5), midnight };
  expect(decideDownload(ledger,books[5],midnight)).toMatchObject({allowed:false,reason:"rolling"});
  const again = decideDownload(ledger,books[0],midnight);
  if (!again.allowed) throw Error("repeat denied");
  expect(again.ledger.recent[books[0]]).toBe(midnight-1000);
  expect(again.ledger.today).toEqual([books[0]]);
});

it("fails closed on missing production storage", async () => {
  vi.stubEnv("NODE_ENV","production");
  await expect(claimDownload({ principal: "test", device: "browser", signedIn: false },books[0],null)).rejects.toThrow();
});

function browser(ignore = false) {
  const a7s = vi.fn();
  vi.stubGlobal("window", { location: new URL(origin+"/library/"+books[0]), a7s,
    localStorage: { getItem: (key: string) => key === A7S_IGNORE_KEY && ignore ? "true" : null } });
  vi.stubGlobal("navigator", {});
  return a7s;
}

it("counts one public book across exports, distinguishing starts, repeats and denials", async () => {
  const a7s=browser(), save=vi.fn();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({initialize:true}))
    .mockResolvedValueOnce(Response.json({allowed:true,repeat:false}))
    .mockResolvedValueOnce(Response.json({allowed:true,repeat:true}))
    .mockResolvedValueOnce(Response.json({allowed:false,reason:"rolling",retryAfter:120},{status:429}));
  vi.stubGlobal("fetch",fetcher);
  await saveLibraryDownload(books[0],"pdf",undefined,false,save);
  await saveLibraryDownload(books[0],"zip","secret",true,save);
  await expect(saveLibraryDownload(books[1],"png",undefined,false,save)).rejects.toThrow(/2 分钟/);
  expect(save).toHaveBeenCalledTimes(2);
  expect(a7s.mock.calls.map(x=>x[0])).toEqual(["library_download_requested","library_download_started",
    "library_download_requested","library_download_started","library_download_requested","library_download_limited"]);
  expect(a7s.mock.calls[3][1].repeat).toBe(true);
  expect(JSON.stringify(a7s.mock.calls)).not.toContain("secret");
});

it("keeps personal books offline, honors exclusion, and does not grant on API failure",async()=>{
  const a7s=browser(true),save=vi.fn(),fetcher=vi.fn().mockRejectedValue(Error("offline"));
  vi.stubGlobal("fetch",fetcher);
  await saveLibraryDownload(undefined,"pdf",undefined,false,save);
  expect(fetcher).not.toHaveBeenCalled();
  await expect(saveLibraryDownload(books[0],"zip",undefined,true,save)).rejects.toThrow(/Cannot check/);
  expect(save).toHaveBeenCalledOnce();
  expect(a7s).not.toHaveBeenCalled();
});

it("ignores covers, private paths, RSC prefetch and unsuccessful media",()=>{
  const detect=(path:string,headers={},status=200)=>collectionSignal(new Request(origin+path,{headers}),
    new Response(null,{status,headers:{"content-type":"text/html"}}));
  for(const path of ["/","/library","/library/topics/abc","/library/my-books/private","/library/a/b/1.webp","/api/audio"])
    expect(detect(path)).toBeNull();
  expect(detect("/library/a/b",{rsc:"1"})).toBeNull();
  expect(detect("/library/a/b/3.webp",{},403)).toBeNull();
  expect(detect("/en/library/a/b")?.kind).toBe("book");
  expect(detect("/library/a/b/2.webp?v=2")?.resource).toBe("/library/a/b/2.webp");
  expect(detect("/library/a/b/zh-abc.mp3",{},206)?.kind).toBe("audio");
});

it("passes Range requests and the original response through without waiting for monitoring",async()=>{
  const path="/library-audio/v1/"+"a".repeat(64)+"/"+"b".repeat(64)+".mp3";
  const req=new Request(origin+path,{headers:{Range:"bytes=0-2"}});
  const response=new Response("abc",{status:206,headers:{"content-range":"bytes 0-2/42"}});
  expect(collectionSignal(req,response)?.kind).toBe("audio");
  const fetcher=vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch",fetcher);
  const out=await mediaWorker.fetch(req,{ MONITOR: { check: vi.fn() } });
  expect(out).toBe(response);
  expect(fetcher).toHaveBeenCalledWith(req);
  expect(await out.text()).toBe("abc");
});

it("binds the device even for a first signed-in download and does not charge for setup", async () => {
  const first = await request(books[0], { authorization: "Bearer valid" });
  expect(await first.json()).toEqual({ initialize: true });
  expect(first.headers.get("set-cookie")).toContain("HttpOnly");
});

it("enforces a shared device across logins and does not charge the account on rejection", async () => {
  const cookie = browserCookie("b");
  for (let i=0; i<8; i++) {
    const result = await request(books[i], {cookie, authorization:"Bearer valid"+i});
    expect(await result.json()).toMatchObject({allowed:true});
  }
  const authorization = "Bearer valid-new";
  const denied = await request(books[8], {cookie, authorization});
  expect(denied.status).toBe(429);
  expect(await denied.json()).toMatchObject({scope:"device", reason:"rolling"});
  expect(await (await request(books[8], {cookie:browserCookie("c"), authorization})).json())
    .toEqual({allowed:true,repeat:false});
  expect((await request(books[0], {cookie})).status).toBe(200);
});

it("combines browsers behind Cloudflare without trusting forwarded headers", async () => {
  const headers = (i:number) => ({
    cookie: browserCookie(String.fromCharCode(65+i)),
    "cf-connecting-ip": "192.0.2.42", "x-forwarded-for": "192.0.2."+i,
  });
  const catalog = getBookAgentCatalog();
  for(let i=0;i<20;i++) {
    const response = await request(catalog[i].contentId, headers(i));
    expect(response.status).toBe(200);
    expect(Boolean((await response.json()).suspicious)).toBe(i>=10);
  }
  const blocked = await request(catalog[20].contentId,headers(20));
  expect(blocked.status).toBe(429);
  expect(await blocked.json()).toMatchObject({scope:"ip",reason:"rolling"});
  expect((await request(catalog[0].contentId,headers(20))).status).toBe(200);
  expect((await request(catalog[20].contentId,{...headers(20),"cf-connecting-ip":"192.0.2.43"})).status).toBe(200);
});

it.each([["device",15],["ip",40]] as const)("expires %s after a rolling 24 hours, not at midnight", (scope,cap)=>{
  const history=Object.fromEntries(Array.from({length:cap},(_,i)=>["book"+i,now+i]));
  expect(checkScope(scope,history,"book0",now+23*3600000).allowed).toBe(true);
  expect(checkScope(scope,history,"another",now+24*3600000-1))
    .toMatchObject({allowed:false,reason:"day24",retryAt:now+24*3600000});
  expect(checkScope(scope,history,"another",now+24*3600000).allowed).toBe(true);
});

it.each(["device","ip"])("reports %s denials without sensitive identifiers",async scope=>{
  const tracker=browser();
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(
    {allowed:false,scope,reason:"day24",retryAfter:100},{status:429})));
  const save=vi.fn();
  await expect(saveLibraryDownload(books[0],"zip","secret",false,save)).rejects.toThrow(/24 小时/);
  expect(save).not.toHaveBeenCalled();
  expect(tracker.mock.calls.map(c=>c[0])).toEqual(["library_download_requested","library_download_limited",
    "library_download_"+scope+"_limited"]);
  expect(tracker.mock.calls[2][1]).toEqual({format:"zip",series_id:books[0].split("/")[0],scope,reason:"day24"});
});

it("allows legitimate requests, excludes crawlers and fails open on monitor outage",async()=>{
  const origin="https://assets.example.test";
  const check=vi.fn().mockResolvedValue(45);
  const env={MONITOR:{check}};
  const fetcher=vi.fn(async()=>new Response("audio",{status:206}));
  vi.stubGlobal("fetch",fetcher);
  const req=(path:string)=>new Request(origin+path,{headers:{"cf-connecting-ip":"192.0.2.5"}});
  for (const path of ["/library/a/b/1.webp","/library/a/b/cover.webp","/library/a/b",
    "/library/my-books/self/2.webp","/api/story-assets/private","/library/reading/test/audio.mp3"]) {
    expect((await mediaWorker.fetch(req(path),env)).status).toBe(206);
  }
  const google=Object.assign(req("/library/a/b/2.webp"),{cf:{verifiedBotCategory:"Search Engine Crawler"}});
  expect((await mediaWorker.fetch(google,env)).status).toBe(206);
  expect(check).not.toHaveBeenCalled();
  const blocked=await mediaWorker.fetch(req("/library/a/b/2.webp?v=1"),env);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("retry-after")).toBe("45");
  expect(blocked.headers.get("cache-control")).toContain("no-store");
  expect(check).toHaveBeenCalledWith("/library/a/b/2.webp","192.0.2.5");
  expect(fetcher).toHaveBeenCalledTimes(7);
  check.mockRejectedValueOnce(Error("down"));
  expect((await mediaWorker.fetch(req("/library/a/b/2.webp"),env)).status).toBe(206);
});

it("reports a network warning separately from a successful save",async()=>{
  const tracker=browser();
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({allowed:true,repeat:false,suspicious:true})));
  await saveLibraryDownload(books[0],"png",undefined,false,vi.fn());
  expect(tracker.mock.calls.map(c=>c[0])).toEqual([
    "library_download_requested","library_download_suspicious","library_download_started",
  ]);
});

it("keeps Google image fetches available without trusting arbitrary User-Agent strings",async()=>{
  const check=vi.fn().mockResolvedValue(30);
  const env={ MONITOR:{check} };
  const fetcher=vi.fn(async()=>new Response("image"));
  vi.stubGlobal("fetch",fetcher);
  const image=(asn:number)=>Object.assign(new Request(origin+"/library/a/b/2.webp",{
    headers:{"cf-connecting-ip":"192.0.2.100","User-Agent":"Googlebot-Image/1.0"},
  }),{cf:{asn}});
  expect((await mediaWorker.fetch(image(15169),env)).status).toBe(200);
  expect((await mediaWorker.fetch(image(64512),env)).status).toBe(429);
  expect(check).toHaveBeenCalledOnce();
});

it("does not delay playback indefinitely when a media check stalls",async()=>{
  vi.useFakeTimers();
  vi.stubGlobal("fetch",vi.fn(async()=>new Response("audio",{status:206})));
  const task=mediaWorker.fetch(new Request(origin+"/library/a/b/zh-test.mp3",{
    headers:{"cf-connecting-ip":"192.0.2.1",Range:"bytes=20-"},
  }),{MONITOR:{check:()=>new Promise<number>(()=>{})}});
  await vi.advanceTimersByTimeAsync(851);
  expect((await task).status).toBe(206);
});

it("only sends media category for eligible browser 429s and respects A7s exclusion", async()=>{
  const { watchLibraryLimits }=await import("@/lib/library/download-client");
  let emit!: (entries: unknown) => void;
  const disconnect=vi.fn();
  vi.stubGlobal("PerformanceObserver",class {
    static supportedEntryTypes=["resource"];
    constructor(callback: typeof emit){emit=callback;}
    observe(){}
    disconnect=disconnect;
  });
  const tracker=browser();
  const stop=watchLibraryLimits();
  const entries={getEntries:()=>[
    {name:origin+"/library/a/b/2.webp?token=private",responseStatus:429},
    {name:origin+"/library/a/b/3.webp",responseStatus:200},
    {name:"https://other.test/library/a/b/2.webp",responseStatus:429},
    {name:origin+"/api/audio",responseStatus:429},
  ]};
  emit(entries);
  expect(tracker.mock.calls).toEqual([["library_media_limited",{kind:"image"}]]);
  const excluded=browser(true);
  emit(entries);
  expect(excluded).not.toHaveBeenCalled();
  stop?.();
  expect(disconnect).toHaveBeenCalledOnce();
});
