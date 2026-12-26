import type { GenerateResponse } from "@/types";
import { canTrackGeneration, trackA7sEvent } from "./a7s";
import { GENERATION_METRICS_KEY as key } from "./analytics-consent";
import { summarizeIllustrationProgress } from "./illustration-request-policy";

// Local join keys never go into the A7s properties. Keep a bounded recovery
// window for reloads, illustration retries and late task responses.
type Attempt = { id: string; task: string; story?: string; done?: boolean; started: number };
const ttl = 7 * 86400000;
let memory: Attempt[] = [];
let storageFailed = false;

function read(): Attempt[] {
  if (!storageFailed) {
    try {
      const rows: Attempt[] = JSON.parse(window.localStorage.getItem(key) || "[]");
      memory = rows.filter(row => row && typeof row.id === "string" &&
        /^[a-f0-9]{32}$/.test(row.id) && typeof row.task === "string" &&
        typeof row.started === "number");
    } catch { storageFailed = true; }
  }
  return memory.filter(row => Date.now() - row.started < ttl);
}

function save(rows: Attempt[]) {
  memory = rows.slice(-100);
  if (!storageFailed) {
    try { window.localStorage.setItem(key, JSON.stringify(memory)); }
    catch { storageFailed = true; }
  }
}

function record(event: "story_generate_click" | "story_generated", id: string) {
  trackA7sEvent(event, { generation_id: id, funnel_version: "illustrated_v1" });
}

export function startGenerationClick(intent: { current?: string }): string | undefined {
  if (!canTrackGeneration()) return;
  if (intent.current) return intent.current;
  try {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    intent.current = id;
    record("story_generate_click", id);
    return id;
  } catch { return undefined; }
}

export function bindGenerationTask(task: string, id?: string) {
  if (!id || !canTrackGeneration()) return;
  const rows = read();
  if (!rows.some(row => row.task === task || row.id === id)) {
    save([...rows, { id, task, started: Date.now() }]);
  }
}

export function bindGeneratedStory(task: string, story: string) {
  if (!canTrackGeneration()) return;
  const rows = read();
  const row = rows.find(item => item.task === task);
  if (!row || row.story || rows.some(item => item.story === story)) return;
  row.story = story;
  save(rows);
}

type Preview = Pick<GenerateResponse, "storyId" | "pages" | "totalPages" | "imagesPending">;

export async function trackReadyStory(result: Preview) {
  if (!canTrackGeneration()) return;
  const { storyId, pages, totalPages } = result;
  if (!storyId || result.imagesPending || pages.length !== totalPages ||
      summarizeIllustrationProgress(pages).status !== "ready" ||
      !pages.every((p, i) => p.page === i + 1 && p.imageUrl?.trim())) return;

  function complete() {
    if (!canTrackGeneration()) return;
    const rows = read();
    const row = rows.find(item => item.story === storyId);
    if (!row || row.done) return;
    row.done = true;
    save(rows);
    record("story_generated", row.id);
  }

  // Recheck under the same origin lock when two tabs recover the same book.
  try {
    if (window.navigator?.locks) await window.navigator.locks.request(key, complete);
    else complete();
  } catch { complete(); }
}
