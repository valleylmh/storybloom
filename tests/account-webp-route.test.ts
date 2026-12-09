import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError } from "@/lib/supabase/server-auth";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  allowIpRequest: vi.fn(),
}));

vi.mock("@/lib/supabase/server-auth", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/supabase/server-auth")
  >("@/lib/supabase/server-auth");
  return {
    ...actual,
    requireAuthenticatedUser: mocks.requireAuthenticatedUser,
  };
});

vi.mock("@/lib/request-rate-limit", () => ({
  allowIpRequest: mocks.allowIpRequest,
}));

import { POST } from "@/app/api/account/webp/route";

async function createSamplePng(width = 64, height = 48) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 245, g: 180, b: 120, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe("POST /api/account/webp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: "user-1" });
    mocks.allowIpRequest.mockResolvedValue(true);
  });

  it("rejects unauthenticated callers", async () => {
    mocks.requireAuthenticatedUser.mockRejectedValueOnce(
      new AuthenticationError("登录状态已失效，请重新登录后再试。"),
    );

    const response = await POST(
      new Request("https://storybloom.test/api/account/webp", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );

    expect(response.status).toBe(401);
  });

  it("enforces rate limiting per authenticated user", async () => {
    mocks.allowIpRequest.mockResolvedValueOnce(false);

    const response = await POST(
      new Request("https://storybloom.test/api/account/webp", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: await createSamplePng(),
      }),
    );

    expect(response.status).toBe(429);
  });

  it("rejects unsupported content types such as SVG", async () => {
    const response = await POST(
      new Request("https://storybloom.test/api/account/webp", {
        method: "POST",
        headers: { "Content-Type": "image/svg+xml" },
        body: "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects corrupt image bytes", async () => {
    const response = await POST(
      new Request("https://storybloom.test/api/account/webp", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects payloads exceeding the maximum byte limit", async () => {
    const response = await POST(
      new Request("https://storybloom.test/api/account/webp", {
        method: "POST",
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(11 * 1024 * 1024),
        },
        body: new Uint8Array([1, 2, 3]),
      }),
    );

    expect(response.status).toBe(413);
  });

  it("transcodes a PNG image to genuine WebP and respects maxDimension", async () => {
    const png = await createSamplePng(400, 200);

    const response = await POST(
      new Request(
        "https://storybloom.test/api/account/webp?maxDimension=120&quality=82",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer token-123",
            "Content-Type": "image/png",
          },
          body: new Uint8Array(png),
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toContain("no-store");

    const output = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(output).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBe(120);
    expect(metadata.height).toBe(60);
  });
});
