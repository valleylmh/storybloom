"use client";
import { useLocale } from "@/components/i18n/LocaleProvider";

import { useEffect, useRef, useState } from "react";
import type { StoryPage } from "@/types";
import IntegratedPaperBook from "./IntegratedPaperBook";

export default function PaperBookPreview({ title, subtitle, pages }: {
  title: string; subtitle: string; pages: StoryPage[];
}) {
  const { t, isEn } = useLocale();
  const [opened, setOpened] = useState(false);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!opening) return;
    const timer = window.setTimeout(() => { setOpened(true); setOpening(false); }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600);
    return () => window.clearTimeout(timer);
  }, [opening]);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const interacted = useRef(false);
  useEffect(() => {
    if (!interacted.current) return;
    (opened ? closeButton : openButton).current?.focus({ preventScroll: true });
  }, [opened]);

  return (
    <section className={`paper-edition ${opened ? "paper-edition-open" : ""}`} aria-label={t(`${title}立体绘本`, "Flipbook preview")}>
      {!opened ? (
        <div className="paper-cover-stage">
          <p className="paper-eyebrow">STORYBLOOM · {t("珍藏故事", "Keepsakes")}</p>
          <button ref={openButton} className={`paper-cover ${opening ? "paper-cover-opening" : ""}`} disabled={opening} aria-label={t(`打开绘本：${title}`, "Open book")} onClick={() => { interacted.current = true; setOpening(true); }}>
            <span className="paper-cover-art">{pages[0]?.imageUrl ? <img src={pages[0].imageUrl} alt="" /> : null}</span>
            <span className="paper-cover-type"><span>{t("中英双语 · 成语故事", "Bilingual · Chinese idioms")}</span><strong>{isEn ? "Waiting by the Stump for a Hare" : title}</strong><span>{isEn ? "A Chinese fable" : subtitle}</span></span>
            <span className="paper-cover-footer">STORYBLOOM<span>{t("打开绘本 ↗", "Open book ↗")}</span></span>
          </button>
          <p className="paper-cover-caption">{t("把时光放慢，翻开一个故事。", "Slow down and open a story.")}</p>
          <span className="paper-cover-meta">{pages.length}{t(" 页插画 · 适合亲子共读", " illustrated pages for family reading")}</span>
        </div>
      ) : (
        <div className="paper-open-content">
          <div className="paper-edition-heading"><div><span className="paper-eyebrow">STORYBLOOM</span><h1>{isEn ? "Waiting by the Stump for a Hare" : title}</h1></div><button ref={closeButton} className="paper-close" onClick={() => setOpened(false)}>{t("合上绘本", "Close book")}</button></div>
          <IntegratedPaperBook title={title} pages={pages} />
        </div>
      )}
    </section>
  );
}
