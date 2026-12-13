"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import type { HomeFeaturedCard } from "@/lib/library/home-featured";
import { buildWaitingSearchIndex, recommendWaitingBooks, type WaitingSeries } from "@/lib/library/waiting-recommendations";
import { localizedPath, type SiteLocale } from "@/lib/seo";
import styles from "./WaitingLibraryShelf.module.css";

type Catalog = { series: WaitingSeries[]; index: ReturnType<typeof buildWaitingSearchIndex> };
let catalogRequest: Promise<Catalog> | undefined;

function loadCatalog() {
  catalogRequest ??= fetch("/api/library/reading-catalog", { credentials: "omit", referrerPolicy: "no-referrer" })
    .then(async response => {
      if (!response.ok) throw new Error("Catalog unavailable");
      const series: WaitingSeries[] = await response.json();
      return { series, index: buildWaitingSearchIndex(series) };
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
};

type ShelfCard = { title: string; seriesTitle: string; coverImage?: string; href: string; matched: boolean };

export default function WaitingLibraryShelf({ idea, locale, featuredBooks, selectedSeries, onSelectSeries }: Props) {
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

  const selected = catalog?.series.find(item => item.id === selectedSeries);
  const cards = useMemo<ShelfCard[]>(() => {
    if (!catalog) return featuredBooks.map(book => ({ ...book, matched: false }));
    return recommendWaitingBooks(catalog.index, idea, selected?.id).flatMap(({ book, series, matched }) => {
      const href = en ? book.enHref : book.href;
      return href ? [{
        title: en ? book.enTitle : book.title, href, coverImage: book.cover, matched,
        seriesTitle: en ? series.enTitle : series.title,
      }] : [];
    });
  }, [catalog, idea, selected, en, featuredBooks]);
  const seriesHref = en ? selected?.enHref : selected?.href;
  const libraryHref = seriesHref || localizedPath("/library", locale);
  const heading = en ? "From the library" : "绘本馆推荐阅读";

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
        {(catalog?.series ?? []).map(series => (
          <button key={series.id} type="button" aria-pressed={selected?.id === series.id}
            onClick={() => onSelectSeries(series.id)}>{en ? series.enTitle : series.title}</button>
        ))}
      </div>
      <div className={styles.books}>
        {cards.map(book => {
          const content = <>
            <span className={styles.cover}>
              {book.coverImage && <Image src={book.coverImage} alt="" fill sizes="(max-width: 768px) 46vw, 24vw" referrerPolicy="no-referrer" />}
            </span>
            <span className={styles.details}>
              <strong>{book.title}</strong>
              <small>
                {book.seriesTitle}
                {book.matched && <span className={styles.match}>{en ? "Related to your idea" : "主题相近"}</span>}
              </small>
            </span>
          </>;
          return <a key={book.href} href={book.href} target="_blank" rel="noopener noreferrer" className={styles.card}
                aria-label={en ? `Read ${book.title} in a new tab` : `在新标签页阅读《${book.title}》`}>{content}</a>;
        })}
      </div>
      {failed && <button className={styles.retry} type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>
        {en ? "Reload library series" : "重新加载馆藏系列"}
      </button>}
    </section>
  );
}
