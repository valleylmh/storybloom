/**
 * Resumable local batch generator for pre-generated English (`en`) and
 * Bilingual (`zh-en`) whole-book MP3 audio covering the top featured StoryBloom
 * library books.
 *
 * Output assets:
 *   - MP3:      public/library/<assetSeriesId>/<bookId>/<mode>-<hash16>.mp3
 *               (automatically picked up by `scripts/sync-library-to-r2.ts`)
 *   - Manifest: content-drafts/multilang-audio-manifest.json
 *               (loaded by `src/lib/library-book-audio.ts`)
 *   - Cache:    .storybloom-cache/multilang-audio-pages/<segmentKey>.pcm
 *               (per-segment PCM cache for crash resume & en/zh-en reuse)
 *
 * Usage:
 *   npx tsx scripts/generate-featured-multilang-audio.ts --dry-run
 *   npx tsx scripts/generate-featured-multilang-audio.ts --limit=40 --mode=all --provider=bailian
 *   npx tsx scripts/generate-featured-multilang-audio.ts --limit=40 --mode=en --provider=edge
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { validBookAudio } from "../miniprogram/src/core/book-audio";
import { synthesizeEdgeTtsAudio } from "../src/lib/edge-tts-server";
import {
  computeLibraryBookAudioHash,
  expectedLocalLibraryAudioPath,
  MULTILANG_AUDIO_MANIFEST_RELATIVE_PATH,
  type LibraryMultilangAudioManifest,
  type LibraryMultilangAudioManifestEntry,
  type MultilangWholeBookMode,
} from "../src/lib/library-book-audio";
import {
  DEFAULT_FEATURED_AUDIO_LIMIT,
  getFeaturedAudioBooks,
  type FeaturedAudioBookEntry,
} from "../src/lib/library/featured-audio-books";
import {
  hasTokenPlanTtsConfig,
  synthesizeTokenPlanTtsAudio,
} from "../src/lib/token-plan-tts-server";

const require = createRequire(import.meta.url);
createRequire(require.resolve("next/package.json"))("@next/env").loadEnvConfig(
  process.cwd(),
  true,
  { info() {}, error() {} },
);

process.env.BAILIAN_TOKEN_KEY ||= process.env.DASHSCOPE_TOKEN_KEY;
process.env.TOKEN_PLAN_TTS_TIMEOUT_MS ||= "60000";

type GeneratorProvider = "bailian" | "edge";
type GeneratorModeOption = "en" | "zh-en" | "all";

interface CliOptions {
  limit: number;
  mode: GeneratorModeOption;
  modes: MultilangWholeBookMode[];
  provider: GeneratorProvider;
  dryRun: boolean;
  force: boolean;
  workers: number;
  seriesIds?: string[];
  bookKeys?: string[];
  help: boolean;
}

interface AudioGenerationTask {
  entry: FeaturedAudioBookEntry;
  mode: MultilangWholeBookMode;
  contentHash: string;
  relativeUrl: string;
  outputFilePath: string;
  skipped: boolean;
  skipReason?: string;
}

const SAMPLE_RATE = 24_000;
const INTER_SEGMENT_PAUSE_BYTES = Math.round(SAMPLE_RATE * 0.35) * 2; // 350ms s16le mono
const INTER_PAGE_PAUSE_BYTES = Math.round(SAMPLE_RATE * 0.3) * 2; // 300ms s16le mono
const BAILIAN_MODEL = "qwen-audio-3.0-tts-plus";
const DEFAULT_BAILIAN_VOICE_ZH = "longanlingxin";
const DEFAULT_BAILIAN_VOICE_EN = "longanlufeng";
const DEFAULT_EDGE_VOICE_ZH = "zh-CN-XiaoxiaoNeural";
const DEFAULT_EDGE_VOICE_EN = "en-US-AnaNeural";

const CACHE_DIR = path.resolve(
  process.cwd(),
  ".storybloom-cache",
  "multilang-audio-pages",
);
const MANIFEST_PATH = path.resolve(
  process.cwd(),
  MULTILANG_AUDIO_MANIFEST_RELATIVE_PATH,
);

function parseArgs(argv: string[]): CliOptions {
  const flags = new Set(argv);
  const getOption = (name: string) => {
    const prefix = `--${name}=`;
    const match = argv.find((arg) => arg.startsWith(prefix));
    return match ? match.slice(prefix.length).trim() : undefined;
  };

  const limitRaw = getOption("limit");
  const parsedLimit = limitRaw ? Number.parseInt(limitRaw, 10) : DEFAULT_FEATURED_AUDIO_LIMIT;
  if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
    throw new Error(`Invalid --limit value: ${limitRaw}`);
  }

  const modeRaw = (getOption("mode") || "all") as GeneratorModeOption;
  if (modeRaw !== "en" && modeRaw !== "zh-en" && modeRaw !== "all") {
    throw new Error(`Invalid --mode value: ${modeRaw}. Expected en | zh-en | all`);
  }
  const modes: MultilangWholeBookMode[] =
    modeRaw === "all" ? ["en", "zh-en"] : [modeRaw];

  const providerRaw = (getOption("provider") || "bailian") as GeneratorProvider;
  if (providerRaw !== "bailian" && providerRaw !== "edge") {
    throw new Error(`Invalid --provider value: ${providerRaw}. Expected bailian | edge`);
  }

  const workersRaw = getOption("workers");
  const workers = workersRaw
    ? Math.max(1, Math.min(6, Number.parseInt(workersRaw, 10) || 2))
    : 2;

  const seriesRaw = getOption("series");
  const seriesIds = seriesRaw
    ? seriesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const booksRaw = getOption("books");
  const bookKeys = booksRaw
    ? booksRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  return {
    limit: parsedLimit,
    mode: modeRaw,
    modes,
    provider: providerRaw,
    dryRun: flags.has("--dry-run"),
    force: flags.has("--force"),
    workers,
    seriesIds,
    bookKeys,
    help: flags.has("--help") || flags.has("-h"),
  };
}

function printHelp() {
  console.log(
    [
      "Generate pre-cached English (en) and Bilingual (zh-en) whole-book MP3s for top featured StoryBloom books.",
      "",
      "Flags:",
      `  --limit=N             Number of featured books to select across series (default: ${DEFAULT_FEATURED_AUDIO_LIMIT})`,
      "  --mode=MODE           en | zh-en | all (default: all)",
      "  --provider=PROVIDER   bailian | edge (default: bailian)",
      "  --series=IDS          Optional comma-separated series IDs (e.g. chengyu,xiyouji)",
      "  --books=KEYS          Optional comma-separated content keys (e.g. chengyu/shou-zhu-dai-tu)",
      "  --workers=N           Parallel book workers, 1-6 (default: 2)",
      "  --force               Regenerate even if manifest entry and MP3 already exist",
      "  --dry-run             Show selected books and character estimates without calling TTS",
      "  -h, --help            Show this help text",
    ].join("\n"),
  );
}

function resolveVoice(provider: GeneratorProvider, lang: "zh" | "en"): string {
  if (provider === "bailian") {
    if (lang === "en") {
      return process.env.TOKEN_PLAN_TTS_VOICE_EN?.trim() || DEFAULT_BAILIAN_VOICE_EN;
    }
    return process.env.TOKEN_PLAN_TTS_VOICE_ZH?.trim() || DEFAULT_BAILIAN_VOICE_ZH;
  }
  if (lang === "en") {
    return process.env.EDGE_TTS_VOICE_EN?.trim() || DEFAULT_EDGE_VOICE_EN;
  }
  return process.env.EDGE_TTS_VOICE_ZH?.trim() || DEFAULT_EDGE_VOICE_ZH;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function decodeToPcm(audioPath: string): Buffer {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      audioPath,
      "-f",
      "s16le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      "1",
      "pipe:1",
    ],
    { maxBuffer: 128 * 1024 * 1024, stdio: "pipe" },
  );
}

function isValidPcm(pcm: Buffer): boolean {
  if (pcm.length < 2400 || pcm.length % 2 !== 0) return false;
  let energy = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    const sample = pcm.readInt16LE(i);
    energy += sample * sample;
  }
  return Math.sqrt(energy / (pcm.length / 2)) > 10;
}

async function loadManifest(): Promise<LibraryMultilangAudioManifest> {
  try {
    const raw = await readFile(MANIFEST_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<LibraryMultilangAudioManifest>;
    return {
      version: 1,
      en: parsed?.en && typeof parsed.en === "object" ? parsed.en : {},
      "zh-en":
        parsed?.["zh-en"] && typeof parsed["zh-en"] === "object"
          ? parsed["zh-en"]
          : {},
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { version: 1, en: {}, "zh-en": {} };
    }
    throw error;
  }
}

async function saveManifestAtomic(manifest: LibraryMultilangAudioManifest) {
  await mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  await writeFile(tmpPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await rename(tmpPath, MANIFEST_PATH);
}

async function hasVerifiedExistingAsset(
  manifest: LibraryMultilangAudioManifest,
  entry: FeaturedAudioBookEntry,
  mode: MultilangWholeBookMode,
  contentHash: string,
  expectedUrl: string,
  outputFilePath: string,
): Promise<boolean> {
  const existing = manifest[mode]?.[entry.assetKey];
  if (!existing || existing.contentHash !== contentHash || existing.url !== expectedUrl) {
    return false;
  }
  if (
    !validBookAudio(
      { ...existing, url: `https://local.invalid${existing.url}` },
      entry.pageCount,
    )
  ) {
    return false;
  }
  if (!existsSync(outputFilePath)) return false;
  const info = await stat(outputFilePath);
  return info.size > 1000;
}

async function synthesizeSegmentPcm(
  text: string,
  lang: "zh" | "en",
  provider: GeneratorProvider,
): Promise<Buffer> {
  const cleanText = text.trim();
  const voice = resolveVoice(provider, lang);
  const model = provider === "bailian" ? BAILIAN_MODEL : "edge-tts";
  const segmentKey = sha256(
    JSON.stringify({ version: 1, provider, model, voice, lang, text: cleanText }),
  );
  const pcmPath = path.join(CACHE_DIR, `${segmentKey}.pcm`);

  try {
    const cached = await readFile(pcmPath);
    if (isValidPcm(cached)) return cached;
  } catch {
    // Cache miss; synthesize below.
  }

  let mp3Bytes: Buffer | undefined;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (provider === "bailian") {
        const result = await synthesizeTokenPlanTtsAudio({
          text: cleanText,
          model: BAILIAN_MODEL,
          voice,
        });
        mp3Bytes = result.bytes;
      } else {
        const result = await synthesizeEdgeTtsAudio({
          text: cleanText,
          voice,
        });
        mp3Bytes = result.bytes;
      }
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }

  if (!mp3Bytes || !mp3Bytes.length) {
    throw new Error(`TTS provider "${provider}" returned empty audio`);
  }

  const sourceMp3Path = path.join(CACHE_DIR, `${segmentKey}.source.mp3`);
  await writeFile(sourceMp3Path, mp3Bytes);
  const pcm = decodeToPcm(sourceMp3Path);
  if (!isValidPcm(pcm)) {
    throw new Error(`Decoded PCM failed silence/validity check (${provider}/${lang})`);
  }
  await writeFile(`${pcmPath}.tmp`, pcm);
  await rename(`${pcmPath}.tmp`, pcmPath);
  return pcm;
}

async function generateBookModeAudio(
  task: AudioGenerationTask,
  provider: GeneratorProvider,
): Promise<LibraryMultilangAudioManifestEntry> {
  const chunks: Buffer[] = [];
  const pageStarts: number[] = [];
  let samples = 0;

  for (const [pageIdx, page] of task.entry.book.pages.entries()) {
    pageStarts.push(samples / SAMPLE_RATE);

    if (task.mode === "en") {
      const enPcm = await synthesizeSegmentPcm(page.enText, "en", provider);
      chunks.push(enPcm);
      samples += enPcm.length / 2;
    } else {
      const zhPcm = await synthesizeSegmentPcm(page.zhText, "zh", provider);
      const enPcm = await synthesizeSegmentPcm(page.enText, "en", provider);
      chunks.push(zhPcm);
      samples += zhPcm.length / 2;
      chunks.push(Buffer.alloc(INTER_SEGMENT_PAUSE_BYTES));
      samples += INTER_SEGMENT_PAUSE_BYTES / 2;
      chunks.push(enPcm);
      samples += enPcm.length / 2;
    }

    if (pageIdx < task.entry.book.pages.length - 1) {
      chunks.push(Buffer.alloc(INTER_PAGE_PAUSE_BYTES));
      samples += INTER_PAGE_PAUSE_BYTES / 2;
    }
  }

  const combinedPcm = Buffer.concat(chunks);
  const rawPcmPath = path.join(CACHE_DIR, `${task.mode}-${task.contentHash}.pcm`);
  await writeFile(rawPcmPath, combinedPcm);

  await mkdir(path.dirname(task.outputFilePath), { recursive: true });
  const tmpMp3Path = `${task.outputFilePath}.tmp`;
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "s16le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      "1",
      "-i",
      rawPcmPath,
      "-c:a",
      "libmp3lame",
      "-b:a",
      "48k",
      "-f",
      "mp3",
      tmpMp3Path,
    ],
    { stdio: "pipe" },
  );

  const duration = samples / SAMPLE_RATE;
  const decoded = decodeToPcm(tmpMp3Path);
  if (!isValidPcm(decoded) || Math.abs(decoded.length / (SAMPLE_RATE * 2) - duration) > 0.08) {
    throw new Error(`Encoded MP3 duration validation failed for ${task.entry.assetKey} (${task.mode})`);
  }

  await rename(tmpMp3Path, task.outputFilePath);

  const voice =
    task.mode === "en"
      ? resolveVoice(provider, "en")
      : `${resolveVoice(provider, "zh")}+${resolveVoice(provider, "en")}`;

  const manifestEntry: LibraryMultilangAudioManifestEntry = {
    url: task.relativeUrl,
    pageStarts,
    duration,
    contentHash: task.contentHash,
    provider,
    model: provider === "bailian" ? BAILIAN_MODEL : "edge-tts",
    voice,
    generatedAt: new Date().toISOString(),
  };

  if (
    !validBookAudio(
      { ...manifestEntry, url: `https://local.invalid${manifestEntry.url}` },
      task.entry.pageCount,
    )
  ) {
    throw new Error(`Generated BookAudio failed validation for ${task.entry.assetKey} (${task.mode})`);
  }

  return manifestEntry;
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function checkFfmpegAvailable() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "pipe" });
  } catch {
    throw new Error("ffmpeg is required for live MP3 assembly but was not found in PATH.");
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  let selected = getFeaturedAudioBooks({
    limit: options.bookKeys?.length ? Number.MAX_SAFE_INTEGER : options.limit,
    seriesIds: options.seriesIds,
  });

  if (options.bookKeys?.length) {
    const requested = new Set(options.bookKeys);
    selected = selected
      .filter((entry) => requested.has(entry.contentKey) || requested.has(entry.assetKey))
      .slice(0, options.limit);
  }

  const manifest = await loadManifest();
  const tasks: AudioGenerationTask[] = [];

  for (const entry of selected) {
    for (const mode of options.modes) {
      const contentHash = computeLibraryBookAudioHash(entry.book.pages, mode);
      const relativeUrl = expectedLocalLibraryAudioPath(
        entry.assetSeriesId,
        entry.bookId,
        mode,
        contentHash,
      );
      const outputFilePath = path.resolve(process.cwd(), "public", relativeUrl.replace(/^\/+/, ""));
      const alreadyExists = options.force
        ? false
        : await hasVerifiedExistingAsset(
            manifest,
            entry,
            mode,
            contentHash,
            relativeUrl,
            outputFilePath,
          );
      tasks.push({
        entry,
        mode,
        contentHash,
        relativeUrl,
        outputFilePath,
        skipped: alreadyExists,
        skipReason: alreadyExists ? "already-generated" : undefined,
      });
    }
  }

  const pendingTasks = tasks.filter((task) => !task.skipped);
  const skippedTasks = tasks.filter((task) => task.skipped);

  const seriesBreakdown = new Map<string, number>();
  for (const entry of selected) {
    seriesBreakdown.set(entry.seriesId, (seriesBreakdown.get(entry.seriesId) ?? 0) + 1);
  }

  const pendingEnChars = pendingTasks
    .filter((task) => task.mode === "en")
    .reduce((sum, task) => sum + task.entry.enChars, 0);
  const pendingBilingualZhChars = pendingTasks
    .filter((task) => task.mode === "zh-en")
    .reduce((sum, task) => sum + task.entry.zhChars, 0);
  const pendingBilingualEnChars = pendingTasks
    .filter((task) => task.mode === "zh-en")
    .reduce((sum, task) => sum + task.entry.enChars, 0);

  // When both `en` and `zh-en` are pending for the same book, English page PCM
  // segments are synthesized once and reused from `.storybloom-cache`.
  const pendingEnKeys = new Set(
    pendingTasks.filter((t) => t.mode === "en").map((t) => t.entry.assetKey),
  );
  const reusedEnCharsInBilingual = pendingTasks
    .filter((t) => t.mode === "zh-en" && pendingEnKeys.has(t.entry.assetKey))
    .reduce((sum, t) => sum + t.entry.enChars, 0);
  const totalGrossChars =
    pendingEnChars + pendingBilingualZhChars + pendingBilingualEnChars;
  const totalUniqueTtsChars = totalGrossChars - reusedEnCharsInBilingual;

  console.log(
    `[multilang-audio] mode=${options.mode} provider=${options.provider} dryRun=${options.dryRun} books=${selected.length} tasks=${tasks.length} (pending=${pendingTasks.length}, skipped=${skippedTasks.length})`,
  );
  console.log(
    `[multilang-audio] series distribution: ${Array.from(seriesBreakdown.entries())
      .map(([seriesId, count]) => `${seriesId}=${count}`)
      .join(", ")}`,
  );
  console.log(
    `[multilang-audio] manifest: ${MULTILANG_AUDIO_MANIFEST_RELATIVE_PATH}`,
  );

  for (const entry of selected) {
    const modeStatuses = options.modes
      .map((mode) => {
        const task = tasks.find(
          (t) => t.entry.contentKey === entry.contentKey && t.mode === mode,
        )!;
        return `${mode}:${task.skipped ? "skip" : "pending"}`;
      })
      .join(" ");
    const tag = entry.homeFeatured
      ? "[home]"
      : entry.featured
        ? "[featured]"
        : "[top]";
    console.log(
      `  ${String(entry.rank).padStart(2, " ")}. ${entry.contentKey} ${tag} "${entry.title}" (${entry.pageCount}p | en=${entry.enChars} zh=${entry.zhChars} | ${modeStatuses})`,
    );
  }

  console.log("");
  console.log("[multilang-audio] Estimated character volume (pending tasks):");
  if (options.modes.includes("en")) {
    console.log(`  en mode:     ${formatNumber(pendingEnChars)} chars (English)`);
  }
  if (options.modes.includes("zh-en")) {
    console.log(
      `  zh-en mode:  ${formatNumber(pendingBilingualZhChars + pendingBilingualEnChars)} chars (${formatNumber(pendingBilingualZhChars)} zh + ${formatNumber(pendingBilingualEnChars)} en)`,
    );
  }
  console.log(`  gross total: ${formatNumber(totalGrossChars)} chars`);
  if (reusedEnCharsInBilingual > 0) {
    console.log(
      `  unique TTS:  ${formatNumber(totalUniqueTtsChars)} chars (saves ${formatNumber(reusedEnCharsInBilingual)} en chars via shared page PCM cache)`,
    );
  }

  if (options.dryRun) {
    console.log("");
    console.log(
      "[multilang-audio] Dry-run complete (no TTS API calls made, no files written).",
    );
    console.log(
      `  Next step to generate: npx tsx scripts/generate-featured-multilang-audio.ts --limit=${options.limit} --mode=${options.mode} --provider=${options.provider}`,
    );
    console.log(
      "  Then sync MP3s to R2:  pnpm library:sync -- --apply",
    );
    return;
  }

  if (pendingTasks.length === 0) {
    console.log("[multilang-audio] All selected assets are already generated and verified.");
    return;
  }

  if (options.provider === "bailian" && !hasTokenPlanTtsConfig()) {
    throw new Error(
      "BAILIAN_TOKEN_KEY or DASHSCOPE_TOKEN_KEY is required when --provider=bailian.",
    );
  }
  checkFfmpegAvailable();
  await mkdir(CACHE_DIR, { recursive: true });

  // Run `en` tasks before `zh-en` tasks so `--mode=all` maximizes English segment PCM reuse.
  const orderedPending = [
    ...pendingTasks.filter((t) => t.mode === "en"),
    ...pendingTasks.filter((t) => t.mode === "zh-en"),
  ];

  let cursor = 0;
  let completed = 0;
  let checkpoint = Promise.resolve();
  const failures: Array<{ key: string; mode: MultilangWholeBookMode; error: string }> = [];

  const recordManifest = (
    mode: MultilangWholeBookMode,
    assetKey: string,
    manifestEntry: LibraryMultilangAudioManifestEntry,
  ) => {
    manifest[mode][assetKey] = manifestEntry;
    checkpoint = checkpoint.then(() => saveManifestAtomic(manifest));
    return checkpoint;
  };

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= orderedPending.length) return;
      const task = orderedPending[idx];
      try {
        const result = await generateBookModeAudio(task, options.provider);
        await recordManifest(task.mode, task.entry.assetKey, result);
        completed += 1;
        console.log(
          JSON.stringify({
            completed,
            total: orderedPending.length,
            book: task.entry.assetKey,
            mode: task.mode,
            seconds: Math.round(result.duration),
            url: result.url,
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ key: task.entry.assetKey, mode: task.mode, error: message });
        console.error(
          `[multilang-audio] FAILED ${task.entry.assetKey} (${task.mode}): ${message}`,
        );
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(options.workers, orderedPending.length) }, () => worker()),
  );
  await checkpoint;

  console.log(
    JSON.stringify({
      completed,
      skipped: skippedTasks.length,
      failed: failures.length,
      manifest: MULTILANG_AUDIO_MANIFEST_RELATIVE_PATH,
    }),
  );
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(
    "[multilang-audio] Fatal:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
