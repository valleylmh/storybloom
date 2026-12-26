/**
 * Library picture-book assets (`public/library/**`) live in Cloudflare R2 in
 * production. Content keeps the canonical site path `/library/...`; this module
 * maps it to the configured asset origin, and back again before persisting or
 * exporting so stored data never depends on a specific host.
 */

const LIBRARY_PREFIX = "/library/";
const ASSET_FILE = /\.(webp|png|jpe?g|avif|mp3)$/i;

function normalizeBase(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password || url.search || url.hash) return "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

// Inlined at build time by Next.js; empty means "serve from the current site".
const LIBRARY_ASSET_BASE_URL = normalizeBase(
  process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL,
);

export function getLibraryAssetBaseUrl(): string {
  return LIBRARY_ASSET_BASE_URL;
}

export function getLibraryAssetOrigin(): string | undefined {
  return LIBRARY_ASSET_BASE_URL ? new URL(LIBRARY_ASSET_BASE_URL).origin : undefined;
}

function isLibraryAssetPath(value: string): boolean {
  return value.startsWith(LIBRARY_PREFIX) && !value.includes("..") && ASSET_FILE.test(value.split(/[?#]/)[0]);
}

/** `/library/chengyu/x/1.webp` → `https://assets.example.com/library/chengyu/x/1.webp` (when configured). */
export function libraryAssetUrl(path: string): string {
  if (!LIBRARY_ASSET_BASE_URL || !isLibraryAssetPath(path)) return path;
  // Preserve the same-origin audio transport (including Range requests).
  if (process.env.NEXT_PUBLIC_STUDIO_WORKER === "1" && /\.mp3(?:[?#]|$)/i.test(path)) return path;
  return `${LIBRARY_ASSET_BASE_URL}${path}`;
}

/** Inverse of {@link libraryAssetUrl}: returns the canonical `/library/...` path, or the input unchanged. */
export function toLibraryAssetPath(value: string): string {
  if (!LIBRARY_ASSET_BASE_URL || !value.startsWith(`${LIBRARY_ASSET_BASE_URL}${LIBRARY_PREFIX}`)) return value;
  const path = value.slice(LIBRARY_ASSET_BASE_URL.length);
  return isLibraryAssetPath(path) ? path : value;
}

/** Remote library assets must be requested with CORS so canvas exports and the service worker can use them. */
export function libraryAssetCrossOrigin(src: string | undefined): "anonymous" | undefined {
  return src && LIBRARY_ASSET_BASE_URL && src.startsWith(`${LIBRARY_ASSET_BASE_URL}${LIBRARY_PREFIX}`) ? "anonymous" : undefined;
}
