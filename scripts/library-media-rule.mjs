/** Print one host-scoped Cloudflare WAF block expression. No API calls. */
export function mediaRule(site, media) {
  for (const value of [site, media]) {
    const url = new URL(value);
    if (url.protocol !== "https:" || value !== url.origin || url.port) {
      throw new Error("Use an HTTPS origin without a port or trailing slash");
    }
  }
  if (site === media) throw new Error("Use separate application and media origins");
  const hosts = [site, media].map(value => new URL(value).hostname);
  const allow = [site, media, "https://servicewechat.com", "http://localhost:3000", "http://127.0.0.1:3000"];
  const values = allow.map(value => JSON.stringify(value)).join(" ");
  const paths = ["/library/", "/library-audio/"].map(prefix =>
    `starts_with(lower(http.request.uri.path), "${prefix}")`).join(" or ");
  const extensions = ["webp", "jpg", "jpeg", "png", "avif", "mp3"].map(ext =>
    `ends_with(lower(http.request.uri.path), ".${ext}")`).join(" or ");
  const trustedReferrers = allow.map(value =>
    `starts_with(lower(http.referer), "${value}/")`).join(" or\n      ");
  return `(http.host in {"${hosts[0]}" "${hosts[1]}"}
 and (${paths})
 and (${extensions})
 and not cf.client.bot
 and (
   (http.referer ne "" and not (
      lower(http.referer) in {${values}} or
      ${trustedReferrers}
   ))
   or (any(http.request.headers["origin"][*] ne "") and
       not (lower(http.request.headers["origin"][0]) in {${values}}))
 ))`;
}

if (process.argv[1] && import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href) {
  console.log(mediaRule(process.env.NEXT_PUBLIC_APP_URL, process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL));
}
