"use client";

import { usePageTitle } from "@/components/i18n/usePageTitle";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import GiftReader, { type GiftPage } from "./GiftReader";
import { giftCopy } from "./english";
import styles from "./GraduationGift.module.css";

export default function EnglishGift({ slug, pages, chapters, cover }: {
  slug: string; pages: GiftPage[]; chapters?: { title: string; pageIndex: number }[]; cover: string;
}) {
  const {title, theme, description, detail} = giftCopy[slug];
  usePageTitle(title);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const interacted = useRef(false);
  function changeBook(next: boolean) {
    interacted.current = true;
    setOpen(next);
  }
  useEffect(() => {
    if (interacted.current) toggle.current?.focus({preventScroll: true});
  }, [open]);
  async function share() {
    if (["localhost","127.0.0.1"].includes(location.hostname)) {
      setMessage("Sharing is available on the public site.");
      return;
    }
    const url = location.origin + "/gifts/" + slug;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); setMessage("Link copied."); }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setMessage("Copy the address from your browser to share this book.");
    }
  }
  return <main className={styles.gift} lang="en">
    <nav className={styles.topbar}><Link href="/gifts" className={styles.brand}>STORYBLOOM <span>Gifts</span></Link><button onClick={share}>Share ↗</button></nav>
    {open ? <section className={styles.reading}>
      <header><h1>{title}</h1><button ref={toggle} onClick={() => changeBook(false)}>Close book</button></header>
      <GiftReader title={title} pages={pages} chapters={chapters} />
    </section> : <section className={styles.hero}>
      <div className={styles.intro}>
        <p className={styles.eyebrow}>{theme}</p>
        <span className={styles.tag}>Chinese edition · {detail}</span>
        <h1>{title}</h1><p className={styles.description}>{description}</p>
        <button className={styles.primary} ref={toggle} onClick={() => changeBook(true)}>Open book ↗</button>
      </div>
      <div className={styles.stage}><button className={styles.cover} onClick={() => changeBook(true)} aria-label={`Open ${title}`}><img src={cover} alt={title} /></button></div>
    </section>}
    <p className={styles.message} role="status">{message}</p>
    <div className={styles.actions}>
      {!chapters && <a download href={`/gift-books/${slug}/${slug}-artwork.zip`}>Download artwork ↓</a>}
      {process.env.NEXT_PUBLIC_STUDIO_WORKER !== "1" && <Link href="/custom">Custom books ↗</Link>}
    </div>
    <footer className={styles.footer}><Link href="/gifts">All gift books</Link><Link href="/privacy">Privacy and data</Link></footer>
  </main>;
}
