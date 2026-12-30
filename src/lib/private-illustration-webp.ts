import "server-only";
import sharp from "sharp";
import { logGenerationEvent } from "./generation-observability";

type Illustration = { contentType: "image/png" | "image/jpeg" | "image/webp"; bytes: Buffer };

// Only transcode generated artwork, before deriving its object key, hash and ETag.
// A failed optimization must never trigger another paid render.
export async function optimizePrivateIllustration(original: Illustration, page: number): Promise<Illustration> {
  if (original.contentType === "image/webp") return original;
  const start = Date.now();
  try {
    const input = sharp(original.bytes, { limitInputPixels: 30_000_000 });
    const before = await input.metadata();
    if (!before.width || !before.height || (before.pages ?? 1) !== 1) return original;
    const bytes = await input.webp({ quality: 92 }).toBuffer();
    if (bytes.length >= original.bytes.length) return original;
    const after = await sharp(bytes).metadata();
    if (after.format !== "webp" || after.width !== before.width || after.height !== before.height ||
        bytes.readUInt32LE(4) + 8 !== bytes.length) return original;
    logGenerationEvent({ operation: "illustration.webp", status: "success", page,
      width: after.width, height: after.height, duration: Date.now() - start, payloadBytes: bytes.length });
    return { contentType: "image/webp", bytes };
  } catch {
    logGenerationEvent({ operation: "illustration.webp", status: "original_retained",
      page, duration: Date.now() - start }, "warn");
    return original;
  }
}
