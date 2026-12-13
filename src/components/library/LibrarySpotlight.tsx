"use client";

import Image from "next/image";
import Link from "./LibraryLink";
import { useEffect, useRef, useState } from "react";
import { BookOpenText, CaretLeft, CaretRight, Headphones, MoonStars, Pause, SpinnerGap } from "@phosphor-icons/react";
import { seriesAudioPlayer } from "@/lib/reader/series-audio-player";
import styles from "./LibraryHome.module.css";

export type LibraryPick = {
  title: string;
  href: string;
  cover: string;
  description: string;
  series: string;
  age: { min: number; max: number };
  minutes: number;
  audio?: { url: string; end: number };
};

function Sample({ audio }: { audio: NonNullable<LibraryPick["audio"]> }) {
  const player = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const active = state === "loading" || state === "playing";

  useEffect(() => {
    const element = player.current!;
    const unsubscribe = seriesAudioPlayer.subscribe(next => {
      if (next.phase === "playing" || next.phase === "announcing") element.pause();
    });
    return () => {
      unsubscribe();
      element.pause();
    };
  }, []);

  function toggle() {
    const element = player.current!;
    if (active) {
      element.pause();
      setState("idle");
      return;
    }
    seriesAudioPlayer.pause();
    if (state === "error") element.load();
    setState("loading");
    void element.play().catch(error => {
      if (error.name !== "AbortError") setState("error");
    });
  }

  return <>
    <audio ref={player} src={audio.url} preload="none" playsInline
      onPlaying={() => setState("playing")}
      onPause={() => setState(s => s === "error" ? s : "idle")}
      onError={() => setState("error")}
      onTimeUpdate={event => {
        const element = event.currentTarget;
        if (element.currentTime >= audio.end) {
          element.pause();
          element.currentTime = 0;
        }
      }} />
    <button type="button" className={styles.listen} onClick={toggle}
      aria-label={active ? "暂停试听" : state === "error" ? "试听失败，重新试听" : "试听第一页"}>
      {state === "loading" ? <SpinnerGap className="spin" /> : active ? <Pause weight="fill" /> : <Headphones weight="bold" />}
      {active ? "暂停" : state === "error" ? "重试" : "试听"}
    </button>
  </>;
}

export default function LibrarySpotlight({ picks }: { picks: LibraryPick[] }) {
  const [index, setIndex] = useState(0);
  const pick = picks[index];
  if (!pick) return null;
  const change = (delta: number) => setIndex(i => (i + delta + picks.length) % picks.length);
  return (
    <section className={styles.feature} data-slide={index} aria-label="今晚推荐">
      <div className={styles.art}>
        <Image key={pick.href} src={pick.cover} alt="" fill priority sizes="(max-width: 680px) 100vw, (max-width: 1240px) 56vw, 660px" />
      </div>
      <svg className={styles.starlight} aria-hidden="true" viewBox="0 0 600 320" fill="currentColor">
        <path d="M337 14q7 46 53 53-46 7-53 53-7-46-53-53 46-7 53-53" transform="translate(345 22) scale(.14)" />
        <path d="M507 188q2 11 9 11-7 2-9 11-2-9-9-11 7 0 9-11M308 44q1 6 5 6-4 1-5 6-1-5-5-6 4 0 5-6M41 203q1 6 5 6-4 1-5 6-1-5-5-6 4 0 5-6" />
        <path d="M325 317c11-56 127-39 115-88-6-23-44 13-7 20 24 4 51-12 67-38" fill="none" stroke="currentColor" strokeDasharray="2 6" strokeLinecap="round" opacity=".53" />
        <circle cx="192" cy="31" r="1.8"/><circle cx="458" cy="67" r="2.4"/><circle cx="259" cy="295" r="1.6"/><circle cx="374" cy="192" r="2"/>
      </svg>
      <div className={styles.featureCopy}>
        <div className={styles.eyebrow}><MoonStars weight="duotone" aria-hidden="true" />今晚推荐</div>
        <div aria-live="polite" aria-atomic="true">
          <h2><Link href={pick.href} remember pendingLabel={`正在打开《${pick.title}》…`}>{pick.title}</Link></h2>
          <p className={styles.description}>{pick.description}</p>
          <p className={styles.meta}>{pick.series}<i />{pick.age.min}–{pick.age.max} 岁<i />约 {pick.minutes} 分钟</p>
        </div>
        <div className={styles.actions}>
          <Link href={pick.href} remember preload pendingLabel={`正在打开《${pick.title}》…`}>
            <BookOpenText weight="duotone" aria-hidden="true" />开始阅读
          </Link>
          {pick.audio && <Sample key={pick.href} audio={pick.audio} />}
        </div>
      </div>
      {picks.length > 1 && <div className={styles.switcher}>
        <button type="button" aria-label="上一本推荐" onClick={() => change(-1)}><CaretLeft weight="bold" /></button>
        <span aria-hidden="true">{picks.map((item,i) => <i key={item.href} data-active={i === index} />)}</span>
        <button type="button" aria-label="下一本推荐" onClick={() => change(1)}><CaretRight weight="bold" /></button>
      </div>}
    </section>
  );
}
