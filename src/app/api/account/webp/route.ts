import { NextResponse } from "next/server";
import sharp from "sharp";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  AuthenticationError,
  requireAuthenticatedUser,
} from "@/lib/supabase/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_INPUT_PIXELS = 30_000_000;
const MIN_DIMENSION = 64;
const MAX_DIMENSION = 2048;
const DEFAULT_DIMENSION = 2000;
const MIN_QUALITY = 50;
const MAX_QUALITY = 95;
const DEFAULT_QUALITY = 88;
const ACCEPTED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp"]);

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

class PayloadTooLargeError extends Error {
  constructor() {
    super("图片体积过大，请缩小后重试。");
    this.name = "PayloadTooLargeError";
  }
}

function normalizeContentType(headerValue: string | null) {
  return (headerValue || "").split(";")[0].trim().toLowerCase();
}

function parseClampedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
) {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

async function readBoundedBytes(request: Request, maxBytes: number) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new PayloadTooLargeError();
  }

  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new PayloadTooLargeError();
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const allowed = await allowIpRequest(request, {
      limit: 240,
      window: "1 h",
      windowMs: 3_600_000,
      prefix: "account-webp",
      identifier: user.id,
    });
    if (!allowed) {
      return NextResponse.json(
        { error: "图片同步请求较频繁，请稍后重试。" },
        { status: 429, headers: NO_STORE_HEADERS },
      );
    }

    const contentType = normalizeContentType(
      request.headers.get("content-type"),
    );
    if (!ACCEPTED_CONTENT_TYPES.has(contentType)) {
      return NextResponse.json(
        { error: "仅支持 JPG、PNG 或 WebP 图片转码。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const inputBytes = await readBoundedBytes(request, MAX_INPUT_BYTES);
    if (inputBytes.byteLength === 0) {
      return NextResponse.json(
        { error: "图片内容为空。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const url = new URL(request.url);
    const maxDimension = parseClampedInt(
      url.searchParams.get("maxDimension"),
      DEFAULT_DIMENSION,
      MIN_DIMENSION,
      MAX_DIMENSION,
    );
    const quality = parseClampedInt(
      url.searchParams.get("quality"),
      DEFAULT_QUALITY,
      MIN_QUALITY,
      MAX_QUALITY,
    );

    let metadata: sharp.Metadata;
    try {
      metadata = await sharp(inputBytes, {
        limitInputPixels: MAX_INPUT_PIXELS,
      }).metadata();
    } catch {
      return NextResponse.json(
        { error: "图片内容无效或已损坏。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    if (
      !metadata.format ||
      !ACCEPTED_FORMATS.has(metadata.format) ||
      !metadata.width ||
      !metadata.height ||
      (metadata.pages || 1) > 1
    ) {
      return NextResponse.json(
        { error: "不支持的图片格式。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const webpBytes = await sharp(inputBytes, {
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({
        width: maxDimension,
        height: maxDimension,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality })
      .toBuffer();

    return new NextResponse(new Uint8Array(webpBytes), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "image/webp",
        "Content-Length": String(webpBytes.byteLength),
      },
    });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { error: error.message },
        { status: 413, headers: NO_STORE_HEADERS },
      );
    }

    console.error("[account-webp] transcoding failed", error);
    return NextResponse.json(
      { error: "图片转码失败，请稍后重试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
