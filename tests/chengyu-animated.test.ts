import { existsSync, readFileSync, statSync } from "node:fs";
import { expect, it } from "vitest";
import moreBooks from "../content-drafts/chengyu/chengyu-106-110.json";
import books from "../content-drafts/chengyu/chengyu-101-105.json";
import { getBook } from "../src/lib/library";
import { getLibraryBookAudio } from "../src/lib/library-book-audio";

it.each([...books, ...moreBooks])("loads animated pages and three timed tracks for $title", draft => {
  const book = getBook("chengyu", draft.id)!;
  expect(book.comingSoon).toBeFalsy();
  expect(book.pages).toHaveLength(18);
  // Media is stored in R2 and absent in a clean source checkout.
  const localMedia = existsSync("public/library/chengyu/" + draft.id);
  for (const page of book.pages) {
    const path = new URL(page.imageUrl!, "https://local.invalid").pathname;
    if (!localMedia) continue;
    const data = readFileSync("public" + path);
    expect(data.toString("ascii", 8, 12)).toBe("WEBP");
    expect(data.includes("ANMF")).toBe(true);
  }
  const audio = getLibraryBookAudio("chengyu", draft.id, book.pages);
  for (const track of [audio.chineseAudio, audio.englishAudio, audio.bilingualAudio]) {
    expect(track?.pageStarts).toHaveLength(18);
    if (localMedia) expect(statSync("public" + new URL(track!.url, "https://local.invalid").pathname).size).toBeGreaterThan(10000);
  }
});
