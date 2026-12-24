"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import Link from "next/link";
import Image from "next/image";
import { ListBullets } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

export default function LibraryPlaylist({ books, currentId, playing = false }: {
  books: Array<{ id: string; title: string; englishTitle?: string; href: string; cover?: string }>;
  currentId: string;
  playing?: boolean;
}) {
  const { isEn, t } = useLocale();
  const ref = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (ref.current && event.target instanceof Node && !ref.current.contains(event.target)) ref.current.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  return (
    <details ref={ref} className="library-book-playlist" onToggle={event => { if (event.currentTarget.open) setOpened(true); }} onKeyDown={(event) => {
      if (event.key === "Escape" && ref.current?.open) {
        event.stopPropagation();
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    }}>
      <summary className="library-reader-icon-btn" aria-label={t("播放列表", "Playlist")} title={t("播放列表", "Playlist")}>
        <ListBullets aria-hidden="true" />
      </summary>
      <nav aria-label={t("同系列绘本播放列表", "Books in this series")}>
        <p>{t(`同系列 · ${books.length} 本`, `${books.length} books in this series`)}</p>
        <ol>
          {books.map((item) => (
            <li key={item.id}>
              <Link href={item.href} prefetch={false} aria-current={item.id === currentId ? "page" : undefined} onClick={() => { if (ref.current) ref.current.open = false; }}>
                <span className="library-playlist-cover" aria-hidden="true">
                  <span aria-hidden="true">{(isEn && item.englishTitle || item.title).slice(0, 1)}</span>
                  {opened && item.cover ? <Image src={item.cover} alt="" width={64} height={64} sizes="64px" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /> : null}
                </span>
                <span className="library-playlist-copy">
                  <span>{(isEn && item.englishTitle || item.title)}</span>
                  {item.id === currentId ? <small>{playing ? t("正在播放", "Playing") : t("当前绘本", "Current book")}</small> : null}
                </span>
                {item.id === currentId ? (
                  <span className={`library-playlist-equalizer${playing ? " is-playing" : ""}`} aria-hidden="true">
                    <i /><i /><i /><i />
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
    </details>
  );
}
