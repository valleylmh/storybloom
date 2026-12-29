import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/library/download/route";
import { claimDownload, decideDownload, nextMidnight, windowMs } from "@/lib/library/download-quota";
import { saveLibraryDownload } from "@/lib/library/download-client";
import { collectionSignal } from "@/lib/library/collection-monitor";
import { getBookAgentCatalog } from "@/lib/library/book-agent-catalog";
import { A7S_IGNORE_KEY } from "@/lib/analytics-consent";
import mediaWorker from "../cloudflare/library-media/worker";

vi.mock("@/lib/supabase/server-auth", () => ({
  getAuthenticatedUser: async (req: Request) =>
    req.headers.get("authorization") === "Bearer valid" ? { id: "account" } : null,
}));

const origin = "https://storybloom.test";
const books = getBookAgentCatalog().slice(0, 12).map(book => book.contentId);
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
  const headers = { authorization: "Bearer valid" };
  for (const id of books.slice(0,5)) expect((await request(id, headers)).status).toBe(200);
  vi.setSystemTime(now + windowMs - 1);
  expect((await request(books[5], {...headers, cookie:"other=1"})).status).toBe(429);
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
  await expect(claimDownload("test",books[0],null)).rejects.toThrow();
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
  const out=await mediaWorker.fetch(req,{MONITOR:{observe:vi.fn()}}, {waitUntil:vi.fn()});
  expect(out).toBe(response);
  expect(fetcher).toHaveBeenCalledWith(req);
  expect(await out.text()).toBe("abc");
});
