"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject, type UIEvent } from "react";
import {
  Backpack, Bank, Bicycle, Cake, CookingPot, EnvelopeSimple, Handshake, HeartStraight,
  Leaf, MoonStars, PawPrint, Tent, Train, TShirt, Users,
} from "@phosphor-icons/react";
import { HOME_STORY_STARTER_GROUPS } from "@/lib/home-story-starters";
import type { SiteLocale } from "@/lib/seo";

const STARTER_ICONS = {
  bedtime: MoonStars, preschool: Backpack, feelings: HeartStraight, nature: Leaf, cycling: Bicycle,
  cooking: CookingPot, pet: PawPrint, dressing: TShirt, siblings: Users, birthday: Cake,
  friendship: Handshake, train: Train, museum: Bank, "missing-family": EnvelopeSimple, camping: Tent,
};
const groupCount = HOME_STORY_STARTER_GROUPS.length;

function scrollToGroup(track: HTMLDivElement | null, group: number) {
  if (!track || !track.clientWidth) return;
  const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
  const left = groupCount > 1 ? Math.round((group / (groupCount - 1)) * maxScroll) : 0;
  const nearby = Math.abs(track.scrollLeft - left) <= track.clientWidth * 1.35 + 1;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  track.scrollTo({ left, behavior: nearby && !reducedMotion ? "smooth" : "auto" });
}

type Props = {
  locale: SiteLocale;
  idea: string;
  inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  onUse: (example: string) => void;
  group: number;
  onGroupChange: (group: number) => void;
  editing: boolean;
};

export default function HomeStoryStarters({ locale, idea, inputRef, onUse, group, onGroupChange, editing }: Props) {
  const [interactive, setInteractive] = useState(false);
  const [allowMotion, setAllowMotion] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const trackRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const lastInserted = useRef<string | null>(null);
  const zh = locale === "zh";

  function syncScrollMetrics(track: HTMLDivElement | null) {
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const nextProgress = maxScroll > 0 ? Math.max(0, Math.min(1, track.scrollLeft / maxScroll)) : 0;
    setScrollProgress(nextProgress);
    setCanScrollLeft(track.scrollLeft > 6);
    setCanScrollRight(maxScroll > 6 && track.scrollLeft < maxScroll - 6);
  }

  useEffect(() => {
    setInteractive(true);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPreference = () => setAllowMotion(!media.matches);
    syncPreference();
    media.addEventListener("change", syncPreference);
    const handleResize = () => syncScrollMetrics(trackRef.current);
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => {
      media.removeEventListener("change", syncPreference);
      window.removeEventListener("resize", handleResize);
    };
  }, []);
  const editingDraft = editing || idea.length > 0 || preview !== null;
  const canRotate = allowMotion && !hovering && !focusWithin && !editingDraft;
  useEffect(() => {
    if (!canRotate) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) scrollToGroup(trackRef.current, (group + 1) % groupCount);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [canRotate, group]);
  useEffect(() => {
    if (idea !== lastInserted.current) lastInserted.current = null;
    setPreview(null);
  }, [idea, locale]);

  function finishPreview() {
    setPreview(null);
    inputRef.current?.focus({ preventScroll: true });
  }

  function insert(example: string) {
    lastInserted.current = example;
    onUse(example);
    finishPreview();
  }

  function choose(example: string) {
    const draft = inputRef.current?.value ?? idea;
    if (!draft || draft === lastInserted.current) {
      insert(example);
    } else {
      setPreview(example);
    }
  }

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const track = event.currentTarget;
    if (!track.clientWidth) return;
    syncScrollMetrics(track);
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, track.scrollLeft / maxScroll)) : 0;
    const next = Math.max(0, Math.min(groupCount - 1, Math.round(ratio * (groupCount - 1))));
    if (next === group) return;

    setPreview(null);
    onGroupChange(next);
  }

  function handleArrowKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const next = (group + (event.key === "ArrowRight" ? 1 : -1) + groupCount) % groupCount;
    event.preventDefault();
    scrollToGroup(trackRef.current, next);
    trackRef.current?.children[next]?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  return (
    <div className="home-story-starters" role="group" aria-label={zh ? "故事情景" : "Story starters"}
      aria-roledescription={zh ? "轮播" : "carousel"}>
      <div
        className="home-starter-viewport"
        data-can-scroll-left={canScrollLeft ? "true" : "false"}
        data-can-scroll-right={canScrollRight ? "true" : "false"}
      >
        <div className="home-starter-track" id="home-starter-track" ref={trackRef}
          onPointerEnter={(event) => setHovering(event.pointerType === "mouse")}
          onPointerLeave={() => setHovering(false)}
          onFocus={() => setFocusWithin(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setFocusWithin(false);
            }
          }}
          onScroll={handleScroll}
          onKeyDown={handleArrowKey}
        >
          {HOME_STORY_STARTER_GROUPS.map((starters, index) => (
            <div key={starters[0].id} className="home-starter-choices" role="group"
              aria-label={zh ? `第 ${index + 1} 组` : `Group ${index + 1}`}>
              {starters.map((starter) => {
                const Icon = STARTER_ICONS[starter.id];
                const copy = starter[locale];
                return (
                  <button key={starter.id} type="button" disabled={!interactive}
                    onClick={() => choose(copy.idea)} aria-controls="home-story-idea"
                    data-selected={preview === copy.idea || idea === copy.idea || undefined}>
                    <Icon aria-hidden="true" />
                    {copy.label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div
        className="home-starter-scroll-bar"
        aria-hidden="true"
        style={{ "--starter-progress": scrollProgress } as CSSProperties}
      >
        <span className="home-starter-scroll-thumb" />
      </div>
      {preview && (
        <div className="home-starter-preview">
          <p role="status">{preview}</p>
          <button type="button" onClick={() => insert(preview)}>{zh ? "替换为这个开头" : "Replace my draft"}</button>
          <button type="button" onClick={finishPreview}>{zh ? "保留原文" : "Keep my draft"}</button>
        </div>
      )}
    </div>
  );
}
