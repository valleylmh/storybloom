/** Offline publishing job: only curated public book text/audio enters the public bucket. */
import { mkdir, readFile, writeFile, rename, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { resolveNarrationRequest } from "../src/lib/narration-audio-server";
import { synthesizeTokenPlanTtsAudio } from "../src/lib/token-plan-tts-server";
import { validBookAudio } from "../miniprogram/src/core/book-audio";
import { bookAudioHash } from "./lib/miniprogram-book-audio";
import { publishedBookAudio } from "../src/lib/published-book-audio";
import { exportMiniContent, normalizeMediaBase } from "./lib/miniprogram-content";
import { getAllSeries, getSeriesBooks } from "../src/lib/library";
import type { Book, BookAudio } from "../miniprogram/src/core/types";
const require = createRequire(import.meta.url);
createRequire(require.resolve("next/package.json"))("@next/env").loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
// Existing project environments use this name for the Token Plan credential.
process.env.BAILIAN_TOKEN_KEY ||= process.env.DASHSCOPE_TOKEN_KEY;
process.env.TOKEN_PLAN_TTS_TIMEOUT_MS ||= "60000";
const root = path.resolve("miniprogram/book-audio-cache");
const audioBase = "/library-audio/";
const publicOrigin = normalizeMediaBase(process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL || "");
function r2Client() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
    throw new Error("Missing R2 configuration");
  }
  return new S3Client({
    region: "auto",
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
}

async function publishPublicAudio(client: S3Client, asset: BookAudio, file: string) {
  if (!asset.url.startsWith(audioBase) || !/^v1\/[a-f0-9]{64}\/[a-f0-9]{64}\.mp3$/.test(asset.url.slice(audioBase.length))) {
    throw new Error("Invalid public audio key");
  }
  const target = { Bucket: process.env.R2_BUCKET!, Key: asset.url.slice(1) };
  const bytes = await readFile(file);
  const md5 = createHash("md5").update(bytes).digest();
  try {
    await client.send(new PutObjectCommand({
      ...target, Body: bytes, ContentType: "audio/mpeg", ContentMD5: md5.toString("base64"),
      CacheControl: "public, max-age=31536000, immutable", IfNoneMatch: "*",
    }));
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412) throw error;
  }
  const stored = await client.send(new HeadObjectCommand(target));
  if (stored.ContentLength !== bytes.length || stored.ETag !== `"${md5.toString("hex")}"`) {
    throw new Error("R2 audio verification failed");
  }
}
const manifestFile = path.join(root, "manifest.json");
const upload = process.argv.includes("--upload");
const concurrency = Math.max(1, Math.min(8, Number(process.argv.find(a => a.startsWith("--workers="))?.split("=")[1] || 4)));
const limit = Number(process.argv.find(a => a.startsWith("--limit="))?.split("=")[1] || Infinity);
const selectedBooks = process.argv.find(a => a.startsWith("--books="))?.slice("--books=".length).split(",");
const selectedIds = process.argv.find(a => a.startsWith("--qiche-books="))?.slice("--qiche-books=".length).split(",");
const draftIds = process.argv.find(a => a.startsWith("--draft-books="))?.slice("--draft-books=".length).split(",");
const draftSeries = process.argv.find(a => a.startsWith("--draft-series="))?.slice("--draft-series=".length);
const bundledOutput = process.argv.includes("--bundled");
async function main() {
  if (upload && (!publicOrigin || new URL(publicOrigin).origin !== publicOrigin)) throw new Error("Set NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL to your own HTTPS R2 origin");
  if (bundledOutput && upload) throw new Error("Choose bundled output or upload");
  if (draftIds && (!draftSeries || !/^[a-z0-9-]+$/.test(draftSeries))) throw new Error("Invalid draft series");
  if (draftSeries && !draftIds) throw new Error("Draft series requires explicit book IDs");
  if (selectedIds && draftIds) throw new Error("Choose one draft selector");
  if (bundledOutput && !draftIds && !selectedIds) throw new Error("Bundled output requires explicit drafts");
  const targetDraftSeries = draftIds ? draftSeries! : "qiche";
  let all: Record<string, Book>;
  if (selectedIds || draftIds) {
    all = {};
    for (const id of (draftIds ?? selectedIds!)) {
      if (!/^[a-z0-9-]+$/.test(id)) throw new Error("Invalid book ID");
      const { book } = JSON.parse(await readFile(path.resolve("content-drafts", targetDraftSeries, `${id}.json`), "utf8"));
      if (book.id !== id || book.seriesId !== targetDraftSeries || !book.pages?.length) throw new Error("Invalid book draft");
      const key = `${targetDraftSeries}/${id}`;
      all[key] = { id: key, title: book.title, guide: [], pages: book.pages.map((p: { zhText: string; enText: string }) => {
        if (!p.zhText?.trim()) throw new Error("Missing Chinese text");
        return { zh: p.zhText, en: p.enText, image: "", audio: { zh: "", en: "" } };
      }) };
    }
  } else {
    // Always use current published text, never an older generated mini-program bundle.
    all = exportMiniContent(getAllSeries(), getSeriesBooks, "").books;
    if (selectedBooks) {
      for (const id of selectedBooks) if (!all[id]) throw new Error(`Unknown published book: ${id}`);
      all = Object.fromEntries(selectedBooks.map(id => [id, all[id]]));
    }
  }
  await mkdir(root, { recursive: true });
  const client = upload ? r2Client() : undefined;
  const publicManifestFile = path.resolve("miniprogram/chinese-audio-manifest.json");
  const publicManifest: Record<string, BookAudio> = JSON.parse(await readFile(publicManifestFile, "utf8"));
  let cachedManifest: Record<string, BookAudio> = {};
  try { cachedManifest = JSON.parse(await readFile(manifestFile, "utf8")); } catch { /* First run. */ }
  const manifest: Record<string, BookAudio> = { ...cachedManifest, ...publicManifest };
  const local: Record<string, BookAudio> = {};
  for (const file of ["content-drafts/chengyu/chengyu-51-60-audio.json", "content-drafts/chengyu/chengyu-61-65-audio.json", "content-drafts/qiche/local-audio.json"]) {
    Object.assign(local, JSON.parse(await readFile(file, "utf8")));
  }
  const bundledManifestFile = path.resolve("content-drafts", targetDraftSeries, "local-audio.json");
  let bundledManifest: Record<string, BookAudio> = {};
  if (bundledOutput || draftIds) {
    try { bundledManifest = JSON.parse(await readFile(bundledManifestFile, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    Object.assign(local, bundledManifest);
  }
  const verifyRemote = async (asset: BookAudio, bytes?: number) => {
    const check = await fetch(publicOrigin + asset.url, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(30000) });
    const size = Number(check.headers.get("content-length"));
    if (!check.ok || !check.headers.get("content-type")?.startsWith("audio/") || size <= 0 || (bytes !== undefined && size !== bytes)) throw new Error("Public audio verification failed");
  };
  // Serialize checkpoint writes so parallel workers cannot overwrite newer progress.
  let checkpoint = Promise.resolve();
  const save = (id: string, asset: BookAudio) => {
    manifest[id] = asset;
    publicManifest[id] = asset;
    checkpoint = checkpoint.then(async () => {
      for (const [file, data] of [[manifestFile, manifest], [publicManifestFile, publicManifest]] as const) {
        await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2) + "\n");
        await rename(`${file}.tmp`, file);
      }
    });
    return checkpoint;
  };
  const saveBundled = (id: string, asset: BookAudio) => {
    bundledManifest[id] = asset;
    checkpoint = checkpoint.then(async () => {
      await writeFile(`${bundledManifestFile}.tmp`, JSON.stringify(bundledManifest, null, 2) + "\n");
      await rename(`${bundledManifestFile}.tmp`, bundledManifestFile);
    });
    return checkpoint;
  };
  const books = Object.values(all).slice(0, limit);
  let cursor = 0, completed = 0;
  const failures: string[] = [];
  async function worker() {
    while (cursor < books.length) {
      const book = books[cursor++];
      try {
        const contentHash = bookAudioHash(book);
        if (!bundledOutput && publishedBookAudio(publicManifest[book.id], contentHash, book.pages.length, publicOrigin || "https://local.invalid")) {
          if (upload) await verifyRemote(publicManifest[book.id]);
          completed++;
          console.log(JSON.stringify({ completed, total: books.length, book: book.id, status: "reused-public" }));
          continue;
        }
        let asset: BookAudio, mp3: string;
        const bundled = local[book.id];
        if (bundled?.contentHash === contentHash && bundled.url === `/library/${book.id}/zh-${contentHash.slice(0, 16)}.mp3` &&
            validBookAudio({ ...bundled, url: `https://local.invalid${bundled.url}` }, book.pages.length)) {
          mp3 = path.resolve(`public${bundled.url}`);
          const bytes = await readFile(mp3);
          const decoded = execFileSync("ffmpeg", ["-v", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "24000", "pipe:1"], { maxBuffer: 64 * 1024 * 1024 });
          if (Math.abs(decoded.length / 48000 - bundled.duration) > 0.05) throw new Error("Bundled duration drift");
          const fileHash = createHash("sha256").update(bytes).digest("hex");
          asset = bundledOutput ? bundled : { ...bundled, url: `${audioBase}v1/${contentHash}/${fileHash}.mp3` };
        } else {
          const chunks: Buffer[] = [], pageStarts: number[] = [];
          let samples = 0;
          for (const page of book.pages) {
            const request = await resolveNarrationRequest({ text: page.zh, mode: "zh", model: "qwen-audio-3.0-tts-plus", voice: "longanlingxin" });
            const pcmFile = path.join(root, `${request.cacheKey}.pcm`);
            let pcm: Buffer;
            try { pcm = await readFile(pcmFile); if (!pcm.length || pcm.length % 2) throw new Error("invalid PCM"); }
            catch {
              // Explicit provider: never silently substitute Edge for this publishing job.
              let generated: Awaited<ReturnType<typeof synthesizeTokenPlanTtsAudio>> | undefined;
              for (let attempt = 0; attempt < 3; attempt++) {
                try {
                  generated = await synthesizeTokenPlanTtsAudio({ text: request.text, model: request.model, voice: request.voice });
                  break;
                } catch (error) {
                  if (attempt === 2) throw error;
                  await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 1500));
                }
              }
              if (!generated) throw new Error("Bailian generation failed");
              const bytes = generated.bytes;
              const source = path.join(root, `${request.cacheKey}.source.mp3`);
              await writeFile(source, bytes);
              execFileSync("ffmpeg", ["-v", "error", "-y", "-i", source, "-ac", "1", "-ar", "24000", "-f", "s16le", pcmFile], { stdio: "pipe" });
              pcm = await readFile(pcmFile);
            }
            pageStarts.push(samples / 24000);
            samples += pcm.length / 2; chunks.push(pcm);
            console.log(JSON.stringify({ book: book.id, page: pageStarts.length, pages: book.pages.length, status: "page-ready", model: request.model }));
          }
          const combined = Buffer.concat(chunks);
          const audioHash = createHash("sha256").update(combined).digest("hex");
          const raw = path.join(root, `${audioHash}.pcm`);
          mp3 = path.join(root, `${audioHash}.mp3`);
          await writeFile(raw, combined);
          execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", raw, "-c:a", "libmp3lame", "-b:a", "48k", mp3], { stdio: "pipe" });
          const duration = samples / 24000;
          const decoded = execFileSync("ffmpeg", ["-v", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "24000", "pipe:1"], { maxBuffer: 64 * 1024 * 1024 });
          if (Math.abs(decoded.length / 48000 - duration) > 0.05) throw new Error("Encoded duration drift");
          const object = `v1/${contentHash}/${audioHash}.mp3`;
          asset = { url: bundledOutput ? `/library/${book.id}/zh-${contentHash.slice(0, 16)}.mp3` : audioBase + object, pageStarts, duration, contentHash };
        }
        if (bundledOutput) {
          if (!validBookAudio({ ...asset, url: `https://local.invalid${asset.url}` }, book.pages.length)) throw new Error("Invalid bundled asset");
          const destination = path.resolve(`public${asset.url}`);
          await mkdir(path.dirname(destination), { recursive: true });
          if (mp3 !== destination) await writeFile(destination, await readFile(mp3));
          await saveBundled(book.id, asset);
          completed++;
          console.log(JSON.stringify({ completed, total: books.length, book: book.id, seconds: Math.round(asset.duration), bundled: true }));
          continue;
        }
        if (!publishedBookAudio(asset, contentHash, book.pages.length, publicOrigin || "https://local.invalid")) throw new Error("Invalid published asset");
        if (client) {
          await publishPublicAudio(client, asset, mp3);
          await verifyRemote(asset, (await stat(mp3)).size);
          await save(book.id, asset);
        }
        completed++;
        console.log(JSON.stringify({ completed, total: books.length, book: book.id, seconds: Math.round(asset.duration), uploaded: upload }));
      } catch (error) {
        failures.push(book.id);
        const message = error instanceof Error ? error.message : "";
        const safeCode = message.match(/Token Plan TTS 请求失败：(\w[\w.:-]*|HTTP \d+)/)?.[0];
        console.error(`Failed: ${book.id}; ${safeCode || "generation or verification failed"}; cached pages retained for retry`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  await checkpoint;
  console.log(JSON.stringify({ completed, total: books.length, failures }));
  if (failures.length) process.exitCode = 1;
}
main().catch(() => { console.error("Book audio preparation failed; credentials and signed URLs omitted."); process.exitCode = 1; });
