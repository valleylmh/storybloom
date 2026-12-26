import { legacyEnglishLibraryPath } from "../../src/lib/library/paths";

type Bindings = {
  ASSETS: { fetch(request: Request): Promise<Response> };
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL?: string;
};
const maintenance = "故事创作和账号服务暂时维护中，请稍后再试。";

export default {
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url);
    const preview = url.origin !== env.NEXT_PUBLIC_APP_URL;
    const path = url.pathname;
    const head = request.method === "HEAD";
    function respond(body: BodyInit | null, status: number, type: string, extra: HeadersInit = {}) {
      const headers = new Headers(extra);
      headers.set("Content-Type",type);
      headers.set("X-Content-Type-Options","nosniff");
      headers.set("X-StoryBloom-Mode","reading");
      if (preview || status >= 400) headers.set("X-Robots-Tag","noindex, nofollow");
      if (status >= 400) headers.set("Cache-Control","no-store");
      if (status === 503) headers.set("Retry-After","3600");
      return new Response(head ? null : body,{status,headers});
    }
    const api = path.startsWith("/api/");
    if ((!head && request.method !== "GET") || (api && !/^\/api\/library\/(reading-)?catalog$/.test(path))) {
      return respond(JSON.stringify({error:maintenance}),503,"application/json; charset=utf-8");
    }
    if (path === "/robots.txt" && preview) return respond("User-agent: *\nDisallow: /\n",200,"text/plain");
    if (path.endsWith("/") && path !== "/") {
      url.pathname = path.replace(/\/+$/,"") || "/";
      return Response.redirect(url.href,308);
    }
    const legacy = legacyEnglishLibraryPath(path);
    if (legacy && legacy !== path) {
      url.pathname = legacy;
      return Response.redirect(url.href,308);
    }
    // Keep the preview same-origin for canvas and audio. Never forward cookies to R2.
    if (/^\/library\/[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_.-]+\.(webp|png|jpe?g|avif|mp3)$/i.test(path)) {
      const media = env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL;
      if (!media || !media.startsWith("https://") || new URL(media).origin === url.origin) {
        return respond(null,404,"text/plain");
      }
      const headers = new Headers();
      for (const h of ["range","if-none-match","if-modified-since","if-range"]) {
        const value=request.headers.get(h);
        if (value) headers.set(h,value);
      }
      const asset=await fetch(media+path,{method:request.method,headers,redirect:"manual"});
      const out = new Headers(asset.headers);
      out.delete("set-cookie");
      if (preview) out.set("X-Robots-Tag","noindex");
      return new Response(asset.body,{status:asset.status,headers:out});
    }
    if (path.startsWith("/__reading/")) return respond(null,404,"text/plain");
    const rsc = request.headers.get("RSC")==="1" && !api;
    const page = !api && !/\.[^/]+$/.test(path);
    const target = new URL(url.origin);
    target.pathname = page ? "/__reading"+(path==="/" ? "/index":path)+(rsc?".rsc":".html") : path;
    const result = await env.ASSETS.fetch(new Request(target,{method:request.method}));
    if (result.status===404) {
      const temporary=/^\/(?:en\/)?(?:me|family|custom|growth|auth|login|inspiration|s)(?:\/|$)/.test(path);
      return respond('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>StoryBloom</title><main style="max-width:620px;margin:14vh auto;padding:24px;font:18px/1.8 system-ui;color:#473629"><h1>StoryBloom</h1><p>'+(temporary?maintenance:'找不到此页面。')+'</p><a href="/library">进入绘本馆 →</a></main>',temporary?503:404,"text/html; charset=utf-8");
    }
    const type = path === "/sitemap.xml" ? "application/xml; charset=utf-8" :
      path === "/manifest.webmanifest" ? "application/manifest+json" :
      api ? "application/json; charset=utf-8" : rsc ? "text/x-component; charset=utf-8" :
      page ? "text/html; charset=utf-8" : result.headers.get("content-type") || "application/octet-stream";
    const headers = new Headers(result.headers);
    if (page) headers.set("Vary","RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Url");
    headers.set("Cache-Control",path.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate");
    return respond(result.body,result.status,type,headers);
  },
};
