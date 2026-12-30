import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { optimizePrivateIllustration } from "@/lib/private-illustration-webp";

describe("private illustration WebP", () => {
  it("keeps full dimensions and transparency and avoids re-encoding WebP", async () => {
    const bytes = await sharp({ create: { width: 1024, height: 768, channels: 4, background: "#88776688" } }).png().toBuffer();
    const result = await optimizePrivateIllustration({ bytes, contentType: "image/png" }, 1);
    expect(result.contentType).toBe("image/webp");
    expect(result.bytes.length).toBeLessThan(bytes.length);
    expect(await sharp(result.bytes).metadata()).toMatchObject({width: 1024,height: 768,hasAlpha:true});
    expect(await optimizePrivateIllustration(result, 1)).toBe(result);
  });
  it("never increases the stored size", async () => {
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
    const result = await optimizePrivateIllustration({ bytes, contentType: "image/png" }, 1);
    expect(result.bytes.length).toBeLessThanOrEqual(bytes.length);
  });
  it("retains original bytes on conversion error", async () => {
    const original = { bytes: Buffer.from("unreadable"), contentType: "image/jpeg" as const };
    expect(await optimizePrivateIllustration(original, 3)).toBe(original);
  });
});
