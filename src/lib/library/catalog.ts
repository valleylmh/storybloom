import type {
  LibraryBook,
  LibraryBookMetadata,
  LibrarySeries,
  LibrarySubseries,
} from "@/types/library";
import { getLibraryContentId } from "./content-id";
import { bookEnglishTitle } from "./english-titles";
import { resolveLibraryBookMetadata } from "./metadata";

export const SERIES_EN_TITLES: Record<string, string> = {
  chengyu: "Chinese Idiom Stories for Kids",
  yanyu: "Chinese Proverb Stories for Kids",
  shanhaijing: "The Classic of Mountains and Seas",
  xiyouji: "Journey to the West for Kids",
  haoqi: "Science Stories for Curious Kids",
  tangshi: "Tang Poems for Kids",
  sanzijing: "Family & Growing-Up Stories",
  qiche: "Cars & City Transport for Kids",
  richang: "Everyday Stories for Kids",
};

export const SUBSERIES_EN_TITLES: Record<string, string> = {
  sanzijing: "Three-Character Classic",
  "family-relationships": "Family Moments",
  "learning-skills": "Learning New Skills",
};

export function getSeriesEnglishTitle(seriesId: string, fallback: string): string {
  return SERIES_EN_TITLES[seriesId] ?? fallback;
}

export function getSubseriesEnglishTitle(
  subseries?: LibrarySubseries,
): string | undefined {
  if (!subseries) return undefined;
  return SUBSERIES_EN_TITLES[subseries.id] ?? subseries.title;
}

const CJK_PATTERN = /[\u3400-\u9fff]/;

function cleanEnglishSnippet(raw?: string): string | null {
  if (!raw) return null;
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (!normalized || CJK_PATTERN.test(normalized)) return null;
  return normalized;
}

export function getBookEnglishSubtitle(book: LibraryBook): string {
  const candidates = [
    book.poem?.appreciation.en,
    book.moral?.en,
    book.idiomMeaning?.en,
    book.classic?.childExplanation.en,
    book.pages[0]?.enText,
  ];
  for (const candidate of candidates) {
    const clean = cleanEnglishSnippet(candidate);
    if (clean) return clean;
  }
  return "A bilingual picture book for shared reading.";
}

export type LibraryBookSummary = {
  id: string;
  contentId: string;
  seriesId: string;
  seriesTitle: string;
  enSeriesTitle: string;
  seriesAccent: string;
  subseries?: LibrarySubseries;
  enSubseriesTitle?: string;
  title: string;
  enTitle: string;
  subtitle: string;
  enSubtitle: string;
  href: string;
  coverImage?: string;
  episodeNumber?: number;
  comingSoon: boolean;
  metadata: LibraryBookMetadata;
  /** Maintained search corpus; intentionally excludes full page text. */
  searchText: string;
};

export function createLibraryBookSummary(
  series: LibrarySeries,
  book: LibraryBook,
  searchText?: string,
): LibraryBookSummary {
  const coverPage = book.pages[0];
  const coverImage = book.coverImage ?? (coverPage?.imageStatus === "complete" ? coverPage.imageUrl : undefined);
  const metadata = resolveLibraryBookMetadata(book);
  const enTitle = bookEnglishTitle(book);
  const enSubtitle = getBookEnglishSubtitle(book);
  const enSeriesTitle = getSeriesEnglishTitle(series.id, series.title);
  const enSubseriesTitle = getSubseriesEnglishTitle(book.subseries);

  return {
    id: book.id,
    contentId: getLibraryContentId(book),
    seriesId: series.id,
    seriesTitle: series.title,
    enSeriesTitle,
    seriesAccent: series.accent,
    ...(book.subseries ? { subseries: book.subseries } : {}),
    ...(enSubseriesTitle ? { enSubseriesTitle } : {}),
    title: book.title,
    enTitle,
    subtitle: book.subtitle,
    enSubtitle,
    href: `/library/${series.id}/${book.id}`,
    ...(coverImage ? { coverImage } : {}),
    ...(book.episodeNumber ? { episodeNumber: book.episodeNumber } : {}),
    comingSoon: Boolean(book.comingSoon),
    metadata,
    searchText: searchText ?? [
      book.title,
      enTitle,
      book.subtitle,
      enSubtitle,
      series.title,
      enSeriesTitle,
      series.subtitle,
      book.subseries?.title,
      enSubseriesTitle,
      book.question,
      book.origin,
      book.moral?.zh,
      book.moral?.en,
      book.idiomMeaning?.zh,
      book.idiomMeaning?.en,
      book.poem?.dynasty,
      book.poem?.author,
      ...(book.poem?.originalLines ?? []),
      ...(book.poem?.englishLines ?? []),
      book.poem?.appreciation.zh,
      book.poem?.appreciation.en,
      book.classic?.workTitle,
      ...(book.classic?.originalLines ?? []),
      book.classic?.childExplanation.zh,
      book.classic?.childExplanation.en,
      book.parentGuide?.goal,
      ...metadata.tags,
    ]
      .filter(Boolean)
      .join(" "),
  };
}

export function groupLibraryBooksBySubseries(books: LibraryBookSummary[]) {
  const groups = new Map<
    string | undefined,
    {
      subseries?: LibrarySubseries;
      enSubseriesTitle?: string;
      books: LibraryBookSummary[];
    }
  >();
  for (const book of books) {
    const key = book.subseries?.id;
    const group = groups.get(key);
    if (group) {
      group.books.push(book);
    } else {
      groups.set(key, {
        subseries: book.subseries,
        enSubseriesTitle: book.enSubseriesTitle,
        books: [book],
      });
    }
  }
  return Array.from(groups.values());
}
