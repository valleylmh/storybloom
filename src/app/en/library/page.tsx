import Link from "next/link";
import JsonLd from "@/components/seo/JsonLd";
import { LocaleSwitchLink } from "@/components/i18n/LocalizedText";
import EnglishLibraryCard from "@/components/library/EnglishLibraryCard";
import EnglishTopicLinks from "@/components/library/EnglishTopicLinks";
import bookAgentStyles from "@/components/library/LibraryBookAgent.module.css";
import { getAllSeries, getPublishedBookCount, getPublishedBooks } from "@/lib/library";
import { getAllEnglishTopics } from "@/lib/library/english-topics";
import { librarySeriesPath } from "@/lib/library/paths";
import { libraryBreadcrumbs, seriesCopy } from "@/lib/library/seo";
import { pageMetadata } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

const PUBLISHED_BOOK_COUNT = getPublishedBookCount();

export const metadata = pageMetadata({
  path: "/library", locale: "en", bilingual: true,
  title: `${PUBLISHED_BOOK_COUNT} Free Bilingual Chinese-English Picture Books & Bedtime Audio | StoryBloom`,
  description: `Read and listen to ${PUBLISHED_BOOK_COUNT} free illustrated Chinese-English picture books for kids ages 3-8: idioms, proverbs, Tang poems, Journey to the West, science, city vehicles, and everyday stories—with bedtime sleep timer, AI Book Finder, and 16:9 flipbook video export.`,
});

export default function EnglishLibraryPage() {
  const series = getAllSeries();
  return <main className="library-page library-index-page" lang="en">
    <JsonLd data={{ "@context": "https://schema.org", "@graph": [
      { "@type": "CollectionPage", name: "StoryBloom Picture Book Library", url: toAbsoluteAppUrl("/en/library"), inLanguage: "en", mainEntity: { "@type": "ItemList", numberOfItems: series.length, itemListElement: series.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: seriesCopy(item, "en").title, url: toAbsoluteAppUrl(librarySeriesPath(item.id, "en")) })) } },
      libraryBreadcrumbs(undefined, undefined, "en"),
    ] }} />
    <nav className="library-topbar" aria-label="Page navigation"><Link href="/en">← Home</Link><span data-book-agent-slot="topbar" className={bookAgentStyles.headerSlot} /><LocaleSwitchLink href="/library" hrefLang="zh-CN" targetLocale="zh">中文</LocaleSwitchLink></nav>
    <header className="library-hero"><p className="library-kicker">STORYBLOOM PICTURE BOOK LIBRARY</p><h1>Chinese and English stories for reading together</h1><p className="library-lead">Free illustrated stories for curious kids and their families. No account needed to read.</p></header>
    <EnglishTopicLinks topics={getAllEnglishTopics()} label="Browse by theme" showAll />
    <div className="library-catalog">
      {series.map((item) => {
        const copy = seriesCopy(item, "en");
        const books = getPublishedBooks(item.id);
        return <section className="library-series-section" key={item.id}>
          <header className="library-series-section-header"><h2>{copy.title}</h2><Link href={librarySeriesPath(item.id, "en")}>View all {books.length} books →</Link></header>
          <p>{copy.description}</p>
          <div className="library-book-grid">{books.slice(0, 4).map((book) => <EnglishLibraryCard key={book.id} series={item} book={book} />)}</div>
        </section>;
      })}
    </div>
  </main>;
}
