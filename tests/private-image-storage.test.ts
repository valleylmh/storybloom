import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  imageSourceToWebp,
  uploadPrivateWebp,
} from "@/lib/repositories/private-image-storage";

const VALID_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x10, 0x00, 0x00, 0x00, // size
  0x57, 0x45, 0x42, 0x50, // WEBP
  0x56, 0x50, 0x38, 0x20, // VP8
  0x00, 0x00, 0x00, 0x00,
]);

const SAMPLE_WEBP_DATA_URI = `data:image/webp;base64,${Buffer.from(
  VALID_WEBP_BYTES,
).toString("base64")}`;
const SAMPLE_PNG_DATA_URI = `data:image/png;base64,${Buffer.from(
  "png-source",
).toString("base64")}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function installCanvasStub(
  toBlobImpl: (type?: string, quality?: number) => Blob | null,
) {
  const context = {
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: "",
    globalCompositeOperation: "source-over",
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn(
      (
        callback: (blob: Blob | null) => void,
        type?: string,
        quality?: number,
      ) => {
        callback(toBlobImpl(type, quality));
      },
    ),
  };

  vi.stubGlobal("document", {
    createElement: vi.fn(() => canvas),
  });
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({
      width: 1200,
      height: 800,
      close: vi.fn(),
    })),
  );

  return { canvas, context };
}

function createMockSupabase(options: {
  token?: string;
  refreshedToken?: string;
  uploadError?: Error | null;
} = {}) {
  const upload = vi
    .fn()
    .mockResolvedValue({ error: options.uploadError ?? null });
  const getSession = vi.fn().mockResolvedValue({
    data: {
      session: options.token ? { access_token: options.token } : null,
    },
  });
  const refreshSession = vi.fn().mockResolvedValue({
    data: {
      session: options.refreshedToken
        ? { access_token: options.refreshedToken }
        : null,
    },
  });

  const supabase = {
    auth: { getSession, refreshSession },
    storage: {
      from: vi.fn(() => ({ upload })),
    },
  } as unknown as SupabaseClient;

  return { supabase, upload, getSession, refreshSession };
}

describe("private-image-storage WebP conversion", () => {
  it("decodes existing WebP data URIs directly without fetch, canvas, or server calls", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_WEBP_DATA_URI);
    expect(blob.type).toBe("image/webp");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps native browser WebP encoding local when canvas supports image/webp", async () => {
    installCanvasStub(
      (type) =>
        new Blob([VALID_WEBP_BYTES], { type: type || "image/webp" }),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_PNG_DATA_URI);
    expect(blob.type).toBe("image/webp");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to /api/account/webp when WebKit silently returns image/png from canvas.toBlob", async () => {
    installCanvasStub((type) => {
      if (type === "image/webp") {
        // Simulate iOS Safari / WebKit returning PNG when asked for WebP.
        return new Blob(["fallback-png-bytes"], { type: "image/png" });
      }
      return new Blob(["jpeg-bytes"], { type: "image/jpeg" });
    });

    const { supabase } = createMockSupabase({ token: "session-jwt" });
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(VALID_WEBP_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_PNG_DATA_URI, {
      maxDimension: 1600,
      quality: 0.86,
      supabase,
    });

    expect(blob.type).toBe("image/webp");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/account/webp?maxDimension=1600&quality=86",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer session-jwt",
          "Content-Type": "image/png",
        }),
      }),
    );
  });

  it("falls back directly to /api/account/webp if Safari canvas.toBlob throws SecurityError (The operation is insecure.)", async () => {
    installCanvasStub(() => {
      const error = new Error("The operation is insecure.");
      error.name = "SecurityError";
      throw error;
    });

    const { supabase } = createMockSupabase({ token: "session-jwt" });
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(VALID_WEBP_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_PNG_DATA_URI, {
      supabase,
    });

    expect(blob.type).toBe("image/webp");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/account/webp?maxDimension=2000&quality=88",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer session-jwt",
          "Content-Type": "image/png",
        }),
      }),
    );
  });

  it("re-encodes oversized iOS PNG fallback to JPEG before calling /api/account/webp", async () => {
    const { context } = installCanvasStub((type) => {
      if (type === "image/webp") {
        return new Blob([new Uint8Array(2_000_000)], { type: "image/png" });
      }
      if (type === "image/jpeg") {
        return new Blob([new Uint8Array(120_000)], { type: "image/jpeg" });
      }
      return null;
    });

    const { supabase } = createMockSupabase({ token: "session-jwt" });
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(VALID_WEBP_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_PNG_DATA_URI, {
      supabase,
    });

    expect(blob.type).toBe("image/webp");
    expect(context.fillRect).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/account/webp?maxDimension=2000&quality=88",
      expect.objectContaining({
        headers: expect.objectContaining({
          "Content-Type": "image/jpeg",
        }),
      }),
    );
  });

  it("refreshes the session once if /api/account/webp rejects an expired token", async () => {
    installCanvasStub(() => new Blob(["png"], { type: "image/png" }));
    const { supabase, refreshSession } = createMockSupabase({
      token: "expired-jwt",
      refreshedToken: "fresh-jwt",
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "expired" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(VALID_WEBP_BYTES, {
          status: 200,
          headers: { "Content-Type": "image/webp" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const blob = await imageSourceToWebp(SAMPLE_PNG_DATA_URI, {
      supabase,
    });

    expect(blob.type).toBe("image/webp");
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/account/webp?maxDimension=2000&quality=88",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer fresh-jwt",
        }),
      }),
    );
  });

  it("rejects raw SVG sources cleanly instead of tainting a canvas", async () => {
    await expect(
      imageSourceToWebp(
        "data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3CforeignObject%3E%3C/foreignObject%3E%3C/svg%3E",
      ),
    ).rejects.toThrow("private-image-svg-unsupported");
  });

  it("rejects non-WebP blobs in uploadPrivateWebp before calling Supabase Storage", async () => {
    const { supabase, upload } = createMockSupabase();

    await expect(
      uploadPrivateWebp(
        supabase,
        "story-archive",
        "user-1/story-1/page-01.webp",
        new Blob(["png"], { type: "image/png" }),
      ),
    ).rejects.toThrow("private-image-webp-required");
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads verified image/webp blobs to private buckets", async () => {
    const { supabase, upload } = createMockSupabase();
    const webp = new Blob([VALID_WEBP_BYTES], { type: "image/webp" });

    const path = await uploadPrivateWebp(
      supabase,
      "growth-record-photos",
      "user-1/record-1/photo.webp",
      webp,
    );

    expect(path).toBe("user-1/record-1/photo.webp");
    expect(upload).toHaveBeenCalledWith("user-1/record-1/photo.webp", webp, {
      contentType: "image/webp",
      upsert: true,
    });
  });
});
