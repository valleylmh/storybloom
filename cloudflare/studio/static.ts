import { legacyEnglishLibraryPath } from "../../src/lib/library/paths";

type Bindings = {
  ASSETS: { fetch(request: Request): Promise<Response> };
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL?: string;
};
const maintenance = "此功能暂未开放，请稍后再试。";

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
      headers.set("X-StoryBloom-Mode","unified");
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
    // Older bookmarks and cached documents may still contain same-origin links.
    // Keep Range-aware audio and old image URLs working without forwarding cookies.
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
      const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)storybloom_locale=(en|zh)(?:;|$)/)?.[1];
      const en = path.startsWith("/en/") || (cookie ? cookie === "en" : /^en/i.test(request.headers.get("Accept-Language") || ""));
      const home = en ? "/en" : "/";
      const message = temporary
        ? (en ? "This feature is temporarily unavailable. Please try again later." : maintenance)
        : (en ? "We couldn’t find this page." : "找不到此页面。");
      return respond(`<!doctype html><html lang="${en ? "en" : "zh-CN"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>StoryBloom</title><main style="max-width:620px;margin:14vh auto;padding:24px;font:18px/1.8 system-ui;color:#473629"><h1>StoryBloom</h1><p>${message}</p><a href="${home}">${en ? "Home" : "返回首页"}</a> · <a href="${en ? "/en" : ""}/library">${en ? "Browse the library" : "进入绘本馆"} →</a></main></html>`,temporary?503:404,"text/html; charset=utf-8");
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
