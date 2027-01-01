import { z } from "zod";

export const englishTitleSchema = z.string().trim().min(1).max(180)
  .regex(/[A-Za-z]/, "English title needs a Latin letter")
  .refine(title => !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Cc}]/u.test(title),
    "Expected a single English title without CJK characters");
export const englishSlugSchema = z.string().max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const entrySchema = z.object({title: englishTitleSchema, slug: englishSlugSchema}).strict();
export type EnglishMap = Record<string, z.infer<typeof entrySchema>>;

export function englishSlug(title: string, reserved: ReadonlySet<string> = new Set()) {
  const base = englishTitleSchema.parse(title).normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/['’]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-").slice(0, 88).replace(/^-+|-+$/g, "");
  let slug = englishSlugSchema.parse(base);
  for (let n = 2; reserved.has(slug); n++) slug = base + "-" + n;
  return englishSlugSchema.parse(slug);
}

export type BookIdentity = {
  seriesId: string;
  id: string;
  englishTitle?: string;
  englishSlug?: string;
};

export function reservedSlugs(entries: EnglishMap, seriesId: string) {
  return new Set(Object.entries(entries)
    .filter(([key]) => key.startsWith(seriesId + "/"))
    .flatMap(([key, entry]) => [entry.slug, key.split("/")[1]]));
}

// Only published books enter the client and middleware index. No model calls here.
export function compileEnglishIndex(books: BookIdentity[], curated: EnglishMap, saved: EnglishMap) {
  const generated: EnglishMap = {};
  const issues: string[] = [];
  const keys = new Set(books.map(b => b.seriesId + "/" + b.id));
  const owners = new Map<string, string>();
  const seen = new Set<string>();
  for (const key of Object.keys(saved)) {
    if (!keys.has(key)) issues.push(key + " has a stale generated mapping");
  }
  for (const key of Object.keys(curated)) {
    if (!keys.has(key)) issues.push(key + " has a stale curated mapping");
    if (saved[key]) issues.push(key + " is present in both indexes");
  }
  for (const book of books) {
    const key = book.seriesId + "/" + book.id;
    if (seen.has(key)) issues.push(key + " duplicate book ID");
    seen.add(key);
    const existing = curated[key] ?? saved[key];
    const inline = book.englishTitle !== undefined || book.englishSlug !== undefined;
    const entry = inline ? {title:book.englishTitle, slug:book.englishSlug} : existing;
    const checked = entrySchema.safeParse(entry);
    if (!checked.success || checked.data.title !== entry?.title) {
      issues.push(key + " missing or invalid englishTitle / englishSlug");
      continue;
    }
    const {slug} = checked.data;
    if (existing && existing.slug !== slug) issues.push(key + " would change a published URL");
    if (curated[key] && curated[key].title !== checked.data.title) issues.push(key + " conflicts with curated title");
    const path = book.seriesId + "/" + slug;
    if (owners.has(path)) issues.push(key + " shares a URL with " + owners.get(path));
    if (path !== key && keys.has(path)) issues.push(key + " shadows the old URL of " + path);
    owners.set(path, key);
    if (!curated[key]) generated[key] = checked.data;
  }
  if (issues.length) throw new Error(issues.join("\n") + "\nCheck book metadata or run pnpm library:english.");
  return generated;
}
