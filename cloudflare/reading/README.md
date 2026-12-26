# StoryBloom public reader

This deployment is separate from the OpenNext application. The Worker serves a
public allowlist of pre-rendered HTML, matching Next RSC responses, two public
catalogs and static assets. It proxies public library artwork and MP3s from
the configured media origin without cookies. Public recordings use relative keys. Private APIs return 503. No Redis, AI or Supabase secrets
belong in this Worker.

Build from a clean isolated checkout of the intended release with dependencies
installed, without .env files, production secrets or untracked public media.
Do not share the development server's .next directory. Set NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL to your own HTTPS media origin. Supply both origins as Worker variables too.

```sh
export NEXT_PUBLIC_APP_URL=https://books.example.org NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL=https://media.example.org
NEXT_PUBLIC_READING_ONLY=1 pnpm build
node cloudflare/reading/package.mjs
pnpm exec tsc -p cloudflare/reading/tsconfig.json
pnpm exec wrangler dev --local --config cloudflare/reading/wrangler.jsonc
```

The packager requires an empty staging location. Use a fresh checkout for
each release. Verify catalog and sitemap counts, language switches, page turns,
audio playback, private API rejection and absence of console errors. Test
with a separate Worker name and isolated hostname for future changes.
The existing storybloom-reading Worker serves **live traffic**. Deploying to
that name immediately updates the production route. This directory intentionally
does not manage DNS and routes. No automatic GitHub deployment is configured here.

Production uses the zone route books.example.org/* over the original
proxied record. For rollback prefer a known good Cloudflare version. Removing
the route sends traffic back to the previous origin, so check availability
first. The temporary hostname has noindex enabled. Never put account data,
real secrets, a full .next tree or a local library backup in dist.
