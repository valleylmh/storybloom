/* Bump the version when the offline shell or caching policy changes. */
const PREFIX = "storybloom-pwa-";
const CACHE = `${PREFIX}v2`;
const OFFLINE = "/offline.html";
const LIMIT = 100;
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([
    OFFLINE, "/icons/icon-192.png", "/icons/icon-512.png",
  ])));
  // Let open tabs finish using their current version before activating an update.
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
/* Library picture-book assets may be served from a separate CDN origin (passed as ?assets=). */
const ASSET_ORIGIN = (() => {
  try {
    const value = new URL(self.location.href).searchParams.get("assets");
    const url = value ? new URL(value) : null;
    return url && url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
})();
const LIBRARY_IMAGE = /^\/library\/.+\.(webp|png|jpg|jpeg|avif)$/;
function isAssetRequest(url) {
  return Boolean(ASSET_ORIGIN) && url.origin === ASSET_ORIGIN && LIBRARY_IMAGE.test(url.pathname);
}
function cacheable(request) {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.search || request.headers.has("range")) return false;
  if (isAssetRequest(url)) return true;
  return url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") ||
      LIBRARY_IMAGE.test(url.pathname) ||
      /^\/icons\/[a-z0-9-]+\.png$/.test(url.pathname));
}
// Serialize writes so concurrent image loads cannot bypass the cache bound.
let writes = Promise.resolve();
function save(request, response) {
  writes = writes.catch(() => {}).then(async () => {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
    const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname !== OFFLINE);
    for (const key of keys.slice(0, Math.max(0, keys.length - LIMIT))) await cache.delete(key);
  });
  return writes;
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== "GET") return;
  if (requestUrl.origin !== self.location.origin && !isAssetRequest(requestUrl)) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match(OFFLINE)) || new Response("当前离线，请联网后重试", {
        status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
      })));
    return;
  }
  if (!cacheable(request)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request.url);
    if (cached) return cached;
    // <img> requests to the CDN are no-cors (opaque); refetch with CORS so the
    // response is cacheable and still usable by canvas exports.
    const response = isAssetRequest(requestUrl)
      ? await fetch(new Request(request.url, { mode: "cors", credentials: "omit" })).catch(() => fetch(request))
      : await fetch(request);
    if (response.ok && !response.redirected && response.type !== "opaque" &&
        !/private|no-store/i.test(response.headers.get("cache-control") || "")) {
      // Cache failure must never break a successful resource load.
      await save(request.url, response.clone()).catch(() => {});
    }
    return response;
  })());
});
