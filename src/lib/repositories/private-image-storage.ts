import type { SupabaseClient } from "@supabase/supabase-js";

const MAX_SOURCE_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_SERVER_TRANSCODE_BYTES = 3_800_000;
const MAX_PNG_TRANSFER_BYTES = 1_500_000;
const SERVER_WEBP_ENDPOINT = "/api/account/webp";

export interface ImageSourceToWebpOptions {
  maxDimension?: number;
  quality?: number;
  supabase?: SupabaseClient;
  accessToken?: string;
}

function normalizeMimeType(value: string | undefined) {
  const base = (value || "").split(";")[0].trim().toLowerCase();
  return base === "image/jpg" ? "image/jpeg" : base;
}

function isDirectServerRasterType(mimeType: string) {
  return mimeType === "image/jpeg" || mimeType === "image/png";
}

function dataUrlToBlob(source: string) {
  const match = /^data:([^;,]+)?((?:;[^;,]+)*),([\s\S]*)$/i.exec(source);
  if (!match) throw new Error("private-image-download-failed");
  const mimeType = normalizeMimeType(match[1] || "application/octet-stream");
  const params = (match[2] || "").toLowerCase();
  const isBase64 = params.split(";").includes("base64");
  const payload = match[3] || "";

  let bytes: Uint8Array;
  if (isBase64) {
    const cleaned = payload.replace(/\s+/g, "");
    try {
      const binary = atob(cleaned);
      bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
    } catch {
      throw new Error("private-image-download-failed");
    }
  } else {
    try {
      bytes = new TextEncoder().encode(decodeURIComponent(payload));
    } catch {
      throw new Error("private-image-download-failed");
    }
  }

  return new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
}

async function sourceToBlob(source: string) {
  let blob: Blob;
  if (/^data:/i.test(source.trim())) {
    blob = dataUrlToBlob(source.trim());
  } else {
    const response = await fetch(source);
    if (!response.ok) throw new Error("private-image-download-failed");
    const headerType = normalizeMimeType(
      response.headers?.get("content-type") || "",
    );
    const rawBlob = await response.blob();
    const normalizedType =
      normalizeMimeType(rawBlob.type) || headerType;
    // Copy fetched bytes into a fresh same-origin memory Blob so WebKit
    // never treats the decoded image as cross-origin tainted.
    const buffer = await rawBlob.arrayBuffer();
    blob = new Blob([buffer], { type: normalizedType });
  }

  if (blob.size === 0 || blob.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error("private-image-size-invalid");
  }
  const normalizedType = normalizeMimeType(blob.type);
  if (!normalizedType.startsWith("image/")) {
    throw new Error("private-image-type-invalid");
  }
  if (normalizedType === "image/svg+xml") {
    throw new Error("private-image-svg-unsupported");
  }
  return normalizedType === blob.type
    ? blob
    : new Blob([blob], { type: normalizedType });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
) {
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((result) => resolve(result), type, quality);
    } catch {
      // Safari/WebKit throws SecurityError ("The operation is insecure.")
      // synchronously if the canvas is considered tainted.
      resolve(null);
    }
  });
}

function isWebpBytes(bytes: Uint8Array) {
  return (
    bytes.byteLength >= 16 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function loadHtmlImage(blob: Blob) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    if (typeof Image === "undefined" || typeof URL === "undefined") {
      reject(new Error("private-image-processing-failed"));
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.crossOrigin = "anonymous";
    const cleanup = () => URL.revokeObjectURL(objectUrl);
    image.onload = () => {
      cleanup();
      resolve(image);
    };
    image.onerror = () => {
      cleanup();
      reject(new Error("private-image-processing-failed"));
    };
    image.src = objectUrl;
  });
}

async function drawBlobToCanvas(blob: Blob, maxDimension: number) {
  if (typeof document === "undefined") {
    return null;
  }

  let source: ImageBitmap | HTMLImageElement;
  let width: number;
  let height: number;
  let closeBitmap: (() => void) | undefined;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const image = await loadHtmlImage(blob);
      source = image;
      width = image.naturalWidth || image.width;
      height = image.naturalHeight || image.height;
    }
  } else {
    const image = await loadHtmlImage(blob);
    source = image;
    width = image.naturalWidth || image.width;
    height = image.naturalHeight || image.height;
  }

  try {
    if (!width || !height) {
      throw new Error("private-image-processing-failed");
    }
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("private-image-processing-failed");
    }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { canvas, context };
  } finally {
    closeBitmap?.();
  }
}

async function prepareServerTransferBlob(
  sourceBlob: Blob,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  canvasFallbackBlob: Blob | null,
) {
  if (
    sourceBlob.type === "image/png" &&
    canvasFallbackBlob?.type === "image/png" &&
    canvasFallbackBlob.size > 0 &&
    canvasFallbackBlob.size <= MAX_PNG_TRANSFER_BYTES
  ) {
    return canvasFallbackBlob;
  }

  // Composite white behind any transparent pixels before encoding JPEG.
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalCompositeOperation = "source-over";

  for (const jpegQuality of [0.92, 0.82, 0.72]) {
    const jpegBlob = await canvasToBlob(canvas, "image/jpeg", jpegQuality);
    if (
      jpegBlob &&
      jpegBlob.type === "image/jpeg" &&
      jpegBlob.size > 0 &&
      jpegBlob.size <= MAX_SERVER_TRANSCODE_BYTES
    ) {
      return jpegBlob;
    }
  }

  if (
    canvasFallbackBlob &&
    isDirectServerRasterType(canvasFallbackBlob.type) &&
    canvasFallbackBlob.size > 0 &&
    canvasFallbackBlob.size <= MAX_SERVER_TRANSCODE_BYTES
  ) {
    return canvasFallbackBlob;
  }

  if (
    isDirectServerRasterType(sourceBlob.type) &&
    sourceBlob.size > 0 &&
    sourceBlob.size <= MAX_SERVER_TRANSCODE_BYTES
  ) {
    return sourceBlob;
  }

  throw new Error("private-image-processing-failed");
}

async function resolveAccessToken(options: ImageSourceToWebpOptions) {
  if (options.accessToken) return options.accessToken;
  const sessionResult = await options.supabase?.auth.getSession();
  return sessionResult?.data.session?.access_token;
}

async function transcodeImageToWebpOnServer(
  transferBlob: Blob,
  options: ImageSourceToWebpOptions,
) {
  let token = await resolveAccessToken(options);
  if (!token) {
    throw new Error("private-image-webp-auth-required");
  }

  const maxDimension = Math.max(
    64,
    Math.min(2048, Math.round(options.maxDimension ?? 2000)),
  );
  const qualityPercent = Math.max(
    50,
    Math.min(95, Math.round((options.quality ?? 0.88) * 100)),
  );
  const endpoint = `${SERVER_WEBP_ENDPOINT}?maxDimension=${maxDimension}&quality=${qualityPercent}`;

  const send = (bearer: string) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "Content-Type": transferBlob.type || "application/octet-stream",
      },
      body: transferBlob,
    });

  let response = await send(token);
  if (response.status === 401 && !options.accessToken && options.supabase) {
    const refreshed = await options.supabase.auth.refreshSession();
    const nextToken = refreshed.data.session?.access_token;
    if (nextToken && nextToken !== token) {
      token = nextToken;
      response = await send(token);
    }
  }

  if (!response.ok) {
    let message = "private-image-webp-conversion-failed";
    try {
      const payload = (await response.json()) as { error?: unknown };
      if (typeof payload?.error === "string" && payload.error.trim()) {
        message = payload.error.trim();
      }
    } catch {
      // Ignore non-JSON error bodies and keep the fallback error code.
    }
    throw new Error(message);
  }

  const responseType = normalizeMimeType(
    response.headers.get("content-type") || "",
  );
  const webpBuffer = await response.arrayBuffer();
  if (responseType !== "image/webp" || !isWebpBytes(new Uint8Array(webpBuffer))) {
    throw new Error("private-image-processing-failed");
  }

  return new Blob([webpBuffer], { type: "image/webp" });
}

export async function imageSourceToWebp(
  source: string,
  options: ImageSourceToWebpOptions = {},
) {
  const blob = await sourceToBlob(source);
  if (blob.type === "image/webp") return blob;

  const maxDimension = options.maxDimension ?? 2000;
  const quality = options.quality ?? 0.88;
  const canTranscodeDirectlyOnServer =
    Boolean(options.accessToken || options.supabase) &&
    isDirectServerRasterType(blob.type) &&
    blob.size <= MAX_SERVER_TRANSCODE_BYTES;

  let rendered: Awaited<ReturnType<typeof drawBlobToCanvas>> = null;
  try {
    rendered = await drawBlobToCanvas(blob, maxDimension);
  } catch (error) {
    if (canTranscodeDirectlyOnServer) {
      return transcodeImageToWebpOnServer(blob, options);
    }
    throw error;
  }

  if (rendered) {
    const webpResult = await canvasToBlob(
      rendered.canvas,
      "image/webp",
      quality,
    );
    if (webpResult && webpResult.type === "image/webp") {
      return webpResult;
    }

    // WebKit/iOS Safari silently falls back to image/png when encoding image/webp,
    // or throws SecurityError on tainted canvases. Prepare a compact raster
    // payload (or fall back directly to the source raster blob) and transcode
    // via the authenticated server endpoint so private WebP buckets accept it.
    let transferBlob: Blob;
    try {
      transferBlob = await prepareServerTransferBlob(
        blob,
        rendered.canvas,
        rendered.context,
        webpResult,
      );
    } catch (error) {
      if (canTranscodeDirectlyOnServer) {
        transferBlob = blob;
      } else {
        throw error;
      }
    }
    return transcodeImageToWebpOnServer(transferBlob, options);
  }

  if (canTranscodeDirectlyOnServer) {
    return transcodeImageToWebpOnServer(blob, options);
  }

  throw new Error("private-image-browser-required");
}

export async function uploadPrivateWebp(
  supabase: SupabaseClient,
  bucket: "story-archive" | "growth-record-photos",
  storagePath: string,
  blob: Blob,
) {
  if (blob.type !== "image/webp") {
    throw new Error("private-image-webp-required");
  }
  const { error } = await supabase.storage.from(bucket).upload(storagePath, blob, {
    contentType: "image/webp",
    upsert: true,
  });
  if (error) throw error;
  return storagePath;
}

export async function createPrivateSignedUrls(
  supabase: SupabaseClient,
  bucket: "story-archive" | "growth-record-photos",
  paths: string[],
  expiresIn = 3600,
) {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0) return new Map<string, string>();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrls(uniquePaths, expiresIn);
  if (error) throw error;
  return new Map(
    (data || []).flatMap((item, index) => {
      const path = item.path || uniquePaths[index];
      return item.signedUrl && path ? [[path, item.signedUrl] as const] : [];
    }),
  );
}
