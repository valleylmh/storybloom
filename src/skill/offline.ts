import { normalizeEdition, type Edition } from "@/lib/story-edition";
import { renderAlbumPdf } from "@/lib/story-edition-canvas";

export type Tracks = Partial<Record<"zh" | "en", string>>;
type Page = { audio?: Tracks; zh: string; en: string; image: string };
export type LocalBook = Page & { pages: Page[]; edition?: Partial<Edition> };

export function toAlbum(input: LocalBook) {
  if (input.pages.length < 1 || input.pages.length > 20) throw Error("需要 1–20 页正文 / Expected 1–20 story pages");
  const edition = normalizeEdition(input.edition, "", input.pages.length);
  const pages = input.pages.map((p, i) => ({
    page: i+1, zhText: p.zh, enText: p.en, illustrationPrompt: "",
    imageStatus: "complete" as const, imageUrl: p.image,
  }));
  return {
    tracks: [input,...input.pages].map(page => page.audio ?? {}),
    coverTitle: input.zh, englishTitle: input.en, edition, pages,
    coverImageUrl: input.image === pages[edition.cover-1].imageUrl ? undefined : input.image,
  };
}

export function makeReader(album: ReturnType<typeof toAlbum>, css: string, script: string) {
  const data = JSON.stringify(album).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>StoryBloom</title><style>${css}</style></head><body><div id="root"></div>
<script type="application/json" id="book">${data}</script>
<script>${script.replace(/<\/script/gi,"<\\/script")}</script></body></html>`;
}

export { fontOptions } from "@/lib/story-edition";
export { renderAlbumPdf };
export { planSkillVideoTimeline, createSkillVideoRenderer } from "./video";
