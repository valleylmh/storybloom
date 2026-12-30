export const PRIVATE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PRIVATE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const MAX_FALLBACK_PNG_BYTES = 2 * 1024 * 1024;

interface PreparePrivateImageOptions {
  maxDimension?: number;
  quality?: number;
}

export function isSupportedPrivateImage(file: File) {
  return (
    PRIVATE_IMAGE_TYPES.includes(file.type as (typeof PRIVATE_IMAGE_TYPES)[number]) &&
    file.size <= PRIVATE_IMAGE_MAX_BYTES
  );
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
) {
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

function loadFileImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    if (typeof Image === "undefined" || typeof URL === "undefined") {
      reject(new Error("private-image-processing-failed"));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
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

export async function preparePrivateImage(
  file: File,
  options: PreparePrivateImageOptions = {},
) {
  if (!isSupportedPrivateImage(file)) {
    throw new Error("invalid-private-image");
  }

  const maxDimension = options.maxDimension ?? 1600;
  const quality = options.quality ?? 0.88;
  let source: ImageBitmap | HTMLImageElement;
  let width: number;
  let height: number;
  let closeBitmap: (() => void) | undefined;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const image = await loadFileImage(file);
      source = image;
      width = image.naturalWidth || image.width;
      height = image.naturalHeight || image.height;
    }
  } else {
    const image = await loadFileImage(file);
    source = image;
    width = image.naturalWidth || image.width;
    height = image.naturalHeight || image.height;
  }

  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");

  if (!context) {
    closeBitmap?.();
    throw new Error("private-image-processing-failed");
  }

  try {
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
  } finally {
    closeBitmap?.();
  }

  const webpBlob = await canvasToBlob(canvas, "image/webp", quality);
  if (webpBlob?.type === "image/webp") {
    return webpBlob;
  }

  // On iOS/WebKit, canvas.toBlob(..., "image/webp") silently falls back to
  // image/png, turning a camera photo into a multi-megabyte PNG. Keep small
  // PNG inputs as PNG, and use compact JPEG for camera photos or large PNGs.
  if (
    file.type === "image/png" &&
    webpBlob?.type === "image/png" &&
    webpBlob.size <= MAX_FALLBACK_PNG_BYTES
  ) {
    return webpBlob;
  }

  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalCompositeOperation = "source-over";

  const jpegBlob = await canvasToBlob(canvas, "image/jpeg", quality);
  if (
    jpegBlob?.type === "image/jpeg" &&
    (!webpBlob || file.type !== "image/png" || jpegBlob.size < webpBlob.size)
  ) {
    return jpegBlob;
  }

  if (webpBlob) return webpBlob;
  // If Safari/WebKit raises SecurityError on canvas.toBlob for a validated
  // local image file, fall back to the original file rather than failing.
  return file;
}

export function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("private-image-read-failed"));
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("private-image-read-failed"));
    reader.readAsDataURL(blob);
  });
}

export function isTemporaryStoryAssetUrl(url?: string) {
  if (!url) return false;
  try {
    const parsed = new URL(
      url,
      typeof window === "undefined" ? "https://storybloom.invalid" : window.location.origin,
    );
    return /^\/api\/story-assets\/[A-Za-z0-9_-]{32}$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export async function imageUrlToDataUrl(url?: string) {
  if (!url) return undefined;
  if (url.startsWith("data:")) return url;

  try {
    const response = await fetch(url);
    if (!response.ok) return undefined;
    return blobToDataUrl(await response.blob());
  } catch {
    return undefined;
  }
}

// Owned by a single editor, never shared between browser sessions or stories.
export type StoryImageCache = Map<string, Promise<string>>;

export async function materializeTemporaryStoryImages<
  T extends { pages: Array<{ imageUrl?: string }> },
>(story: T, cache: StoryImageCache = new Map()): Promise<T> {
  const active = new Set(story.pages.map(page => page.imageUrl));
  for (const url of cache.keys()) {
    if (!active.has(url)) cache.delete(url);
  }
  const pages = await Promise.all(
    story.pages.map(async (page) => {
      if (!isTemporaryStoryAssetUrl(page.imageUrl)) return page;
      const url = page.imageUrl!;
      let pending = cache.get(url);
      if (!pending) {
        pending = imageUrlToDataUrl(url).then(dataUrl => {
          if (!dataUrl?.startsWith("data:image/")) {
            throw new Error("temporary-story-asset-materialization-failed");
          }
          return dataUrl;
        });
        cache.set(url, pending);
        pending.catch(() => {
          if (cache.get(url) === pending) cache.delete(url);
        });
      }
      return { ...page, imageUrl: await pending };
    }),
  );
  return { ...story, pages };
}
