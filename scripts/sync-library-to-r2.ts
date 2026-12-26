/**
 * Sync local `public/library/**` assets to Cloudflare R2 (`library/**`).
 *
 * Defaults to dry-run. Pass `--apply` to upload new/changed files (and purge
 * Cloudflare CDN cache for overwritten/deleted URLs when configured).
 * Extra objects on R2 are reported only; pass `--apply --delete` to remove them.
 *
 * Usage:
 *   pnpm library:sync                         # dry-run all files
 *   pnpm library:sync -- --apply              # upload new/changed files
 *   pnpm library:sync -- --apply --prefix=library/chengyu/
 *   pnpm library:sync -- --apply --delete     # also delete remote-only files
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import {
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const require = createRequire(import.meta.url);
createRequire(require.resolve("next/package.json"))("@next/env").loadEnvConfig(
  process.cwd(),
  true,
  { info() {}, error() {} },
);

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
};

const CACHE_CONTROL = "public, max-age=86400";
const PURGE_BATCH_SIZE = 30;
const DELETE_BATCH_SIZE = 1000;
const MAX_RETRIES = 3;
const HEAD_CHECK_LIMIT = 50;

interface LocalFileMeta {
  key: string;
  filePath: string;
  size: number;
  mtimeMs: number;
  contentType: string;
}

interface LocalFile extends LocalFileMeta {
  md5: string;
}

interface SyncStamp {
  version: 1;
  bucket: string;
  files: Record<string, { size: number; mtimeMs: number }>;
}

interface RemoteObject {
  key: string;
  size: number;
  etag: string;
}

function parseArgs(argv: string[]) {
  const args = new Set(argv);
  const getOption = (name: string) => {
    const prefix = `--${name}=`;
    const found = argv.find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : undefined;
  };

  const rawPrefix = (getOption("prefix") || "library/").replace(/^\/+/, "");
  const prefix = rawPrefix.startsWith("library/") || rawPrefix === "library"
    ? rawPrefix
    : `library/${rawPrefix}`;
  const concurrencyRaw = Number(getOption("concurrency") || "12");
  const concurrency = Number.isFinite(concurrencyRaw)
    ? Math.max(1, Math.min(32, Math.floor(concurrencyRaw)))
    : 12;

  return {
    apply: args.has("--apply"),
    check: args.has("--check"),
    deleteExtra: args.has("--delete"),
    noPurge: args.has("--no-purge"),
    help: args.has("--help") || args.has("-h"),
    prefix,
    concurrency,
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(2)} ${units[idx]}`;
}

async function walkLocalMeta(
  rootPublicDir: string,
  currentDir: string,
  prefix: string,
  files: LocalFileMeta[],
  skipped: string[],
) {
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkLocalMeta(rootPublicDir, fullPath, prefix, files, skipped);
      continue;
    }
    if (!entry.isFile()) continue;

    const key = path.relative(rootPublicDir, fullPath).split(path.sep).join("/");
    if (!key.startsWith(prefix)) continue;

    const ext = path.extname(entry.name).toLowerCase();
    const contentType = CONTENT_TYPES[ext];
    if (!contentType) {
      skipped.push(key);
      continue;
    }

    const info = await stat(fullPath);
    files.push({
      key,
      filePath: fullPath,
      size: info.size,
      mtimeMs: Math.trunc(info.mtimeMs),
      contentType,
    });
  }
}

async function computeMd5(filePath: string): Promise<string> {
  const content = await readFile(filePath);
  return createHash("md5").update(content).digest("hex");
}

async function attachMd5(metas: LocalFileMeta[]): Promise<LocalFile[]> {
  const result: LocalFile[] = [];
  for (const meta of metas) {
    result.push({ ...meta, md5: await computeMd5(meta.filePath) });
  }
  return result;
}

function getStampPath() {
  return path.resolve(process.cwd(), ".git", ".library-sync-stamp");
}

async function readStamp(bucket: string): Promise<SyncStamp | null> {
  try {
    const parsed = JSON.parse(await readFile(getStampPath(), "utf8")) as SyncStamp;
    if (parsed?.version === 1 && parsed.bucket === bucket && parsed.files && typeof parsed.files === "object") {
      return parsed;
    }
  } catch {
    // Missing or unreadable stamp simply triggers a full check.
  }
  return null;
}

async function writeStamp(
  bucket: string,
  metas: LocalFileMeta[],
  prefix: string,
  existing: SyncStamp | null,
) {
  try {
    const files: SyncStamp["files"] =
      prefix === "library/" || !existing ? {} : { ...existing.files };
    if (prefix !== "library/" && existing) {
      for (const key of Object.keys(files)) {
        if (key.startsWith(prefix)) delete files[key];
      }
    }
    for (const meta of metas) {
      files[meta.key] = { size: meta.size, mtimeMs: meta.mtimeMs };
    }
    await writeFile(
      getStampPath(),
      JSON.stringify({ version: 1, bucket, files } satisfies SyncStamp),
    );
  } catch {
    // Stamp is a local speed optimization only (e.g. non-git dir); never fail sync on it.
  }
}

async function headRemoteObject(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<RemoteObject | null> {
  try {
    const res = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return {
      key,
      size: res.ContentLength ?? -1,
      etag: (res.ETag || "").replace(/^"+|"+$/g, "").toLowerCase(),
    };
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    const name = (error as { name?: string })?.name;
    if (status === 404 || name === "NotFound") return null;
    throw error;
  }
}

async function listRemoteObjects(
  client: S3Client,
  bucket: string,
  prefix: string,
): Promise<Map<string, RemoteObject>> {
  const map = new Map<string, RemoteObject>();
  let continuationToken: string | undefined;

  do {
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );

    for (const item of response.Contents || []) {
      if (!item.Key) continue;
      map.set(item.Key, {
        key: item.Key,
        size: item.Size ?? -1,
        etag: (item.ETag || "").replace(/^"+|"+$/g, "").toLowerCase(),
      });
    }

    continuationToken = response.IsTruncated
      ? response.NextContinuationToken
      : undefined;
  } while (continuationToken);

  return map;
}

async function uploadWithRetry(
  client: S3Client,
  bucket: string,
  file: LocalFile,
) {
  const body = await readFile(file.filePath);
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: file.key,
          Body: body,
          ContentType: file.contentType,
          CacheControl: CACHE_CONTROL,
        }),
      );
      return;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt * attempt));
      }
    }
  }
  throw lastError;
}

async function purgeCloudflareUrls(
  zoneId: string,
  token: string,
  urls: string[],
) {
  let purged = 0;
  for (let i = 0; i < urls.length; i += PURGE_BATCH_SIZE) {
    const batch = urls.slice(i, i + PURGE_BATCH_SIZE);
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ files: batch }),
      },
    );

    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: Array<{ message?: string }>;
    };
    if (!response.ok || !payload.success) {
      const detail = payload.errors?.map((e) => e.message).join("; ") || `HTTP ${response.status}`;
      throw new Error(`Cloudflare cache purge failed: ${detail}`);
    }
    purged += batch.length;
  }
  return purged;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      [
        "Sync local public/library/** assets to Cloudflare R2.",
        "",
        "Flags:",
        "  --apply            Actually upload (default is dry-run)",
        "  --check            Verify all local library files are synced to R2 (exit 1 if not; fast stamp cache)",
        "  --delete           Delete remote-only files under prefix (requires --apply)",
        "  --prefix=PATH      Restrict to a sub-prefix under library/ (default: library/)",
        "  --concurrency=N    Parallel uploads, 1-32 (default: 12)",
        "  --no-purge         Skip Cloudflare cache purge for overwritten/deleted files",
      ].join("\n"),
    );
    return;
  }

  const accountId = (process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = (process.env.R2_BUCKET || "storybloom-assets").trim();
  const publicBaseUrl = (
    process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL || ""
  ).replace(/\/+$/, "");

  const missing = [
    !accountId && "R2_ACCOUNT_ID",
    !accessKeyId && "R2_ACCESS_KEY_ID",
    !secretAccessKey && "R2_SECRET_ACCESS_KEY",
    !bucket && "R2_BUCKET",
    !publicBaseUrl && options.apply && !options.noPurge && "NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL",
  ].filter(Boolean);

  const rootPublicDir = path.resolve(process.cwd(), "public");
  const libraryDir = path.join(rootPublicDir, "library");

  // Fast pre-push check mode: uses local .git/.library-sync-stamp when unchanged.
  if (options.check && !options.apply) {
    const localMetas: LocalFileMeta[] = [];
    const skippedFiles: string[] = [];
    await walkLocalMeta(rootPublicDir, libraryDir, options.prefix, localMetas, skippedFiles);
    if (localMetas.length === 0) {
      return;
    }

    const stamp = await readStamp(bucket);
    if (stamp && options.prefix === "library/") {
      const dirtyMetas = localMetas.filter((meta) => {
        const prev = stamp.files[meta.key];
        return !prev || prev.size !== meta.size || prev.mtimeMs !== meta.mtimeMs;
      });
      if (dirtyMetas.length === 0) {
        console.log(
          `[library:sync] check ok (${localMetas.length} local files match last R2 sync).`,
        );
        return;
      }

      if (missing.length > 0) {
        console.warn(
          `[library:sync] ${dirtyMetas.length} local file(s) changed under public/library/, but R2 credentials are not set; skipping remote check.`,
        );
        return;
      }

      const client = new S3Client({
        region: "auto",
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
      });

      const unsynced: Array<{ key: string; reason: "new" | "changed" }> = [];
      if (dirtyMetas.length <= HEAD_CHECK_LIMIT) {
        await Promise.all(
          dirtyMetas.map(async (meta) => {
            const [remote, md5] = await Promise.all([
              headRemoteObject(client, bucket, meta.key),
              computeMd5(meta.filePath),
            ]);
            if (!remote) {
              unsynced.push({ key: meta.key, reason: "new" });
            } else if (remote.etag !== md5 || remote.size !== meta.size) {
              unsynced.push({ key: meta.key, reason: "changed" });
            }
          }),
        );
      } else {
        const [dirtyFiles, remoteObjects] = await Promise.all([
          attachMd5(dirtyMetas),
          listRemoteObjects(client, bucket, options.prefix),
        ]);
        for (const file of dirtyFiles) {
          const remote = remoteObjects.get(file.key);
          if (!remote) unsynced.push({ key: file.key, reason: "new" });
          else if (remote.etag !== file.md5 || remote.size !== file.size) {
            unsynced.push({ key: file.key, reason: "changed" });
          }
        }
      }

      if (unsynced.length === 0) {
        await writeStamp(bucket, localMetas, options.prefix, stamp);
        console.log(
          `[library:sync] check ok (verified ${dirtyMetas.length} modified file(s) against R2).`,
        );
        return;
      }

      unsynced.sort((a, b) => a.key.localeCompare(b.key));
      console.error(
        `[library:sync] Found ${unsynced.length} unsynced file(s) in public/library/ not yet uploaded to R2:`,
      );
      for (const item of unsynced.slice(0, 15)) {
        console.error(`  ${item.reason === "new" ? "+" : "~"} ${item.key}`);
      }
      if (unsynced.length > 15) {
        console.error(`  ... and ${unsynced.length - 15} more`);
      }
      console.error(
        "\nRun `pnpm library:sync -- --apply` first, or bypass with `SKIP_LIBRARY_SYNC_CHECK=1 git push`.",
      );
      process.exitCode = 1;
      return;
    }

    // No stamp yet (or custom prefix): if no credentials, warn and don't block.
    if (missing.length > 0) {
      console.warn(
        `[library:sync] R2 credentials not set (${missing.join(", ")}); skipping pre-push check.`,
      );
      return;
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  console.log(
    `[library:sync] mode=${options.apply ? "APPLY" : options.check ? "CHECK" : "DRY-RUN"} bucket=${bucket} prefix=${options.prefix} concurrency=${options.concurrency}`,
  );

  const localMetas: LocalFileMeta[] = [];
  const skippedFiles: string[] = [];
  await walkLocalMeta(rootPublicDir, libraryDir, options.prefix, localMetas, skippedFiles);
  localMetas.sort((a, b) => a.key.localeCompare(b.key));
  const localFiles = await attachMd5(localMetas);

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  const remoteObjects = await listRemoteObjects(client, bucket, options.prefix);

  const toCreate: LocalFile[] = [];
  const toOverwrite: LocalFile[] = [];
  let unchangedCount = 0;

  const localKeySet = new Set<string>();
  for (const file of localFiles) {
    localKeySet.add(file.key);
    const remote = remoteObjects.get(file.key);
    if (!remote) {
      toCreate.push(file);
    } else if (remote.etag !== file.md5 || remote.size !== file.size) {
      toOverwrite.push(file);
    } else {
      unchangedCount++;
    }
  }

  const extraRemote: string[] = [];
  for (const key of remoteObjects.keys()) {
    if (!localKeySet.has(key)) extraRemote.push(key);
  }
  extraRemote.sort();

  const uploadQueue = [...toCreate, ...toOverwrite];
  const uploadBytes = uploadQueue.reduce((sum, file) => sum + file.size, 0);

  if (options.check && !options.apply) {
    if (uploadQueue.length === 0) {
      await writeStamp(bucket, localMetas, options.prefix, await readStamp(bucket));
      console.log(`[library:sync] check ok (${localFiles.length} files synced with R2).`);
      return;
    }
    console.error(
      `[library:sync] Found ${uploadQueue.length} unsynced file(s) in public/library/ (${formatBytes(uploadBytes)}):`,
    );
    for (const file of uploadQueue.slice(0, 15)) {
      console.error(`  + ${file.key}`);
    }
    if (uploadQueue.length > 15) {
      console.error(`  ... and ${uploadQueue.length - 15} more`);
    }
    console.error(
      "\nRun `pnpm library:sync -- --apply` first, or bypass with `SKIP_LIBRARY_SYNC_CHECK=1 git push`.",
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    [
      `[library:sync] local=${localFiles.length} remote=${remoteObjects.size} unchanged=${unchangedCount}`,
      `  new:       ${toCreate.length}`,
      `  changed:   ${toOverwrite.length}`,
      `  to upload: ${uploadQueue.length} (${formatBytes(uploadBytes)})`,
      `  remote-only: ${extraRemote.length}${options.deleteExtra ? " (marked for delete)" : " (kept unless --delete)"}`,
      skippedFiles.length > 0 ? `  skipped unsupported: ${skippedFiles.length}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  const sampleLimit = 20;
  if (toCreate.length > 0 && !options.apply) {
    console.log(
      `  sample new:\n${toCreate
        .slice(0, sampleLimit)
        .map((f) => `    + ${f.key} (${formatBytes(f.size)})`)
        .join("\n")}${toCreate.length > sampleLimit ? `\n    ... and ${toCreate.length - sampleLimit} more` : ""}`,
    );
  }
  if (toOverwrite.length > 0) {
    console.log(
      `  changed:\n${toOverwrite
        .slice(0, sampleLimit)
        .map((f) => `    ~ ${f.key} (${formatBytes(f.size)})`)
        .join("\n")}${toOverwrite.length > sampleLimit ? `\n    ... and ${toOverwrite.length - sampleLimit} more` : ""}`,
    );
  }
  if (extraRemote.length > 0) {
    console.log(
      `  remote-only:\n${extraRemote
        .slice(0, sampleLimit)
        .map((k) => `    - ${k}`)
        .join("\n")}${extraRemote.length > sampleLimit ? `\n    ... and ${extraRemote.length - sampleLimit} more` : ""}`,
    );
  }

  if (!options.apply) {
    console.log("[library:sync] Dry-run complete. Re-run with --apply to upload.");
    return;
  }

  // Upload queue with bounded concurrency.
  let nextIndex = 0;
  let completed = 0;
  let uploadedBytes = 0;
  const failures: Array<{ key: string; error: string }> = [];
  const startedAt = Date.now();

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= uploadQueue.length) return;
      const file = uploadQueue[idx];
      try {
        await uploadWithRetry(client, bucket, file);
        completed++;
        uploadedBytes += file.size;
        if (completed % 100 === 0 || completed === uploadQueue.length) {
          const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
          console.log(
            `[library:sync] uploaded ${completed}/${uploadQueue.length} (${formatBytes(uploadedBytes)}, ${elapsedSec.toFixed(1)}s)`,
          );
        }
      } catch (error) {
        failures.push({
          key: file.key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  if (uploadQueue.length > 0) {
    await Promise.all(
      Array.from({ length: Math.min(options.concurrency, uploadQueue.length) }, () => worker()),
    );
  }

  let deletedKeys: string[] = [];
  if (options.deleteExtra && extraRemote.length > 0) {
    for (let i = 0; i < extraRemote.length; i += DELETE_BATCH_SIZE) {
      const batch = extraRemote.slice(i, i + DELETE_BATCH_SIZE);
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      deletedKeys = deletedKeys.concat(batch);
    }
    console.log(`[library:sync] deleted ${deletedKeys.length} remote-only objects.`);
  }

  // Auto-purge Cloudflare CDN cache for overwritten or deleted keys.
  const failedSet = new Set(failures.map((f) => f.key));
  const keysToPurge = [
    ...toOverwrite.map((f) => f.key).filter((k) => !failedSet.has(k)),
    ...deletedKeys,
  ];

  if (keysToPurge.length > 0 && !options.noPurge) {
    const zoneId = (process.env.CLOUDFLARE_ZONE_ID || "").trim();
    const purgeToken = (process.env.CLOUDFLARE_PURGE_API_TOKEN || "").trim();
    if (zoneId && purgeToken) {
      const urls = keysToPurge.map((key) => `${publicBaseUrl}/${key}`);
      const purged = await purgeCloudflareUrls(zoneId, purgeToken, urls);
      console.log(`[library:sync] purged ${purged} URLs from Cloudflare cache.`);
    } else {
      console.warn(
        `[library:sync] skipped cache purge for ${keysToPurge.length} overwritten/deleted URLs (set CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_API_TOKEN to auto-purge).`,
      );
    }
  }

  if (failures.length > 0) {
    console.error(`[library:sync] ${failures.length} upload(s) failed:`);
    for (const f of failures.slice(0, 20)) {
      console.error(`  ! ${f.key}: ${f.error}`);
    }
    process.exitCode = 1;
    return;
  }

  await writeStamp(bucket, localMetas, options.prefix, await readStamp(bucket));
  console.log("[library:sync] Done.");
}

main().catch((error) => {
  console.error("[library:sync] Fatal:", error instanceof Error ? error.message : error);
  process.exit(1);
});
