import { GenerationProviderError } from "./generation-error";
import type { StoryInput, StoryPage } from "@/types";
import { MAX_STORY_PAGE_COUNT } from "@/lib/story-page-count";

export type StoryDraft = {
  totalPages?: number;
  coverTitle?: string;
  pages: Pick<StoryPage, "page" | "zhText" | "enText">[];
  revising?: boolean;
};
export type PublishDraft = (draft: StoryDraft) => Promise<void>;

// Both upstream chat completions and the browser subscription are SSE.
// A UTF-8 character, a CRLF or even "data:" may straddle packets.
export async function* readDataEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = done ? "" : blocks.pop()!;
      for (const block of blocks) {
        const data = block.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trimStart()).join("\n");
        if (data) yield data;
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

// Parse a closed prefix only at the title and page boundaries. Never forward
// raw model output, reasoning, visual direction or a half-written sentence.
export function createDraftReader(language: StoryInput["language"]) {
  let raw = "", inString = false, escaped = false, depth = 0, start = -1;
  let published = -1;
  return (chunk: string): StoryDraft | undefined => {
    let next: StoryDraft | undefined;
    const offset = raw.length;
    raw += chunk;
    for (let i = offset; i < raw.length; i++) {
      const ch = raw[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (start < 0 && ch !== "{") continue;
      if (start < 0) start = i;
      if (ch === "{" || ch === "[") depth++;
      if (ch === "}" || ch === "]") depth--;
      const titleBoundary = ch === "," && depth === 1 && published < 0;
      if (!titleBoundary && !(ch === "}" && depth === 2)) continue;
      try {
        const prefix = titleBoundary ? raw.slice(start, i) + "}" : raw.slice(start, i + 1) + "]}";
        const value = JSON.parse(prefix);
        const coverTitle = typeof value.coverTitle === "string" ? value.coverTitle.trim().slice(0, 120) : undefined;
        const pages: StoryDraft["pages"] = [];
        for (const item of (value.pages ?? []).slice(0, MAX_STORY_PAGE_COUNT)) {
          const zhText = language === "en" ? "" : item.zhText?.trim();
          const enText = language === "zh" ? "" : item.enText?.trim();
          if (item.page !== pages.length + 1 || (language !== "en" && !zhText) ||
              (language !== "zh" && !enText) || zhText.length > 2000 || enText.length > 2000) break;
          pages.push({ page: item.page, zhText, enText });
        }
        if ((pages.length || coverTitle) && pages.length > published) {
          published = pages.length;
          next = { coverTitle, pages };
        }
      } catch { /* Final validation handles malformed or out-of-order output. */ }
    }
    return next;
  };
}

export async function readChatStory(body: ReadableStream<Uint8Array>, onDelta: (chunk: string) => void) {
  let content = "";
  for await (const event of readDataEvents(body)) {
    if (event.trim() === "[DONE]") break;
    const data = JSON.parse(event);
    if (data.error) {
      const code = String(data.error.code ?? data.error.status ?? data.error.type ?? "");
      throw new GenerationProviderError(/429|rate.limit/i.test(code) ? "rate_limit" : "invalid_response");
    }
    const part = data.choices?.[0]?.delta?.content;
    if (typeof part !== "string" || !part) continue;
    content += part;
    onDelta(part);
  }
  return content;
}
