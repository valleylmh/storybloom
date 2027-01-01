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

// SHA-256 prefixes for redrawn pages, in page order. Empty entries retain the original URL.
const haoqiRevisions = new Map<string, string[]>([
  ["ma-yi-wei-shen-me-yao-pai-dui-zou", ["eb71c3ddae", "", "2a2a524a59", "9e573f7a73", "eb2efeb44b", "b1856b8d2b", "", "c1f0dfdff4", "7c6b12750e", "2ca8709fd8", "7cd6839a03", "c9d5e15324"]],
  ["shui-li-de-kuai-zi-wei-shen-me-wan-le", ["efcbc14cd1", "e0da308225", "8c9210605c", "fc24409f48", "a8b21ada29", "", "00a7953751", "6a05622edc", "4c14da715f", "ca035b5979", "1d73e19664", "651ce35d55"]],
  ["yu-mi-wei-shen-me-hui-bian-cheng-bao-mi-hua", ["c48aa017e8", "b5cef0b37c", "", "8634bd3d9b", "a590cccde6", "9a69f497a9", "6deaa3d90d", "", "", "d3deb6f103", "7234e7cf3d", "beb3ab9aeb"]],
  ["zuo-zai-che-li-wei-shen-me-shu-zai-wang-hou-pao", ["bd58911355", "9d73507c1b", "26f5db2429", "8183284b43", "", "", "", "f1538d3e9b", "", "c96f673e82", "db8e1ffd03", "79b7d4be71"]],
  ["la-lian-wei-shen-me-yi-la-jiu-he-qi-lai-le", ["6d43c8f3b7", "434caf63ea", "8b0f9e403e", "c3e418657e", "", "", "676ce2b1cf", "8231055bbc", "", "45de899aba", "337a989fba", "0dff873255"]],
  ["bi-hu-wei-shen-me-neng-zai-qiang-shang-pa", ["ffe5119980", "9c487c8533", "90f4ba1e6a", "dcba9b318a", "23d41cf815", "2fa2dfc645", "34d1c438f6", "e733f02b53", "6fe6964ebe", "8591db9f2f", "cb36cf52bb", "a1a834d094"]],
  ["fei-ji-na-me-zhong-wei-shen-me-neng-fei-shang-tian", ["447cfb1199", "", "c6b64b75b4", "52e21906f1", "606a60fe62", "f1174636b6", "0b0db0e59a", "f11d5b841a", "", "", "fe8f3464ef", "ee58ad7e34"]],
  ["wei-shen-me-shui-zhao-le-hai-hui-zuo-meng", ["df8839bf6b", "4037888d72", "e89f656c40", "d2f9488652", "51111ab7ce", "50f911b5ce", "bca414fdae", "52f1f23768", "e68b148e20", "448bc3fb5b", "5d4bde221a", "63b42c51a7"]],
  ["ci-tie-wei-shen-me-neng-ge-kong-xi-dong-xi", ["faabd7564a", "adf4d365aa", "68263ffd77", "11e80c5b41", "b8c7dfdc48", "62c6468811", "06e69c2e1d", "98854fb18b", "410218ccd5", "cc9fe355db", "f75b1717f7", "0babaed0d7"]],
  ["xi-gua-wei-shen-me-zhang-zai-di-shang-ping-guo-que-zhang-zai-shu-shang", ["0e5bf695ca", "7966687000", "5f3d8ee79c", "4a384aed6d", "3d558d5093", "e88d2aae88", "8c185ed6b1", "", "a696f524ae", "5bc96a72dd", "fd28b1dd22", "9983809b00"]],
]);

function illustrationVersion(path: string): string {
  const match = /^\/library\/haoqi\/([a-z0-9-]+)\/([1-9]\d*)\.webp$/.exec(path);
  const revision = match && haoqiRevisions.get(match[1])?.[Number(match[2]) - 1];
  return revision ? "?v=" + revision : "";
}

function isLibraryAssetPath(value: string): boolean {
  return value.startsWith(LIBRARY_PREFIX) && !value.includes("..") && ASSET_FILE.test(value.split(/[?#]/)[0]);
}

/** `/library/chengyu/x/1.webp` → `https://assets.example.com/library/chengyu/x/1.webp` (when configured). */
export function libraryAssetUrl(path: string): string {
  if (!LIBRARY_ASSET_BASE_URL || !isLibraryAssetPath(path)) return path;
  // Preserve the same-origin audio transport (including Range requests).
  if (process.env.NEXT_PUBLIC_STUDIO_WORKER === "1" && /\.mp3(?:[?#]|$)/i.test(path)) return path;
  return `${LIBRARY_ASSET_BASE_URL}${path}${illustrationVersion(path)}`;
}

/** Inverse of {@link libraryAssetUrl}: returns the canonical `/library/...` path, or the input unchanged. */
export function toLibraryAssetPath(value: string): string {
  if (!LIBRARY_ASSET_BASE_URL || !value.startsWith(`${LIBRARY_ASSET_BASE_URL}${LIBRARY_PREFIX}`)) return value;
  const path = value.slice(LIBRARY_ASSET_BASE_URL.length);
  const canonical = path.split("?")[0];
  if (path !== canonical && path === canonical + illustrationVersion(canonical)) return canonical;
  return isLibraryAssetPath(path) ? path : value;
}

/** Remote library assets must be requested with CORS so canvas exports and the service worker can use them. */
export function libraryAssetCrossOrigin(src: string | undefined): "anonymous" | undefined {
  return src && LIBRARY_ASSET_BASE_URL && src.startsWith(`${LIBRARY_ASSET_BASE_URL}${LIBRARY_PREFIX}`) ? "anonymous" : undefined;
}
