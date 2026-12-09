"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { HomeFeaturedCard } from "@/lib/library/home-featured";
import { buildWaitingSearchIndex, recommendWaitingBooks, type WaitingSeries } from "@/lib/library/waiting-recommendations";
import { SAMPLE_BOOKS } from "@/lib/sample-books";
import type { GenerateResponse } from "@/types";
import { localizedPath, type SiteLocale } from "@/lib/seo";
import styles from "./WaitingLibraryShelf.module.css";

type Catalog = { series: WaitingSeries[]; index: ReturnType<typeof buildWaitingSearchIndex> };
let catalogRequest: Promise<Catalog> | undefined;

const samples: WaitingSeries = {
  id: "featured-samples", title: "精选绘本", enTitle: "Featured books",
  books: SAMPLE_BOOKS.map(book => ({
    sampleId: book.storyId, title: book.coverTitle, enTitle: book.sampleMeta.enTitle,
    cover: book.pages[0]?.imageUrl, featured: true, topics: [],
    keywords: book.sampleMeta.themeLabel + " " + book.sampleMeta.subtitle,
    description: book.pages.map(page => page.zhText + " " + page.enText).join(" "),
  })),
};

function loadCatalog() {
  catalogRequest ??= fetch("/api/library/reading-catalog", { credentials: "omit", referrerPolicy: "no-referrer" })
    .then(async response => {
      if (!response.ok) throw new Error("Catalog unavailable");
      const series: WaitingSeries[] = await response.json();
      return { series, index: buildWaitingSearchIndex([samples, ...series]) };
    })
    .catch(error => {
      catalogRequest = undefined;
      throw error;
    });
  return catalogRequest;
}

type Props = {
  idea: string;
  locale: SiteLocale;
  featuredBooks: HomeFeaturedCard[];
  selectedSeries: string;
  onSelectSeries: (id: string) => void;
  onOpenSample: (sample: GenerateResponse) => void;
};

type ShelfCard = { title: string; seriesTitle: string; coverImage?: string; href?: string; sampleId?: string; matched: boolean };

export default function WaitingLibraryShelf({ idea, locale, featuredBooks, selectedSeries, onSelectSeries, onOpenSample }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const en = locale === "en";
  useEffect(() => {
    let active = true;
    loadCatalog().then(data => {
      if (active) setCatalog(data);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [attempt]);

  const selected = selectedSeries === samples.id ? samples : catalog?.series.find(item => item.id === selectedSeries);
  const cards = useMemo<ShelfCard[]>(() => {
    const picks = catalog ? recommendWaitingBooks(catalog.index, idea, selected?.id)
      : samples.books.map(book => ({ book, series: samples, matched: false }));
    const results = picks.map(({ book, series, matched }) => ({
      title: en ? book.enTitle : book.title, href: en ? book.enHref : book.href, sampleId: book.sampleId,
      seriesTitle: en ? series.enTitle : series.title, coverImage: book.cover, matched,
    }));
    if (catalog || selected) return results;
    return [...featuredBooks.map(book => ({ ...book, matched: false })), ...results.slice(0, 1)];
  }, [catalog, idea, selected, en, featuredBooks]);
  const seriesHref = en ? selected?.enHref : selected?.href;
  const libraryHref = seriesHref || localizedPath("/library", locale);
  const heading = en ? "Books to read while you wait" : "等候时读绘本";

  return (
    <section className={styles.shelf} aria-label={heading}>
      <header className={styles.header}>
        <h3>{heading}</h3>
        <a href={libraryHref} target="_blank" rel="noopener noreferrer">
          {seriesHref ? (en ? "View series" : "查看本系列") : (en ? "Open library" : "进入绘本馆")} ↗
        </a>
      </header>
      <div className={styles.filters} role="group" aria-label={en ? "Choose a series" : "选择绘本系列"}>
        <button type="button" aria-pressed={!selected} onClick={() => onSelectSeries("")}>{en ? "For you" : "推荐"}</button>
        {[samples, ...(catalog?.series ?? [])].map(series => (
          <button key={series.id} type="button" aria-pressed={selected?.id === series.id}
            onClick={() => onSelectSeries(series.id)}>{en ? series.enTitle : series.title}</button>
        ))}
      </div>
      <div className={styles.books}>
        {cards.map(book => {
          const content = <>
            <span className={styles.cover}>
              {book.coverImage && <Image src={book.coverImage} alt="" fill sizes="(max-width: 600px) 40vw, 190px" referrerPolicy="no-referrer" />}
            </span>
            <small>{book.seriesTitle}</small>
            <strong>{book.title}</strong>
            {book.matched && <span className={styles.match}>{en ? "Related to your idea" : "主题相近"}</span>}
          </>;
          const sample = book.sampleId && SAMPLE_BOOKS.find(item => item.storyId === book.sampleId);
          return sample
            ? <button key={sample.storyId} type="button" className={styles.card} onClick={() => onOpenSample(sample)}>{content}</button>
            : <a key={book.href} href={book.href} target="_blank" rel="noopener noreferrer" className={styles.card}
                aria-label={en ? `Read ${book.title} in a new tab` : `在新标签页阅读《${book.title}》`}>{content}</a>;
        })}
      </div>
      {failed && <button className={styles.retry} type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>
        {en ? "Reload library series" : "重新加载馆藏系列"}
      </button>}
    </section>
  );
}
