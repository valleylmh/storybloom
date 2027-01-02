# StoryBloom on Cloudflare Workers

The production Worker is `storybloom`. One Next build supplies the homepage,
library, reader, account, /custom and creation shells, catalog, related RSC responses
and hashed assets. `static.ts` serves the public allowlist and proxies public
library media to R2 without credentials. The API allowlist in `worker.ts` handles
private requests on the same origin. No other Worker or service binding is needed.

Use a single zone route `books.example.org/*`. The deployment file does
not manage DNS or routes. Cloudflare Images handles illustration processing.
The same Worker sends and consumes `storybloom-jobs` wakeups. Redis is the
durable job store. One message claims one job, with four consumers at most.
Cron wakes the queue every five minutes to recover expired leases.

## Build and verify

Use an isolated checkout and dependencies matching pnpm-lock.yaml. Do not copy
.env files or private uploads into the build. Set NEXT_PUBLIC_APP_URL to
https://books.example.org, the public Supabase URL and anonymous key,
the public Turnstile site key, NEXT_PUBLIC_FREE_GENERATION_DAILY_LIMIT,
NEXT_PUBLIC_STUDIO_WORKER=1 and NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY=4.
Set NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL to your own media origin, for example
https://media.example.org. Supply both HTTPS origins without trailing slashes
at build, packaging and deployment. Store only relative keys in the audio
manifest. The /library-audio/ recordings and /library/ artwork use this origin. Allow GET and HEAD for the
site origin on the public R2 bucket so album rendering and image exports work.
Keep bundled /library/ audio, legacy same-origin links, private images, HTML and API requests on
the Worker. Only allowlisted static directories use assets-first routing. Keep
the _headers rules for fingerprinted chunks and do not expose __reading files.

```sh
pnpm build
node cloudflare/studio/package.mjs
npx tsc --noEmit
npx tsc -p cloudflare/studio/tsconfig.json
npx wrangler deploy --dry-run -c cloudflare/studio/production.jsonc \
  --var "NEXT_PUBLIC_APP_URL:$NEXT_PUBLIC_APP_URL" \
  --var "NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL:$NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL"
```

The packager requires a fresh dist directory, filters the sitemap, checks the
published catalog and generates agent-index.generated.js for the Wrangler alias.
The Book Finder defaults to the text endpoint. The optional Magpie adapter uses LIBRARY_AGENT_PROVIDER and LIBRARY_AGENT_MODEL.
The chat endpoint uses the origin of MAGPIE_IMAGE_MCP_URL with the existing
server-side gateway credential. Story generation uses STORY_TEXT_PROVIDER.

Use plain Text variables on the production Worker for provider order, model
names, timeouts, retry limits, quota settings, storage backend and bucket name,
and URLs that contain no credentials. Keep API keys, tokens, signing secrets,
the Supabase admin key, Turnstile secret and credential-bearing URLs in Secrets.
Production uses `keep_vars` to preserve dashboard variables across deployments.
Values in `production.jsonc` or passed with `--var` take precedence. Keep public
build settings in GitHub Actions aligned with their runtime values.
Preview requests are denied until PREVIEW_HOST is supplied. Pass the preview
hostname via --var PREVIEW_HOST:$PREVIEW_HOST and provide the matching HTTPS
NEXT_PUBLIC_APP_URL and media origin at build and upload time. Use the separate
storybloom-check-jobs queue and private storybloom-check-private-illustrations
bucket. Provision them before any preview deployment. Production runs only on
main after verification. Manual dry runs build without publishing. Use a separate
Redis database or isolate all job, payload and quota keys before connecting a
preview queue. Set a random 64-hex preview secret and the matching secure,
host-only __Host-sb-stage cookie. Use Turnstile test keys only for preview.
Do not expose private settings in public variables or static assets.

Verify password login, cloud sync, private images, a generation job, both
languages, reader modes, mobile controls, playback, Book Finder, static
resources and the sitemap before release. On production use the production
Turnstile pair, confirm the domain and queue bindings, and verify the live
version after deployment. Roll back to a known good unified Worker version
if required. Do not switch the queue or Redis during a routine rollback.

With STORY_TEXT_PROVIDER=agnes, STORY_TEXT_MAGPIE_PRIMARY_MODEL selects the
primary Magpie model for full manuscripts only. On a transient failure, switch
once to Agnes and keep repairs on that endpoint. The primary setting takes
precedence over the legacy STORY_TEXT_MAGPIE_FALLBACK_MODEL variable.
Keep authenticated provider requests on manual redirect mode to prevent
forwarding credentials to another host.

## Public media hotlink controls

Use a zone-level Cloudflare custom rule with the Block action. Print the
expression from the same two HTTPS origins used for the build.

```sh
node scripts/library-media-rule.mjs
```

Test with temporary origins first. Match only the library media paths on
both hosts. Check image decoding, audio ranges, seeking and playback with
no referrer, the site origin and the WeChat mini program. Check that
unrelated origins and lookalike hostnames get 403. Repeat on production,
and disable just this rule to roll back. Do not enable zone-wide image
blocking. Keep r2.dev disabled and use a separate CORS allowlist for canvas.
This policy allows requests without origin or referrer for native players,
and verified bots. It cannot prevent proxies or copied files.

## Private generation illustrations

Create a dedicated private R2 bucket for the PRIVATE_ILLUSTRATIONS binding in
production.jsonc. Do not attach the library domain or enable r2.dev. Configure
an eight-day expiration rule on v1/ as an orphan backstop, longer than the
maximum seven-day asset TTL. The normal Redis expiry and cleanup jobs still
apply. Use an independent bucket and Redis namespace for development.

Keep STORYBLOOM_TEMP_ASSET_BACKEND=supabase and its private bucket settings
during compatibility reads. With the Worker binding, new illustrations are
written only to R2 and marked in Redis. Unmarked records use Supabase until
expiry. A failed R2 operation never retries against Supabase. To roll back
writes, retain the R2-aware reader and binding until all marked assets expire.
Never point public media delivery at this bucket.

## Deployment configuration

Set the public origins NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL
in repository Actions variables. See [AI settings](../../docs/ai-providers.md).
The separate media Worker has no domain routes in Git. Before managing that
Worker, copy its config to wrangler.local.jsonc in the same directory and set
the zone and routes for /library/* and /library-audio/v1/* there. Deploy that
Worker separately with the local file. Keep private files out of Git.

### 远程生图网关异常

在 Worker 实时日志中筛选 `illustration.gateway_error`。本地脚本可查看标准错误输出。历史查询取决于所在环境的日志留存策略。新事件不保存请求地址、鉴权信息、提示词、参考图、原始异常或上游任务 ID。

- 用 `traceId` 串联同一次网关调用的异常。按 `story`、`page`、`provider` 和 `attempt`（如有）关联 `illustration.provider_attempt`、`illustration.channel_error` 和 `illustration.commit`。轮询错误可能自行恢复，需检查最终结果。
- `stage` 区分首次提交 `submit`、等待轮询 `poll_wait`、第 `poll` 次查询 `poll` 和下载 `download`。`duration` 是当前阶段耗时，`elapsedMs` 和 `remainingMs` 是本次调用的累计时间与剩余预算，均为毫秒。
- `headersMs` 和 `httpStatus` 仅在收到响应头后出现。HTTP 200 后仍可能发生响应体中断或上游验证要求。`cfRay` 可用于关联 Cloudflare 请求。没有状态码不能证明请求未被接受，勿直接重发付费请求。
- `reason` 和可选的 `networkCode` 用于区分 DNS、连接、TLS、超时及断连。运行时未暴露细节时保留粗分类。`errorClass` 沿用项目原有的错误分类。连续可重试的轮询失败仅记录前 3 次和之后每 10 次，最终超时单独记录。
