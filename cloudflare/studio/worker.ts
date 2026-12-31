import { storyAssetBucket, type StoryAssetBucket } from "../../src/lib/story-asset-r2";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as customAssets from "../../src/app/api/custom/assets/route";
import * as customJobs from "../../src/app/api/custom/jobs/route";
import * as customJob from "../../src/app/api/custom/jobs/[id]/route";
import * as customRedeem from "../../src/app/api/custom/redeem/route";
import * as libraryFeedback from "../../src/app/api/library/feedback/route";
import * as libraryDownload from "../../src/app/api/library/download/route";
import { guardMedia, mediaCandidate } from "../../src/lib/library/media-protection";
export { CollectionGuard } from "./collection-guard";
import { limitMedia, observeCollection, type CollectionBinding } from "../../src/lib/library/collection-monitor";
import { assets } from "./runtime";
import * as character from "../../src/app/api/family/characters/[id]/generate/route";
import * as familyVoice from "../../src/app/api/family/characters/[id]/voice/route";
import { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import reading from "./static";
import { runGenerationWorker } from "../../src/lib/generation-worker";
import * as generate from "../../src/app/api/generate/route";
import * as illustration from "../../src/app/api/illustration/route";
import * as asset from "../../src/app/api/story-assets/[assetId]/route";
import * as audio from "../../src/app/api/audio/route";
import * as sample from "../../src/app/api/audio/voice-sample/route";
import * as recognize from "../../src/app/api/character-recognition/route";
import * as entities from "../../src/app/api/story-entities/route";
import * as transcode from "../../src/app/api/account/webp/route";
import * as bookAgent from "../../src/app/api/library/agent/route";
import * as personalization from "../../src/app/api/library/personalization/route";
import * as anchor from "../../src/app/api/library/personalization/anchor/route";
import * as session from "../../src/app/api/story-workbench/session/route";
import * as edit from "../../src/app/api/story-workbench/pages/[page]/route";
import * as operation from "../../src/app/api/story-workbench/pages/[page]/[operation]/route";

type Bindings = Parameters<typeof reading.fetch>[1] & {
  COLLECTION_GUARD: CollectionBinding;
  PRIVATE_ILLUSTRATIONS: StoryAssetBucket;
  JOBS: {send(body: string, options?:{delaySeconds:number}):Promise<void>};
  STUDIO_PREVIEW_KEY?: string;
  STUDIO_MODE: "preview" | "production";
  PREVIEW_HOST?: string;
};
const routes = new Map<string,object>([
  ["/api/generate",generate], ["/api/illustration",illustration], ["/api/audio",audio],
  ["/api/audio/voice-sample",sample], ["/api/account/webp",transcode],
  ["/api/character-recognition",recognize], ["/api/story-entities",entities],
  ["/api/library/agent",bookAgent],
  ["/api/library/download",libraryDownload],
  ["/api/custom/assets",customAssets],
  ["/api/custom/jobs",customJobs],
  ["/api/custom/redeem",customRedeem],
  ["/api/library/feedback",libraryFeedback],
  ["/api/library/personalization",personalization], ["/api/library/personalization/anchor",anchor],
  ["/api/story-workbench/session",session],
]);

function previewAllowed(request:Request,env:Bindings) {
  const hostname = new URL(request.url).hostname;
  if (env.STUDIO_MODE === "production") return new URL(request.url).origin === env.NEXT_PUBLIC_APP_URL;
  if (env.STUDIO_MODE !== "preview" || hostname !== env.PREVIEW_HOST) return false;
  // The catalog client explicitly omits credentials. Only these public GETs are anonymous.
  if (request.method === "GET" && /^\/api\/library\/(reading-)?catalog$/.test(new URL(request.url).pathname)) return true;
  const key=env.STUDIO_PREVIEW_KEY;
  const received=request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-sb-stage=([a-f0-9]{64})(?:;|$)/)?.[1];
  return !!received && !!key && key.length===64 && timingSafeEqual(Buffer.from(received),Buffer.from(key));
}

async function dispatch(request:Request,env:Bindings) {
  const url=new URL(request.url), path=url.pathname;
  if (!path.startsWith("/api/") || /^\/api\/library\/(reading-)?catalog$/.test(path)) {
    if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
    if (path === "/me/growth" || path === "/growth") {
      url.pathname = "/me";
      return Response.redirect(url.href,302);
    }
    const oldBook = path.match(/^\/library\/my-books\/([a-zA-Z0-9_-]{1,160})$/);
    if (oldBook) {
      url.pathname="/me/read";
      url.searchParams.set("book",oldBook[1]);
      return Response.redirect(url.href,302);
    }
    return reading.fetch(request,env);
  }
  if (request.headers.has("origin") && request.headers.get("origin")!==url.origin &&
      !["GET","HEAD"].includes(request.method)) return new Response(null,{status:403});
  if (path === "/api/library/download" && request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
  }
  const file=path.match(/^\/api\/story-assets\/([a-zA-Z0-9_-]{32})$/);
  const page=path.match(/^\/api\/story-workbench\/pages\/(\d{1,2})(?:\/(rewrite|redraw))?$/);
  const person=path.match(/^\/api\/family\/characters\/([a-f0-9-]{36})\/(generate|voice)$/i);
  const isVoice=person?.[2].toLowerCase()==="voice";
  if (isVoice && !["GET","POST","DELETE"].includes(request.method)) {
    return new Response(null,{status:405,headers:{Allow:"GET, POST, DELETE","Cache-Control":"private, no-store"}});
  }
  const job=path.match(/^\/api\/custom\/jobs\/([a-f0-9-]{36})$/i);
  const mod=job?customJob:person?(isVoice?familyVoice:character):file?asset:page?(page[2]?operation:edit):routes.get(path);
  if(!mod || !["GET","POST","PATCH","DELETE"].includes(request.method) || !Object.hasOwn(mod,request.method)) {
    return Response.json({error:"此服务暂未开放"},{status:503});
  }
  const req=new NextRequest(request);
  if (mod===generate && request.method==="POST") req.headers.set("prefer","respond-async");
  const context={params:Promise.resolve({id:job?.[1] ?? person?.[1],assetId:file?.[1],page:page?.[1],operation:page?.[2]})};
  const handler=mod[request.method as keyof typeof mod] as (r:NextRequest,ctx:typeof context)=>Promise<Response>;
  const response=await handler(req,context);
  if(request.method==="POST" && response.status===202 && (mod===generate || mod===illustration)) {
    // Redis owns the durable job. Queue messages only wake a single claimant.
    await env.JOBS.send("wake").catch(()=>console.warn("generation wake deferred"));
  }
  // Private images must revalidate with the owner check on every reuse.
  if (mod !== asset) response.headers.set("Cache-Control","private, no-store");
  return response;
}
// Private service binding only. No public analytics endpoint or shared credentials.
export class LibraryMediaMonitor extends WorkerEntrypoint<Bindings> {
  async check(path: string, ip: string) {
    return limitMedia(path, ip, this.env.COLLECTION_GUARD);
  }

  // Existing media Workers still call observe during a rolling release.
  async observe(path: string, ip: string) {
    await limitMedia(path, ip, this.env.COLLECTION_GUARD);
  }
}

export default {
  async fetch(request:Request,env:Bindings,ctx?: { waitUntil(task: Promise<void>): void }) {
    if(!previewAllowed(request,env)) return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
    try {
      const media = mediaCandidate(request);
      if (media) {
        const blocked = await guardMedia(() => limitMedia(media.path, media.ip, env.COLLECTION_GUARD));
        if (blocked) return blocked;
      }
      const response = await storyAssetBucket.run(env.PRIVATE_ILLUSTRATIONS, () =>
        assets.run(env.ASSETS, () => dispatch(request, env)));
      ctx?.waitUntil(observeCollection(request, response, env.COLLECTION_GUARD));
      return response;
    }
    catch(error) {
      console.error("studio failed",error instanceof Error?error.name:"unknown");
      return Response.json({error:"暂时无法处理请求，请稍后重试"},{status:503,headers:{"Cache-Control":"no-store"}});
    }
  },
  async scheduled(_event:unknown,env:Bindings) {
    // Reclaim an interrupted lease even when no new book arrives.
    await env.JOBS.send("wake");
  },
  async queue(_batch:unknown,env:Bindings){
    const status=await storyAssetBucket.run(env.PRIVATE_ILLUSTRATIONS, () =>
      assets.run(env.ASSETS, () => runGenerationWorker()));
    if (status.requeued || status.reclaimed.requeued > 0) {
      await env.JOBS.send("wake",{delaySeconds:5});
    }
    console.log("studio worker",status.claimed,status.succeeded,status.requeued,status.dead);
  }
};
