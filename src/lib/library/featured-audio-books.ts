import { getAllSeries, getBook, getPublishedBooks } from "@/lib/library";
import { HOME_FEATURED_LIBRARY_BOOKS } from "@/lib/library/home-featured";
import { resolveLibraryBookMetadata } from "@/lib/library/metadata";
import type { StoryPage } from "@/types";
import type { LibraryBook } from "@/types/library";

export const DEFAULT_FEATURED_AUDIO_LIMIT = 40;

export interface FeaturedAudioBookEntry {
  rank: number;
  /** Canonical library content key (`${seriesId}/${bookId}`). */
  contentKey: string;
  /** Asset/manifest key (`${assetSeriesId}/${bookId}`), matching `public/library/**` and R2. */
  assetKey: string;
  seriesId: string;
  assetSeriesId: string;
  seriesTitle: string;
  bookId: string;
  title: string;
  order: number;
  featured: boolean;
  homeFeatured: boolean;
  pageCount: number;
  zhChars: number;
  enChars: number;
  bilingualChars: number;
  book: LibraryBook;
}

export interface SelectFeaturedAudioBooksOptions {
  limit?: number;
  seriesIds?: string[];
}

export function resolveLibraryAssetSeriesId(
  seriesId: string,
  bookId: string,
): string {
  return seriesId === "yanyu" && getBook("yanyu", bookId) ? "chengyu" : seriesId;
}

export function countMultilangCharacters(pages: StoryPage[]): {
  zhChars: number;
  enChars: number;
  bilingualChars: number;
} {
  let zhChars = 0;
  let enChars = 0;
  for (const page of pages) {
    zhChars += page.zhText.trim().length;
    enChars += page.enText.trim().length;
  }
  return {
    zhChars,
    enChars,
    bilingualChars: zhChars + enChars,
  };
}

function hasBilingualPages(book: LibraryBook): boolean {
  return (
    book.pages.length > 0 &&
    book.pages.every((page) => Boolean(page.zhText?.trim()) && Boolean(page.enText?.trim()))
  );
}

/**
 * Deterministically selects top featured/popular library books balanced across
 * all published series.
 *
 * Strategy:
 * 1. Prioritize homepage featured books first (`HOME_FEATURED_LIBRARY_BOOKS`).
 * 2. Within each series, rank featured books before non-featured books, then by
 *    ascending `order` and `id`.
 * 3. Fill remaining slots round-robin across series (always picking from the
 *    series with the fewest selected books so far, breaking ties by catalog
 *    series order) so every series gets balanced top-book coverage.
 */
export function getFeaturedAudioBooks(
  options: SelectFeaturedAudioBooksOptions = {},
): FeaturedAudioBookEntry[] {
  const rawLimit = options.limit ?? DEFAULT_FEATURED_AUDIO_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(0, Math.floor(rawLimit))
    : DEFAULT_FEATURED_AUDIO_LIMIT;
  if (limit === 0) return [];

  const seriesFilter = options.seriesIds?.length
    ? new Set(options.seriesIds.map((id) => id.trim()).filter(Boolean))
    : null;

  const homeFeaturedRank = new Map<string, number>();
  HOME_FEATURED_LIBRARY_BOOKS.forEach((item, index) => {
    homeFeaturedRank.set(`${item.seriesId}/${item.id}`, index);
  });

  type SeriesBucket = {
    seriesId: string;
    seriesTitle: string;
    candidates: Array<{
      book: LibraryBook;
      contentKey: string;
      featured: boolean;
      homeFeatured: boolean;
    }>;
    cursor: number;
    selectedCount: number;
  };

  const buckets: SeriesBucket[] = [];
  const candidateByContentKey = new Map<
    string,
    { bucket: SeriesBucket; book: LibraryBook; featured: boolean; homeFeatured: boolean }
  >();

  for (const series of getAllSeries()) {
    if (seriesFilter && !seriesFilter.has(series.id)) continue;
    const published = getPublishedBooks(series.id).filter(hasBilingualPages);
    if (!published.length) continue;

    const sorted = published
      .map((book) => {
        const contentKey = `${series.id}/${book.id}`;
        const metadata = resolveLibraryBookMetadata(book);
        const homeRank = homeFeaturedRank.get(contentKey);
        return {
          book,
          contentKey,
          featured: metadata.featured,
          homeFeatured: homeRank !== undefined,
          homeRank: homeRank ?? Number.POSITIVE_INFINITY,
        };
      })
      .sort(
        (a, b) =>
          a.homeRank - b.homeRank ||
          Number(b.featured) - Number(a.featured) ||
          a.book.order - b.book.order ||
          a.book.id.localeCompare(b.book.id),
      );

    const bucket: SeriesBucket = {
      seriesId: series.id,
      seriesTitle: series.title,
      candidates: sorted.map(({ book, contentKey, featured, homeFeatured }) => ({
        book,
        contentKey,
        featured,
        homeFeatured,
      })),
      cursor: 0,
      selectedCount: 0,
    };
    buckets.push(bucket);

    for (const candidate of bucket.candidates) {
      candidateByContentKey.set(candidate.contentKey, {
        bucket,
        book: candidate.book,
        featured: candidate.featured,
        homeFeatured: candidate.homeFeatured,
      });
    }
  }

  if (!buckets.length) return [];

  const pickedKeys = new Set<string>();
  const results: FeaturedAudioBookEntry[] = [];

  const pushEntry = (
    bucket: SeriesBucket,
    candidate: {
      book: LibraryBook;
      contentKey: string;
      featured: boolean;
      homeFeatured: boolean;
    },
  ) => {
    const assetSeriesId = resolveLibraryAssetSeriesId(
      bucket.seriesId,
      candidate.book.id,
    );
    const counts = countMultilangCharacters(candidate.book.pages);
    pickedKeys.add(candidate.contentKey);
    bucket.selectedCount += 1;
    results.push({
      rank: results.length + 1,
      contentKey: candidate.contentKey,
      assetKey: `${assetSeriesId}/${candidate.book.id}`,
      seriesId: bucket.seriesId,
      assetSeriesId,
      seriesTitle: bucket.seriesTitle,
      bookId: candidate.book.id,
      title: candidate.book.title,
      order: candidate.book.order,
      featured: candidate.featured,
      homeFeatured: candidate.homeFeatured,
      pageCount: candidate.book.pages.length,
      zhChars: counts.zhChars,
      enChars: counts.enChars,
      bilingualChars: counts.bilingualChars,
      book: candidate.book,
    });
  };

  // Phase 1: Seed with homepage featured books in exact homepage order.
  for (const homeBook of HOME_FEATURED_LIBRARY_BOOKS) {
    if (results.length >= limit) break;
    const key = `${homeBook.seriesId}/${homeBook.id}`;
    const found = candidateByContentKey.get(key);
    if (!found || pickedKeys.has(key)) continue;
    pushEntry(found.bucket, {
      book: found.book,
      contentKey: key,
      featured: found.featured,
      homeFeatured: found.homeFeatured,
    });
  }

  // Phase 2: Balanced round-robin across series, picking from the series with
  // the fewest selected books so far (tie-broken by catalog order).
  while (results.length < limit) {
    let chosenBucket: SeriesBucket | null = null;
    for (const bucket of buckets) {
      while (
        bucket.cursor < bucket.candidates.length &&
        pickedKeys.has(bucket.candidates[bucket.cursor].contentKey)
      ) {
        bucket.cursor += 1;
      }
      if (bucket.cursor >= bucket.candidates.length) continue;
      if (
        !chosenBucket ||
        bucket.selectedCount < chosenBucket.selectedCount
      ) {
        chosenBucket = bucket;
      }
    }
    if (!chosenBucket) break;
    const nextCandidate = chosenBucket.candidates[chosenBucket.cursor];
    chosenBucket.cursor += 1;
    pushEntry(chosenBucket, nextCandidate);
  }

  return results;
}

export function isFeaturedAudioBook(
  seriesId: string,
  bookId: string,
  limit = DEFAULT_FEATURED_AUDIO_LIMIT,
): boolean {
  const target = `${seriesId}/${bookId}`;
  return getFeaturedAudioBooks({ limit }).some(
    (entry) => entry.contentKey === target,
  );
}
