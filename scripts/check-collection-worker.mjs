// node scripts/check-collection-worker.mjs <studio dry-run worker.js> <media dry-run worker.js>
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const require = createRequire(import.meta.url);
const { Miniflare } = createRequire(require.resolve("wrangler"))("miniflare");
const config = JSON.parse(readFileSync("cloudflare/studio/production.jsonc", "utf8"));
const origin = "https://studio.test";
let redisCalls = 0;
function worker(name, file) {
  return {
    name,
    modules: [{ type: "ESModule", path: "worker.js", contents: readFileSync(file, "utf8") }],
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    outboundService: async request => {
      if (new URL(request.url).hostname === "media.test") {
        return new Response("abc", { status: 206, headers: { "Content-Range": "bytes 0-2/100" } });
      }
      redisCalls++;
      return new Response(null, {status: 503});
    },
  };
}
const mf = new Miniflare({workers: [
  {
    ...worker("studio", process.argv[2]),
    bindings: {
      STUDIO_MODE: "production", NEXT_PUBLIC_APP_URL: origin, NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL: "https://media.test",
      UPSTASH_REDIS_REST_URL: "https://redis.test", UPSTASH_REDIS_REST_TOKEN: "fixture",
      STORYBLOOM_ASSET_PRINCIPAL_SECRET: randomUUID(),
    },
    serviceBindings: { ASSETS: async () => new Response("fixture", {headers:{"content-type":"text/html"}}) },
    durableObjects: { COLLECTION_GUARD: {className:"CollectionGuard",useSQLite:true} },
  },
  {
    ...worker("media", process.argv[3]), routes: ["media.test/*"],
    serviceBindings: { MONITOR: { name:"studio", entrypoint:"LibraryMediaMonitor" } },
  },
]});
async function hit(path, host = "https://media.test", ip = "192.0.2.1") {
  const response = await mf.dispatchFetch(host + path, {
    headers: { "cf-connecting-ip": ip, Range: "bytes=0-2" },
  });
  if (response.status === 429) assert.ok(Number(response.headers.get("Retry-After")) > 0);
  if (response.status === 206) assert.equal(response.headers.get("Content-Range"), "bytes 0-2/100");
  await response.text();
  return response.status;
}
try {
  const audio = n => "/library/demo/book/zh-" + n + ".mp3";
  const image = n => "/library/demo/book/" + n + ".webp";
  const statuses = await Promise.all(Array.from({ length: 32 }, (_, i) => hit(audio(i))));
  assert.equal(statuses.filter(s => s === 206).length, 30);
  assert.equal(statuses.filter(s => s === 429).length, 2);
  assert.equal(await hit(audio(32), origin), 429);
  assert.equal(await hit(audio(statuses.indexOf(206)) + "?seek=2"), 206);
  assert.equal(await hit(audio(32), undefined, "192.0.2.2"), 206);
  for (let n=2; n<=301; n++) assert.equal(await hit(image(n)), 206);
  assert.equal(await hit(image(302)), 429);
  assert.equal(await hit(image(1)), 206);
  assert.equal(await hit(image(2)), 206);
  assert.equal(await hit("/library/demo/book",origin), 200);
  assert.equal(redisCalls, 0);
  console.log("Two Workers + SQLite: audio, images, concurrency, Range, covers, reading passed. Redis calls:", redisCalls);
} finally {
  await mf.dispose();
}
