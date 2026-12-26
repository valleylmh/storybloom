// Both the reading and studio entry points use this fallback.
// Do not echo request paths or cookie values into the markup.
export function renderRouteError(request: Request, temporary: boolean) {
  const path = new URL(request.url).pathname;
  const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)storybloom_locale=(en|zh)(?:;|$)/)?.[1];
  const en = path.startsWith("/en/") || (cookie ? cookie === "en" : /^en/i.test(request.headers.get("Accept-Language") || ""));
  const home = en ? "/en" : "/";
  const message = temporary
    ? (en ? "This feature is temporarily unavailable. Please try again later." : "此功能暂未开放，请稍后再试。")
    : (en ? "We couldn’t find this page." : "找不到此页面。");
  return `<!doctype html><html lang="${en ? "en" : "zh-CN"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>StoryBloom</title><main style="max-width:620px;margin:14vh auto;padding:24px;font:18px/1.8 system-ui;color:#473629"><h1>StoryBloom</h1><p>${message}</p><a href="${home}">${en ? "Home" : "返回首页"}</a> · <a href="${en ? "/en" : ""}/library">${en ? "Browse the library" : "进入绘本馆"} →</a></main></html>`;
}
