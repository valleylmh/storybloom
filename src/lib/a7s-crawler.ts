export const A7S_COLLECT_ENDPOINT = "https://a7s.ai/api/collect";

const AUTOMATED_USER_AGENT_RE =
  /bot|crawl|spider|slurp|scrap|fetch|preview|headless|python|curl|wget|http-?client|okhttp|axios|undici|go-http|java\/|ChatGPT|OpenAI|Claude|Anthropic|Perplexity|GoogleOther|Bytespider|meta-external|Mistral|cohere|DeepSeek/i;

const STATIC_ASSET_PATH_RE =
  /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|mp4|webm|mp3|wav|m4a|ogg)$/i;

export interface A7sCrawlerEvent {
  t: number;
  u: string;
  ua: string;
  ip: string;
  r: string;
  st: number;
  sa?: string;
}

export function isAutomatedUserAgent(userAgent: string): boolean {
  return Boolean(userAgent) && AUTOMATED_USER_AGENT_RE.test(userAgent);
}

export function shouldReportA7sCrawler(
  pathname: string,
  userAgent: string,
): boolean {
  if (!isAutomatedUserAgent(userAgent)) return false;
  if (pathname === "/api" || pathname.startsWith("/api/")) return false;
  if (STATIC_ASSET_PATH_RE.test(pathname)) return false;
  return true;
}

export function extractClientIp(headers: Pick<Headers, "get">): string {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    ""
  );
}

export function buildA7sCrawlerEvent(
  request: Pick<Request, "url" | "headers">,
  status = 0,
  nowMs = Date.now(),
): A7sCrawlerEvent {
  const ua = request.headers.get("user-agent") ?? "";
  const sa = request.headers
    .get("signature-agent")
    ?.replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 256);

  return {
    t: Math.floor(nowMs / 1000),
    u: request.url,
    ua,
    ip: extractClientIp(request.headers),
    r: request.headers.get("referer") ?? "",
    st: status,
    ...(sa ? { sa } : {}),
  };
}

export function reportA7sCrawler(
  request: Pick<Request, "url" | "headers">,
  status = 0,
  options: {
    secretKey?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<void> | null {
  const secretKey = (options.secretKey ?? process.env.A7S_SECRET_KEY)?.trim();
  if (!secretKey) return null;

  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }

  const ua = request.headers.get("user-agent") ?? "";
  if (!shouldReportA7sCrawler(pathname, ua)) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const payload = {
    events: [buildA7sCrawlerEvent(request, status, options.nowMs)],
  };

  try {
    const signal =
      typeof AbortSignal !== "undefined" &&
      typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(5000)
        : undefined;

    return Promise.resolve(
      fetchImpl(A7S_COLLECT_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        ...(signal ? { signal } : {}),
      }),
    ).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return null;
  }
}
