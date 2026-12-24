"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowCounterClockwise,
  ArrowLineUp,
  ArrowRight,
  BookOpenText,
  MagicWand,
  PaperPlaneTilt,
  X,
} from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import type {
  BookAgentRecommendation,
  BookAgentResponsePayload,
} from "@/app/api/library/agent/route";
import {
  BOOK_AGENT_DOCKED_STORAGE_KEY,
  buildBookAgentFlightArc,
  type BookAgentCreationSuggestion,
  type BookAgentFlightCoords,
  type BookAgentLocale,
} from "@/lib/library/book-agent-catalog";
import styles from "./LibraryBookAgent.module.css";

interface Props {
  locale?: BookAgentLocale;
  floatingTrigger?: boolean;
}

export const BOOK_AGENT_OPEN_EVENT = "storybloom:open-book-agent";

interface AgentTurn {
  id: string;
  query: string;
  reply?: string;
  recommendations?: BookAgentRecommendation[];
  createSuggestion?: BookAgentCreationSuggestion | null;
  error?: string;
}

const BOOK_AGENT_POS_STORAGE_KEY = "storybloom.book-agent-pos";
const DRAG_THRESHOLD_PX = 6;
const FLIGHT_DURATION_MS = 480;
const LANDING_DURATION_MS = 680;

interface FloatingPos {
  x: number;
  y: number;
}

interface DragSession {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startLeft: number;
  startTop: number;
  orbSize: number;
  active: boolean;
}

const COPY = {
  zh: {
    trigger: "选书助手",
    title: "绘本选书助手",
    subtitle: "按年龄、场景或主题帮你挑馆藏绘本",
    welcome:
      "告诉我孩子的年龄、睡前或成长小烦恼，我从绘本馆里帮你挑最贴合的书，再附一条共读小提示；馆里暂时没有的主题，也能一键去生成专属绘本。",
    starterHeading: "试试这样问",
    starters: [
      "4岁怕黑睡前读哪本？",
      "不爱刷牙/好习惯绘本",
      "讲团结或诚实的成语故事",
      "有没有关于看牙医的绘本？",
    ],
    placeholder: "例如：5岁入园哭闹、汽车科普、睡前故事…",
    sendAria: "发送选书问题",
    resetAria: "清空对话",
    closeAria: "关闭选书助手",
    dockAria: "收起选书助手到顶部导航",
    dockToSearchAria: "收起到顶部搜索栏",
    dockedAria: "打开绘本选书助手",
    loading: "正在翻找绘本馆书架…",
    networkError: "选书助手刚刚走神了，请稍后再试一次。",
    createCta: "去生成专属绘本",
    scopeNote: "仅推荐绘本馆真实馆藏与共读建议",
  },
  en: {
    trigger: "Book Finder",
    title: "Book Finder",
    subtitle: "Pick library books by age, mood, or topic",
    welcome:
      "Tell me your child's age or a bedtime, habit, or story theme. I'll pick the best matches from our library with a quick co-reading tip—or help you create a custom book if we don't have it yet.",
    starterHeading: "Try asking",
    starters: [
      "Bedtime books for a 4-year-old afraid of the dark",
      "Brushing teeth or good daily habits",
      "Chinese idioms about teamwork or honesty",
      "Any picture books about visiting the dentist?",
    ],
    placeholder: "e.g. 5-year-old starting school, cars, bedtime…",
    sendAria: "Send book question",
    resetAria: "Start over",
    closeAria: "Close Book Finder",
    dockAria: "Dock Book Finder to header",
    dockToSearchAria: "Dock to search bar",
    dockedAria: "Open Book Finder",
    loading: "Checking the library shelves…",
    networkError: "Something went wrong while searching. Please try again.",
    createCta: "Create custom book",
    scopeNote: "Grounded in StoryBloom's published library catalog",
  },
} as const;

function measureSlotTarget(slotEl: HTMLElement): { x: number; y: number } {
  const slotRect = slotEl.getBoundingClientRect();
  let rawX: number;
  let rawY: number;

  if (slotRect.width > 0 && slotRect.height > 0) {
    rawX = slotRect.left + slotRect.width / 2;
    rawY = slotRect.top + slotRect.height / 2;
  } else {
    const parentRect = slotEl.parentElement?.getBoundingClientRect();
    const prevRect = slotEl.previousElementSibling?.getBoundingClientRect();
    const nextRect = slotEl.nextElementSibling?.getBoundingClientRect();

    if (
      slotEl.dataset.bookAgentSlot === "search" &&
      parentRect &&
      parentRect.width > 0
    ) {
      // Desktop search pill: aim at the right inner edge of `.searchShell`.
      // Mobile collapsed search icon: aim right next to the search icon.
      rawX = parentRect.width >= 96 ? parentRect.right - 22 : parentRect.right + 18;
      rawY = parentRect.top + parentRect.height / 2;
    } else if (prevRect && prevRect.width > 0 && nextRect && nextRect.width > 0) {
      rawX = (prevRect.right + nextRect.left) / 2;
      rawY = prevRect.top + prevRect.height / 2;
    } else if (nextRect && nextRect.width > 0) {
      rawX = nextRect.left - 24;
      rawY = nextRect.top + nextRect.height / 2;
    } else if (prevRect && prevRect.width > 0) {
      rawX = prevRect.right + 24;
      rawY = prevRect.top + prevRect.height / 2;
    } else if (parentRect && parentRect.width > 0) {
      rawX = parentRect.right - 36;
      rawY = parentRect.top + parentRect.height / 2;
    } else {
      rawX = window.innerWidth - 120;
      rawY = 34;
    }
  }

  return {
    x: Math.max(28, Math.min(window.innerWidth - 28, rawX)),
    y: Math.max(18, Math.min(window.innerHeight - 60, rawY)),
  };
}

function getFloatingOrbSize(): number {
  return window.innerWidth <= 680 ? 48 : 52;
}

function getFloatingBounds(orbSize: number) {
  const isMobile = window.innerWidth <= 680;
  const marginX = isMobile ? 12 : 16;
  const minY = isMobile ? 68 : 78;
  let bottomLimit = window.innerHeight - (isMobile ? 18 : 22);

  const nav = document.querySelector<HTMLElement>(".family-platform-nav");
  if (nav && getComputedStyle(nav).position === "fixed") {
    const navRect = nav.getBoundingClientRect();
    if (navRect.height > 0 && navRect.top < bottomLimit) {
      bottomLimit = navRect.top - 12;
    }
  } else if (isMobile && nav) {
    bottomLimit = Math.min(bottomLimit, window.innerHeight - 92);
  }

  const maxX = Math.max(marginX, window.innerWidth - orbSize - marginX);
  const maxY = Math.max(minY, bottomLimit - orbSize);
  return { minX: marginX, maxX, minY, maxY };
}

function clampFloatingPosition(
  pos: FloatingPos,
  orbSize: number,
): FloatingPos {
  const { minX, maxX, minY, maxY } = getFloatingBounds(orbSize);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, pos.x))),
    y: Math.round(Math.max(minY, Math.min(maxY, pos.y))),
  };
}

function measureFloatingOrbTarget(customPos?: FloatingPos | null): {
  x: number;
  y: number;
} {
  const orbSize = getFloatingOrbSize();
  const orbRadius = orbSize / 2;

  if (customPos) {
    const clamped = clampFloatingPosition(customPos, orbSize);
    return {
      x: clamped.x + orbRadius,
      y: clamped.y + orbRadius,
    };
  }

  const isMobile = window.innerWidth <= 680;
  const hasPlatformNav = Boolean(document.querySelector(".family-platform-nav"));
  const hasBubble = Boolean(
    document.querySelector(".global-mini-audio-player-bubble"),
  );
  const hasBar = Boolean(
    document.querySelector(".global-mini-audio-player-bar"),
  );

  const rightMargin = isMobile ? 14 : 20;
  let bottomMargin = isMobile ? 18 : 22;

  if (isMobile) {
    if (hasPlatformNav && hasBar) bottomMargin = 168;
    else if (hasPlatformNav && hasBubble) bottomMargin = 160;
    else if (hasPlatformNav) bottomMargin = 92;
    else if (hasBubble) bottomMargin = 88;
  } else {
    if (hasBubble) bottomMargin = 90;
    else if (hasBar && window.innerWidth <= 960) bottomMargin = 96;
  }

  return {
    x: Math.max(32, window.innerWidth - rightMargin - orbRadius),
    y: Math.max(64, window.innerHeight - bottomMargin - orbRadius),
  };
}

export function AiBotIcon({ size = 22 }: { size?: number }) {
  const rawId = useId();
  const uid = rawId.replace(/:/g, "");
  const headGrad = `${uid}-head`;
  const visorGrad = `${uid}-visor`;
  const visorClip = `${uid}-visor-clip`;
  const scanGrad = `${uid}-scan`;
  const eyeGlow = `${uid}-eye`;
  const nodeGrad = `${uid}-node`;
  const ringGrad = `${uid}-ring`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={styles.botSvg}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={headGrad} x1="6" y1="8" x2="26" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffdf9" />
          <stop offset="58%" stopColor="#efe4d7" />
          <stop offset="100%" stopColor="#d8c6b4" />
        </linearGradient>
        <linearGradient id={visorGrad} x1="9" y1="13" x2="23" y2="23" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#12182b" />
          <stop offset="55%" stopColor="#1b2948" />
          <stop offset="100%" stopColor="#101829" />
        </linearGradient>
        <clipPath id={visorClip}>
          <rect x="8.8" y="12.2" width="14.4" height="10.2" rx="4" />
        </clipPath>
        <linearGradient id={scanGrad} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#64f3ff" stopOpacity="0" />
          <stop offset="45%" stopColor="#64f3ff" stopOpacity="0.6" />
          <stop offset="65%" stopColor="#ffe29a" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#64f3ff" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={eyeGlow} cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#e8ffff" />
          <stop offset="55%" stopColor="#64f3ff" />
          <stop offset="100%" stopColor="#26c4e8" />
        </radialGradient>
        <radialGradient id={nodeGrad} cx="40%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#fff5cc" />
          <stop offset="50%" stopColor="#6cf5ff" />
          <stop offset="100%" stopColor="#d96b45" />
        </radialGradient>
        <linearGradient id={ringGrad} x1="3" y1="4" x2="29" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64f3ff" stopOpacity="0.92" />
          <stop offset="50%" stopColor="#f6b970" stopOpacity="0.68" />
          <stop offset="100%" stopColor="#d96b45" stopOpacity="0.92" />
        </linearGradient>
      </defs>

      {/* Continuously orbiting holographic ring & luminous satellite dots */}
      <g className={styles.botOrbitGroup}>
        <circle
          cx="16"
          cy="17"
          r="13.5"
          stroke={`url(#${ringGrad})`}
          strokeWidth="1.05"
          strokeDasharray="15 7 4 7"
          strokeLinecap="round"
        />
        <circle cx="29.5" cy="17" r="1.65" fill="#64f3ff" />
        <circle cx="2.5" cy="17" r="1.25" fill="#ffd282" />
      </g>

      {/* Gently levitating bot head & antenna assembly */}
      <g className={styles.botFloat}>
        {/* Expanding antenna signal wave */}
        <circle
          cx="16"
          cy="4.7"
          r="2.4"
          stroke="#64f3ff"
          strokeWidth="1"
          fill="none"
          className={styles.botSignalWave}
        />

        {/* Antenna & glowing energy tip */}
        <path
          d="M16 9.8V6.2"
          stroke="#e8d8c8"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle
          cx="16"
          cy="4.7"
          r="2.35"
          fill={`url(#${nodeGrad})`}
          className={styles.botNode}
        />

        {/* Side ear-receiver nodes (warm terracotta accent) */}
        <rect x="4.5" y="14.2" width="2.4" height="6.6" rx="1.2" fill="#d96b45" />
        <rect x="25.1" y="14.2" width="2.4" height="6.6" rx="1.2" fill="#d96b45" />

        {/* Cyber-bot rounded head */}
        <rect
          x="6.5"
          y="9.5"
          width="19"
          height="15.8"
          rx="6.2"
          fill={`url(#${headGrad})`}
          stroke="#fffaf3"
          strokeOpacity="0.72"
          strokeWidth="0.75"
        />

        {/* Deep obsidian glossy glass visor */}
        <rect
          x="8.8"
          y="12.2"
          width="14.4"
          height="10.2"
          rx="4"
          fill={`url(#${visorGrad})`}
          stroke="#4cc9f0"
          strokeOpacity="0.48"
          strokeWidth="0.7"
        />

        {/* Holographic cyan/gold scan beam clipped inside visor */}
        <g clipPath={`url(#${visorClip})`}>
          <rect
            x="2"
            y="10.5"
            width="6.2"
            height="14"
            fill={`url(#${scanGrad})`}
            className={styles.botScanBeam}
          />
        </g>

        {/* Top glass sheen */}
        <path
          d="M11 13.7H21"
          stroke="#ffffff"
          strokeOpacity="0.24"
          strokeWidth="1"
          strokeLinecap="round"
        />

        {/* Luminous cyan AI eyes with natural blink + friendly LED micro-smile */}
        <g className={styles.botEyes}>
          <g className={styles.botEyeBlink}>
            <rect x="11.2" y="15.1" width="3.1" height="3.6" rx="1.55" fill={`url(#${eyeGlow})`} />
            <rect x="17.7" y="15.1" width="3.1" height="3.6" rx="1.55" fill={`url(#${eyeGlow})`} />
            <circle cx="12.2" cy="16.1" r="0.65" fill="#ffffff" />
            <circle cx="18.7" cy="16.1" r="0.65" fill="#ffffff" />
          </g>
          <path
            d="M13.9 20.3C14.7 21 17.3 21 18.1 20.3"
            stroke="#ffd58a"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}

export default function LibraryBookAgent({
  locale: propLocale,
  floatingTrigger = true,
}: Props) {
  const { locale: appLocale } = useLocale();
  const locale: BookAgentLocale = propLocale ?? appLocale;
  const copy = COPY[locale];
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [docked, setDocked] = useState(false);
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null);
  const [flight, setFlight] = useState<BookAgentFlightCoords | null>(null);
  const [justLanded, setJustLanded] = useState(false);
  const [floatingLanded, setFloatingLanded] = useState(false);
  const [customPos, setCustomPos] = useState<FloatingPos | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const orbRef = useRef<HTMLSpanElement>(null);
  const slotElRef = useRef<HTMLElement | null>(null);
  const customPosRef = useRef<FloatingPos | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const restoreOnCloseRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const flightTimerRef = useRef<number | null>(null);
  const landingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncSlot = () => {
      const slot = floatingTrigger
        ? document.querySelector<HTMLElement>("[data-book-agent-slot]")
        : null;
      slotElRef.current = slot;
      setSlotEl(slot);
      try {
        const storedDocked =
          window.localStorage.getItem(BOOK_AGENT_DOCKED_STORAGE_KEY) === "1";
        setDocked(Boolean(storedDocked && slot));
      } catch {
        setDocked(false);
      }
    };
    syncSlot();
    const frame = window.requestAnimationFrame(syncSlot);
    try {
      const rawPos = window.localStorage.getItem(BOOK_AGENT_POS_STORAGE_KEY);
      if (rawPos) {
        const parsed = JSON.parse(rawPos) as Partial<FloatingPos> | null;
        if (
          parsed &&
          typeof parsed.x === "number" &&
          Number.isFinite(parsed.x) &&
          typeof parsed.y === "number" &&
          Number.isFinite(parsed.y)
        ) {
          const clamped = clampFloatingPosition(
            { x: parsed.x, y: parsed.y },
            getFloatingOrbSize(),
          );
          customPosRef.current = clamped;
          setCustomPos(clamped);
        }
      }
    } catch {
      // Storage may be blocked in embedded browsers; fall back to default state.
    }
    setHydrated(true);
    return () => window.cancelAnimationFrame(frame);
  }, [floatingTrigger]);

  useEffect(() => {
    const handleOpenEvent = () => {
      restoreOnCloseRef.current = false;
      setOpen(true);
    };
    window.addEventListener(BOOK_AGENT_OPEN_EVENT, handleOpenEvent);
    return () => window.removeEventListener(BOOK_AGENT_OPEN_EVENT, handleOpenEvent);
  }, []);

  useEffect(() => {
    const handleResize = () => {
      if (!customPosRef.current) return;
      const clamped = clampFloatingPosition(
        customPosRef.current,
        getFloatingOrbSize(),
      );
      if (
        clamped.x !== customPosRef.current.x ||
        clamped.y !== customPosRef.current.y
      ) {
        customPosRef.current = clamped;
        setCustomPos(clamped);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    return () => {
      if (flightTimerRef.current !== null) {
        window.clearTimeout(flightTimerRef.current);
      }
      if (landingTimerRef.current !== null) {
        window.clearTimeout(landingTimerRef.current);
      }
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setKeyboardOpen(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeAgentPanel();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    // Only auto-focus on desktop fine pointers; on iOS Safari programmatic focus
    // inside a timer fights the touch gesture and shifts the fixed sheet viewport.
    const isFinePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const focusTimer = isFinePointer
      ? window.setTimeout(() => {
          inputRef.current?.focus();
        }, 60)
      : null;

    const isMobileViewport = window.innerWidth <= 680;
    const savedScrollY = window.scrollY;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    if (isMobileViewport) {
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
    }

    let lastHeight = window.visualViewport
      ? Math.round(window.visualViewport.height)
      : window.innerHeight;
    const syncTimers: number[] = [];

    const clearSyncTimers = () => {
      while (syncTimers.length > 0) {
        const id = syncTimers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };

    const applyViewportMetrics = (recenterScroll: boolean) => {
      const panel = panelRef.current;
      const vv = window.visualViewport;
      if (!panel || !vv) return;
      const nextHeight = Math.round(vv.height);
      const kbOpen = window.innerHeight - nextHeight > 120;
      panel.style.setProperty("--agent-vv-height", `${nextHeight}px`);
      setKeyboardOpen((prev) => (prev === kbOpen ? prev : kbOpen));
      // One-shot reset after keyboard transition (never attached to `scroll` events,
      // so Safari cannot enter a ping-pong jitter loop).
      if (recenterScroll && isMobileViewport && window.scrollY !== savedScrollY) {
        window.scrollTo(0, savedScrollY);
      }
    };

    const handleViewportResize = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const nextHeight = Math.round(vv.height);
      const delta = Math.abs(nextHeight - lastHeight);
      lastHeight = nextHeight;
      applyViewportMetrics(delta >= 40);
    };

    const handleInputFocusOrBlur = () => {
      clearSyncTimers();
      // Let iOS Safari finish its keyboard slide, then align once cleanly.
      syncTimers.push(window.setTimeout(() => applyViewportMetrics(true), 140));
      syncTimers.push(window.setTimeout(() => applyViewportMetrics(true), 360));
    };

    applyViewportMetrics(false);
    const vv = window.visualViewport;
    const inputEl = inputRef.current;
    vv?.addEventListener("resize", handleViewportResize);
    inputEl?.addEventListener("focus", handleInputFocusOrBlur);
    inputEl?.addEventListener("blur", handleInputFocusOrBlur);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      clearSyncTimers();
      vv?.removeEventListener("resize", handleViewportResize);
      inputEl?.removeEventListener("focus", handleInputFocusOrBlur);
      inputEl?.removeEventListener("blur", handleInputFocusOrBlur);
      if (isMobileViewport) {
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overflow = prevBodyOverflow;
        if (window.scrollY !== savedScrollY) {
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const container = bodyRef.current;
    if (container) {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    }
  }, [open, turns, loading]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function submitQuery(rawQuery: string) {
    const query = rawQuery.trim();
    if (!query || loading) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const history = turns
      .filter((turn) => turn.reply)
      .slice(-2)
      .flatMap((turn) => [
        { role: "user" as const, content: turn.query.slice(0, 220) },
        { role: "assistant" as const, content: (turn.reply ?? "").slice(0, 220) },
      ]);

    const turnId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setTurns((prev) => [...prev, { id: turnId, query }]);
    setInput("");
    setLoading(true);

    try {
      const response = await fetch("/api/library/agent", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, locale, history }),
      });

      const data = (await response.json().catch(() => null)) as
        | (BookAgentResponsePayload & { error?: string })
        | null;

      if (!response.ok || !data || typeof data.reply !== "string") {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === turnId
              ? { ...turn, error: data?.error || copy.networkError }
              : turn,
          ),
        );
        return;
      }

      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === turnId
            ? {
                ...turn,
                reply: data.reply,
                recommendations: data.recommendations,
                createSuggestion: data.createSuggestion,
              }
            : turn,
        ),
      );
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return;
      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === turnId ? { ...turn, error: copy.networkError } : turn,
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuery(input);
  }

  function persistDocked(next: boolean) {
    try {
      if (next) {
        window.localStorage.setItem(BOOK_AGENT_DOCKED_STORAGE_KEY, "1");
      } else {
        window.localStorage.removeItem(BOOK_AGENT_DOCKED_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors; state still updates in memory.
    }
  }

  function openAgentPanel(fromDocked: boolean) {
    restoreOnCloseRef.current = fromDocked;
    setOpen(true);
  }

  function closeAgentPanel() {
    setOpen(false);
    if (!restoreOnCloseRef.current) return;
    restoreOnCloseRef.current = false;

    const currentSlot =
      slotElRef.current && document.contains(slotElRef.current)
        ? slotElRef.current
        : document.querySelector<HTMLElement>("[data-book-agent-slot]");
    const start = currentSlot
      ? measureSlotTarget(currentSlot)
      : { x: window.innerWidth - 120, y: 34 };

    persistDocked(false);
    setDocked(false);
    setJustLanded(false);

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      return;
    }

    const end = measureFloatingOrbTarget(customPosRef.current);
    setFlight(buildBookAgentFlightArc(start.x, start.y, end.x, end.y));

    if (flightTimerRef.current !== null) {
      window.clearTimeout(flightTimerRef.current);
    }
    flightTimerRef.current = window.setTimeout(() => {
      flightTimerRef.current = null;
      setFlight(null);
      setFloatingLanded(true);

      if (landingTimerRef.current !== null) {
        window.clearTimeout(landingTimerRef.current);
      }
      landingTimerRef.current = window.setTimeout(() => {
        landingTimerRef.current = null;
        setFloatingLanded(false);
      }, LANDING_DURATION_MS);
    }, FLIGHT_DURATION_MS);
  }

  function handleDock() {
    if (flight) return;
    const targetSlot =
      slotEl && document.contains(slotEl)
        ? slotEl
        : document.querySelector<HTMLElement>("[data-book-agent-slot]");
    if (!targetSlot) return;
    if (targetSlot !== slotEl) {
      slotElRef.current = targetSlot;
      setSlotEl(targetSlot);
    }

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      persistDocked(true);
      setDocked(true);
      return;
    }

    const orbRect = orbRef.current?.getBoundingClientRect();
    const fallbackStart = measureFloatingOrbTarget(customPosRef.current);
    const startX =
      orbRect && orbRect.width > 0
        ? orbRect.left + orbRect.width / 2
        : fallbackStart.x;
    const startY =
      orbRect && orbRect.height > 0
        ? orbRect.top + orbRect.height / 2
        : fallbackStart.y;
    const target = measureSlotTarget(targetSlot);

    setFlight(buildBookAgentFlightArc(startX, startY, target.x, target.y));

    if (flightTimerRef.current !== null) {
      window.clearTimeout(flightTimerRef.current);
    }
    flightTimerRef.current = window.setTimeout(() => {
      flightTimerRef.current = null;
      setFlight(null);
      persistDocked(true);
      setDocked(true);
      setJustLanded(true);

      if (landingTimerRef.current !== null) {
        window.clearTimeout(landingTimerRef.current);
      }
      landingTimerRef.current = window.setTimeout(() => {
        landingTimerRef.current = null;
        setJustLanded(false);
      }, LANDING_DURATION_MS);
    }, FLIGHT_DURATION_MS);
  }

  function persistFloatingPos(pos: FloatingPos) {
    try {
      window.localStorage.setItem(BOOK_AGENT_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      // Ignore storage errors; position remains active in memory.
    }
  }

  function handleOrbPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      orbSize: Math.round(rect.width) || getFloatingOrbSize(),
      active: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported in the current environment.
    }
  }

  function handleOrbPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;

    const dx = event.clientX - session.startClientX;
    const dy = event.clientY - session.startClientY;

    if (!session.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      session.active = true;
      setIsDragging(true);
    }

    const next = clampFloatingPosition(
      { x: session.startLeft + dx, y: session.startTop + dy },
      session.orbSize,
    );
    customPosRef.current = next;
    setCustomPos(next);
  }

  function finishOrbDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors.
    }

    if (session.active) {
      setIsDragging(false);
      if (customPosRef.current) {
        persistFloatingPos(customPosRef.current);
      }
      suppressClickRef.current = true;
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickTimerRef.current = null;
        suppressClickRef.current = false;
      }, 120);
    }
  }

  function handleOrbClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    openAgentPanel(false);
  }

  function handleDockFromDrawer() {
    restoreOnCloseRef.current = false;
    setOpen(false);
    handleDock();
  }

  function handleReset() {
    abortRef.current?.abort();
    setLoading(false);
    setTurns([]);
    setInput("");
    inputRef.current?.focus();
  }

  const showFloating =
    floatingTrigger && hydrated && !open && !flight && (!docked || !slotEl);
  const showDocked = floatingTrigger && hydrated && docked && Boolean(slotEl);

  const flightStyle: CSSProperties | undefined = flight
    ? ({
        "--fly-x0": `${flight.p0x}px`,
        "--fly-y0": `${flight.p0y}px`,
        "--fly-x1": `${flight.p1x}px`,
        "--fly-y1": `${flight.p1y}px`,
        "--fly-x2": `${flight.p2x}px`,
        "--fly-y2": `${flight.p2y}px`,
        "--fly-x3": `${flight.p3x}px`,
        "--fly-y3": `${flight.p3y}px`,
        "--fly-x4": `${flight.p4x}px`,
        "--fly-y4": `${flight.p4y}px`,
      } as CSSProperties)
    : undefined;

  const floatingWrapStyle: CSSProperties | undefined = customPos
    ? {
        left: `${customPos.x}px`,
        top: `${customPos.y}px`,
        right: "auto",
        bottom: "auto",
      }
    : undefined;

  return (
    <>
      {showFloating && (
        <div
          className={`${styles.triggerWrap} ${
            isDragging ? styles.triggerWrapDragging : ""
          }`}
          style={floatingWrapStyle}
        >
          <div className={styles.triggerOrbGroup}>
            <button
              type="button"
              className={`${styles.triggerMainBtn} ${
                floatingLanded ? styles.floatingLanded : ""
              } ${isDragging ? styles.triggerMainBtnDragging : ""}`}
              onClick={handleOrbClick}
              onPointerDown={handleOrbPointerDown}
              onPointerMove={handleOrbPointerMove}
              onPointerUp={finishOrbDrag}
              onPointerCancel={finishOrbDrag}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={copy.dockedAria}
              title={copy.title}
            >
              <span
                ref={orbRef}
                className={styles.triggerIcon}
                aria-hidden="true"
              >
                <AiBotIcon size={32} />
              </span>
            </button>
            {slotEl && (
              <button
                type="button"
                className={styles.triggerDismissBtn}
                onClick={handleDock}
                aria-label={copy.dockAria}
                title={copy.dockAria}
              >
                <X size={11} weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {flight &&
        createPortal(
          <div
            className={styles.flyingOrb}
            style={flightStyle}
            aria-hidden="true"
          >
            <span className={styles.flyingTrail} />
            <span className={styles.flyingCore}>
              <AiBotIcon size={24} />
            </span>
          </div>,
          document.body,
        )}

      {showDocked &&
        slotEl &&
        createPortal(
          <button
            type="button"
            className={`${styles.dockedBtn} ${
              justLanded ? styles.dockedBtnLanded : ""
            }`}
            onClick={() => openAgentPanel(true)}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={copy.dockedAria}
            title={copy.title}
          >
            <i className={styles.dockedOrb} aria-hidden="true">
              <AiBotIcon size={22} />
            </i>
          </button>,
          slotEl,
        )}

      {open &&
        createPortal(
          <>
            <div
              className={styles.backdrop}
              aria-hidden="true"
              onClick={closeAgentPanel}
            />
            <aside
              ref={panelRef}
              className={styles.panel}
              data-keyboard-open={keyboardOpen ? "true" : undefined}
              role="dialog"
              aria-modal="true"
              aria-labelledby={headingId}
              lang={locale === "en" ? "en" : "zh-CN"}
            >
            <header className={styles.header}>
              <div className={styles.headerTitleWrap}>
                <span className={styles.headerBadge} aria-hidden="true">
                  <AiBotIcon size={28} />
                </span>
                <div className={styles.headerText}>
                  <h2 id={headingId}>{copy.title}</h2>
                  <p>{copy.subtitle}</p>
                </div>
              </div>
              <div className={styles.headerActions}>
                {floatingTrigger && slotEl && !docked && (
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.drawerDockBtn}`}
                    onClick={handleDockFromDrawer}
                    aria-label={copy.dockToSearchAria}
                    title={copy.dockToSearchAria}
                  >
                    <ArrowLineUp size={18} />
                  </button>
                )}
                {turns.length > 0 && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={handleReset}
                    aria-label={copy.resetAria}
                    title={copy.resetAria}
                  >
                    <ArrowCounterClockwise size={18} />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={closeAgentPanel}
                  aria-label={copy.closeAria}
                  title={copy.closeAria}
                >
                  <X size={20} />
                </button>
              </div>
            </header>

            <div className={styles.body} ref={bodyRef}>
              <div className={styles.welcomeBox}>
                <p className={styles.welcomeLead}>{copy.welcome}</p>
                <p className={styles.starterLabel}>{copy.starterHeading}</p>
                <div className={styles.starterGrid}>
                  {copy.starters.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      className={styles.starterChip}
                      disabled={loading}
                      onClick={() => void submitQuery(starter)}
                    >
                      <span>{starter}</span>
                    </button>
                  ))}
                </div>
              </div>

              {turns.length > 0 && (
                <div className={styles.turnList}>
                  {turns.map((turn) => (
                    <div key={turn.id} className={styles.assistantBlock}>
                      <div className={styles.userRow}>
                        <div className={styles.userBubble}>{turn.query}</div>
                      </div>

                      {turn.error && (
                        <div className={styles.errorBox} role="alert">
                          {turn.error}
                        </div>
                      )}

                      {turn.reply && (
                        <>
                          <div className={styles.assistantBubble}>
                            {turn.reply}
                          </div>

                          {turn.recommendations &&
                            turn.recommendations.length > 0 && (
                              <div className={styles.recList}>
                                {turn.recommendations.map((rec) => (
                                  <Link
                                    key={rec.contentId}
                                    href={rec.href}
                                    className={styles.recCard}
                                    onClick={() => setOpen(false)}
                                  >
                                    <span
                                      className={styles.recThumb}
                                      aria-hidden="true"
                                    >
                                      {rec.coverImage ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={rec.coverImage} alt="" />
                                      ) : (
                                        <BookOpenText
                                          size={24}
                                          weight="duotone"
                                        />
                                      )}
                                    </span>
                                    <div className={styles.recContent}>
                                      <div className={styles.recTitleRow}>
                                        <h3 className={styles.recTitle}>
                                          {rec.title}
                                        </h3>
                                        <ArrowRight
                                          size={15}
                                          weight="bold"
                                          className={styles.recArrow}
                                          aria-hidden="true"
                                        />
                                      </div>
                                      <div className={styles.recMeta}>
                                        <span className={styles.recTag}>
                                          {rec.seriesTitle}
                                        </span>
                                        <span className={styles.recTag}>
                                          {rec.ageLabel}
                                        </span>
                                      </div>
                                      <p className={styles.recReason}>
                                        {rec.reason}
                                      </p>
                                      {rec.coReadingTip && (
                                        <p className={styles.recTip}>
                                          {rec.coReadingTip}
                                        </p>
                                      )}
                                    </div>
                                  </Link>
                                ))}
                              </div>
                            )}

                          {turn.createSuggestion && (
                            <div className={styles.createCard}>
                              <div className={styles.createCardHeader}>
                                <MagicWand size={16} weight="duotone" aria-hidden="true" />
                                <span>{turn.createSuggestion.label}</span>
                              </div>
                              <p className={styles.createPromptPreview}>
                                “{turn.createSuggestion.prompt}”
                              </p>
                              <a
                                data-agent-create=""
                                href={turn.createSuggestion.href}
                                className={styles.createCtaLink}
                                onClick={() => setOpen(false)}
                              >
                                <span>{copy.createCta}</span>
                                <ArrowRight size={14} weight="bold" aria-hidden="true" />
                              </a>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {loading && (
                <div className={styles.loadingRow} role="status" aria-live="polite">
                  <span className={styles.dots} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>{copy.loading}</span>
                </div>
              )}
            </div>

            <footer className={styles.footer}>
              <form
                className={styles.form}
                onSubmit={handleSubmit}
                onClick={(event) => {
                  const target = event.target as HTMLElement | null;
                  if (!target?.closest("button")) {
                    inputRef.current?.focus();
                  }
                }}
              >
                <input
                  ref={inputRef}
                  type="text"
                  enterKeyHint="send"
                  autoComplete="off"
                  className={styles.input}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder={copy.placeholder}
                  maxLength={300}
                  disabled={loading}
                  aria-label={copy.placeholder}
                />
                <button
                  type="submit"
                  className={styles.sendBtn}
                  disabled={loading || !input.trim()}
                  aria-label={copy.sendAria}
                >
                  <PaperPlaneTilt size={16} weight="fill" />
                </button>
              </form>
              <p className={styles.scopeNote}>{copy.scopeNote}</p>
            </footer>
          </aside>
        </>,
        document.body,
      )}
    </>
  );
}
