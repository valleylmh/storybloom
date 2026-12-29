import { NextRequest, NextResponse } from "next/server";
import { getBookAgentEntryByContentId } from "@/lib/library/book-agent-catalog";
import { claimDownload } from "@/lib/library/download-quota";
import { downloadNetworkId, attachStoryAssetSessionCookie, resolveStoryAssetRequestPrincipal } from "@/lib/story-asset-principal";

function reply(data: object, status: number, retry?: number) {
  return NextResponse.json(data, { status, headers: {
    "Cache-Control": "private, no-store",
    ...(retry ? { "Retry-After": String(retry) } : {}),
  } });
}

export async function POST(request: NextRequest) {
  // Next normalizes loopback IPs to localhost; browsers keep the original Host.
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const localOrigin = process.env.NODE_ENV === "development" && request.nextUrl.hostname === "localhost" &&
    origin === request.nextUrl.protocol + "//" + host;
  if ((origin !== request.nextUrl.origin && !localOrigin) ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return reply({ allowed: false }, 403);
  }
  const id = (await request.json().catch(() => null))?.contentId;
  if (typeof id !== "string" || id.length > 180 || !getBookAgentEntryByContentId(id)) {
    return reply({ allowed: false }, 400);
  }
  try {
    const actor = await resolveStoryAssetRequestPrincipal(request);
    if (request.headers.has("authorization") && !actor.userPrincipal) return reply({ allowed: false }, 401);
    // Require a round trip before counting, so disabled cookies cannot reset the ledger on every request.
    if (actor.createdAnonymousSession) {
      return attachStoryAssetSessionCookie(reply({ initialize: true }, 200), actor);
    }
    // Only the edge-supplied address is trusted. Do not accept X-Forwarded-For.
    const ip = request.headers.get("cf-connecting-ip");
    const result = await claimDownload({
      principal: actor.principal.id,
      signedIn: !!actor.userPrincipal,
      device: actor.anonymousPrincipal.id,
      network: ip ? downloadNetworkId(ip) : undefined,
    }, id);
    if (!result.allowed) {
      const seconds = Math.max(1, Math.ceil((result.retryAt - Date.now()) / 1000));
      return reply({ allowed: false, scope: result.scope, reason: result.reason, retryAfter: seconds }, 429, seconds);
    }
    return reply({ allowed: true, repeat: result.repeat, suspicious: result.suspicious || undefined }, 200);
  } catch {
    return reply({ allowed: false }, 503);
  }
}
