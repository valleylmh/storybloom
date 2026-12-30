# StoryBloom studio on Workers

The studio serves the account and creation shells from a clean Next build. API
requests are handled by an explicit allowlist of project routes inside the
Worker. There is no Next server or writable project directory at runtime.
The Next compatibility module covers only cookies and request/response APIs.
Generation must use durable jobs. The Redis job record is authoritative and
Cloudflare Queue messages contain only a wake-up string. Each consumer claims
one job. A five-minute scheduled wake provides recovery after lost notifications.

## Production boundaries

- `storybloom-studio` handles the main origin, login, callbacks, personal books,
  story generation, private illustrations and the workbench.
- `storybloom-reading` retains the more specific /library*, /en/library*,
  /api/library/catalog* and /api/library/reading-catalog* routes.
  /library/my-books/* goes to the studio and redirects to /me/read?book=...
- The READING service binding supplies existing public pages and missing hashed
  chunks. Keep both workers deployed. Do not forward auth or cookies to the
  public asset host. Preserve the same Supabase project, anon key, signing
  secret, private bucket and REST Redis endpoint across releases.
- No wildcard DNS or custom-domain change is needed. The zone routes are
  managed separately. For a reading-only rollback, point the catch-all to the
  existing reading Worker and revert the personal-books rule. Let queued work
  finish before retiring any consumers.

## Build and test

Use an isolated checkout and dependencies matching pnpm-lock.yaml. Do not copy
local .env files, user data or uploads to the build. Use the production public
URL, Supabase public URL and anon key, Turnstile site key, free generation limit,
NEXT_PUBLIC_STUDIO_WORKER=1 and NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY=4.
Leave NEXT_PUBLIC_READING_ONLY unset. Configure NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL with your HTTPS origins during build and deployment. Replace example.org values in each Worker configuration.
Run the normal Next build followed by:

```sh
node cloudflare/studio/package.mjs
npx tsc --noEmit
npx tsc -p cloudflare/studio/tsconfig.json
npx wrangler deploy --dry-run -c cloudflare/studio/production.jsonc
```

The preview config uses a separate Worker and queue. Use an isolated Redis
database or namespace for previews, an explicit temporary hostname allowed by
the preview gate and a random 64-hex preview key delivered only as a secure
host-only cookie. Never use Turnstile test settings on the live site.
Temporary queues and domains are not kept after validation.

Use encrypted Worker secrets for Redis credentials, the private asset signer,
Supabase admin credentials, provider keys and Turnstile. Never copy them into
dist, public variables or shell arguments. Verify the production Turnstile
hostname, isolation of private images, a four-page job, account synchronization
and a fresh login before release. Verify the public library, both reader modes,
audio playback and static chunk availability before and after any route change.

## Book Finder

The studio handles POST /api/library/agent for both deployments. The studio
packager generates agent-index.generated.js from published book metadata and
checks IDs against the public catalog. The Wrangler alias uses this generated
index at runtime. Run the packager before bundling or deploying. Deploy the
reading and studio builds from the same source so client navigation and direct
library loads have the same navigation, localized reader and narration defaults.
Keep the library catalog routes on the reading Worker. No provider key belongs
in the reading build. Test both a real grounded answer and a catalog fallback.

The Book Finder route uses LIBRARY_AGENT_PROVIDER=magpie with the text model
selected by LIBRARY_AGENT_MODEL. It calls the OpenAI-compatible chat endpoint
at the origin of MAGPIE_IMAGE_MCP_URL using the existing server-side gateway
key. Never put this credential in a public variable. The story text provider
is configured separately. Missing credentials, invalid responses or upstream
throttling fall back to grounded catalog search.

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
