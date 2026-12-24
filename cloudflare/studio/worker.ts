import { assets } from "./runtime";
import * as character from "../../src/app/api/family/characters/[id]/generate/route";
import { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import reading from "../reading/worker";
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
  JOBS: {send(body: string, options?:{delaySeconds:number}):Promise<void>};
  STUDIO_PREVIEW_KEY?: string;
  STUDIO_MODE: "preview" | "production";
  READING: {fetch(request:Request):Promise<Response>};
};
const routes = new Map<string,object>([
  ["/api/generate",generate], ["/api/illustration",illustration], ["/api/audio",audio],
  ["/api/audio/voice-sample",sample], ["/api/account/webp",transcode],
  ["/api/character-recognition",recognize], ["/api/story-entities",entities],
  ["/api/library/agent",bookAgent],
  ["/api/library/personalization",personalization], ["/api/library/personalization/anchor",anchor],
  ["/api/story-workbench/session",session],
]);

function previewAllowed(request:Request,env:Bindings) {
  const hostname = new URL(request.url).hostname;
  if (env.STUDIO_MODE === "production" && hostname === "storybloom.valleylmh.vip") return true;
  if (hostname !== "sbtest-1224.valleylmh.vip" && hostname !== "sbcheck-1224.valleylmh.vip") return false;
  // The catalog client explicitly omits credentials. Only these public GETs are anonymous.
  if (request.method === "GET" && /^\/api\/library\/(reading-)?catalog$/.test(new URL(request.url).pathname)) return true;
  const key=env.STUDIO_PREVIEW_KEY;
  const received=request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-sb-stage=([a-f0-9]{64})(?:;|$)/)?.[1];
  return !!received && !!key && key.length===64 && timingSafeEqual(Buffer.from(received),Buffer.from(key));
}

async function dispatch(request:Request,env:Bindings) {
  const url=new URL(request.url), path=url.pathname;
  if (!path.startsWith("/api/") || /^\/api\/library\/(reading-)?catalog$/.test(path)) {
    // The original reading Worker owns every library page and its assets.
    // Public-only requests are forwarded without cookies or authorization.
    const shared = () => {
      const headers = new Headers();
      for (const key of ["rsc","range","if-none-match","if-modified-since","next-router-prefetch"]) {
        const value = request.headers.get(key);
        if (value) headers.set(key,value);
      }
      return env.READING.fetch(new Request(request.url,{method:request.method,headers}));
    };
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
    if (/^\/(en\/)?library(\/|$)/.test(path) || /^\/(?:en\/)?(?:about|skill|gifts|privacy|install|child-family-data)(?:\/|$)/.test(path) ||
        /^\/(?:robots\.txt|sitemap\.xml|llms(?:-full)?\.txt|gift-books\/.*)$/.test(path)) return shared();
    const result = await reading.fetch(request,env);
    if(result.status===404 && path.startsWith("/_next/static/")) return shared();
    return result;
  }
  if (request.headers.has("origin") && request.headers.get("origin")!==url.origin &&
      !["GET","HEAD"].includes(request.method)) return new Response(null,{status:403});
  const file=path.match(/^\/api\/story-assets\/([a-zA-Z0-9_-]{32})$/);
  const page=path.match(/^\/api\/story-workbench\/pages\/(\d{1,2})(?:\/(rewrite|redraw))?$/);
  const person=path.match(/^\/api\/family\/characters\/([a-f0-9-]{36})\/generate$/i);
  const mod=person?character:file?asset:page?(page[2]?operation:edit):routes.get(path);
  if(!mod || !["GET","POST","PATCH","DELETE"].includes(request.method) || !Object.hasOwn(mod,request.method)) {
    return Response.json({error:"此服务暂未开放"},{status:503});
  }
  const req=new NextRequest(request);
  if (mod===generate && request.method==="POST") req.headers.set("prefer","respond-async");
  const context={params:Promise.resolve({id:person?.[1],assetId:file?.[1],page:page?.[1],operation:page?.[2]})};
  const handler=mod[request.method as keyof typeof mod] as (r:NextRequest,ctx:typeof context)=>Promise<Response>;
  const response=await handler(req,context);
  if(request.method==="POST" && response.status===202 && (mod===generate || mod===illustration)) {
    // Redis owns the durable job. Queue messages only wake a single claimant.
    await env.JOBS.send("wake").catch(()=>console.warn("generation wake deferred"));
  }
  response.headers.set("Cache-Control","private, no-store");
  return response;
}
export default {
  async fetch(request:Request,env:Bindings) {
    if(!previewAllowed(request,env)) return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
    try { return await assets.run(env.ASSETS,()=>dispatch(request,env)); }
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
    const status=await assets.run(env.ASSETS,()=>runGenerationWorker());
    if (status.requeued || status.reclaimed.requeued > 0) {
      await env.JOBS.send("wake",{delaySeconds:5});
    }
    console.log("studio worker",status.claimed,status.succeeded,status.requeued,status.dead);
  }
};
