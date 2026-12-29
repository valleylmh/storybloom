// Shared between the public asset Worker and same-origin reading routes.
// Only media requests participate; HTML, cover art, APIs and user books never do.
export function mediaSignal(path: string) {
  if (/^\/library-audio\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}\.mp3$/i.test(path)) {
    return { kind: "audio", resource: path } as const;
  }
  const media = /^\/library\/(?!my-books\/|reading\/)([\w-]+\/[\w-]+)\/([\w.-]+)\.(mp3|webp|jpg|jpeg|avif|png)$/i.exec(path);
  if (!media) return null;
  if (media[3].toLowerCase() === "mp3") return { kind: "audio", resource: path } as const;
  if (!/^\d+$/.test(media[2]) || Number(media[2]) < 2) return null;
  return { kind: "image", resource: path, book: media[1] } as const;
}

export function mediaCandidate(request: Request) {
  if (request.method !== "GET") return;
  let path: string;
  try { path = decodeURIComponent(new URL(request.url).pathname); }
  catch { return; }
  if (!mediaSignal(path)) return;
  const cf = (request as Request & {cf?: {asn?: number; verifiedBotCategory?: string; botManagement?: {verifiedBot?: boolean}}}).cf;
  if (cf?.verifiedBotCategory || cf?.botManagement?.verifiedBot) return;
  // Free zones may lack Bot Management. A User-Agent alone never grants an exemption.
  if (cf?.asn === 15169 && /Googlebot|Google-InspectionTool|GoogleOther/i.test(request.headers.get("user-agent") ?? "")) return;
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return;
  return { path, ip };
}

export async function guardMedia(check: () => Promise<number>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const seconds = await Promise.race([
      check(), new Promise<number>(resolve => { timer = setTimeout(() => resolve(0), 850); }),
    ]);
    if (seconds > 0) {
      return new Response(null, { status: 429, headers: {
        "Retry-After": String(seconds), "Cache-Control": "private, no-store",
        "Timing-Allow-Origin": "*", "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After",
      } });
    }
  } catch {
    // An unavailable quota service must not disable reading or playback.
  } finally { clearTimeout(timer); }
}
