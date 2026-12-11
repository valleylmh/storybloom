/** @type {import('next').NextConfig} */
const libraryAssetBase = (process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL || "")
  .trim()
  .replace(/\/+$/, "");

const nextConfig = {
  async redirects() {
    // Keep search engines on the one canonical domain. /api stays reachable on
    // the Vercel domain because scheduled jobs call the deployment directly.
    const rules = [{
      source: "/:path((?!api/).*)",
      has: [{ type: "host", value: "storybloom-gamma.vercel.app" }],
      destination: "https://storybloom.valleylmh.vip/:path",
      permanent: true,
    }];

    // Preserve legacy /library/:series/:book/:file links stored in older shares
    // or bookmarks once public/library is served from R2 instead of the deploy.
    if (/^https?:\/\//.test(libraryAssetBase)) {
      rules.push({
        source: "/library/:series/:book/:file([^/]+\\.(?:webp|png|jpg|jpeg|avif|mp3))",
        destination: `${libraryAssetBase}/library/:series/:book/:file`,
        permanent: true,
      });
    }

    return rules;
  },
  async headers() {
    return [{ source: "/sw.js", headers: [
      { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
      { key: "Service-Worker-Allowed", value: "/" },
    ] }];
  },
  serverExternalPackages: ["puppeteer", "ws"],
  images: {
    // Serve source images directly so Vercel's transformation quota cannot break them.
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "assets.valleylmh.vip" },
      { protocol: "https", hostname: "**.r2.dev" },
      { protocol: "https", hostname: "**.cloudflarestorage.com" },
    ],
  },
};

module.exports = nextConfig;
