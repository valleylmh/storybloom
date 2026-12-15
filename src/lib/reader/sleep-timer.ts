import { getSharedAudioElement } from "@/lib/reader/shared-audio-element";

export type SleepTimerMode = "off" | "duration" | "books";

export type SleepTimerPresetId =
  | "off"
  | "book-1"
  | "book-2"
  | "min-15"
  | "min-30"
  | "min-45"
  | "min-60";

export type SleepTimerOption = {
  id: Exclude<SleepTimerPresetId, "off">;
  label: string;
  shortLabel: string;
  mode: Exclude<SleepTimerMode, "off">;
  minutes?: number;
  books?: number;
  requiresMultiBook?: boolean;
};

export const SLEEP_TIMER_OPTIONS: SleepTimerOption[] = [
  { id: "book-1", label: "播完当前本", shortLabel: "剩1本", mode: "books", books: 1 },
  {
    id: "book-2",
    label: "播完 2 本",
    shortLabel: "剩2本",
    mode: "books",
    books: 2,
    requiresMultiBook: true,
  },
  { id: "min-15", label: "15 分钟", shortLabel: "15:00", mode: "duration", minutes: 15 },
  { id: "min-30", label: "30 分钟", shortLabel: "30:00", mode: "duration", minutes: 30 },
  { id: "min-45", label: "45 分钟", shortLabel: "45:00", mode: "duration", minutes: 45 },
  { id: "min-60", label: "60 分钟", shortLabel: "60:00", mode: "duration", minutes: 60 },
];

export const SLEEP_TIMER_FADE_DURATION_MS = 3_000;
const SLEEP_TIMER_FADE_STEP_MS = 150;
const SLEEP_TIMER_TICK_MS = 1_000;

export const SLEEP_TIMER_TRIGGERED_MESSAGE = "已到定时时间，已为你暂停播放";
export const SLEEP_TIMER_BOOKS_DONE_MESSAGE = "已按定时播完故事，晚安";

export type SleepTimerState = {
  mode: SleepTimerMode;
  presetId: SleepTimerPresetId;
  endsAtMs: number | null;
  remainingMs: number;
  remainingBooks: number;
  fading: boolean;
  triggeredReason: "duration" | "books" | null;
  triggeredAtMs: number | null;
};

const INITIAL_STATE: SleepTimerState = {
  mode: "off",
  presetId: "off",
  endsAtMs: null,
  remainingMs: 0,
  remainingBooks: 0,
  fading: false,
  triggeredReason: null,
  triggeredAtMs: null,
};

type SleepTimerListener = (state: SleepTimerState) => void;
type DurationExpiredHandler = () => void;

type SleepTimerDeps = {
  now: () => number;
  getAudio: () => HTMLAudioElement | null;
  fadeDurationMs: number;
  fadeStepMs: number;
  tickMs: number;
};

const DEFAULT_DEPS: SleepTimerDeps = {
  now: () => Date.now(),
  getAudio: () => getSharedAudioElement(),
  fadeDurationMs: SLEEP_TIMER_FADE_DURATION_MS,
  fadeStepMs: SLEEP_TIMER_FADE_STEP_MS,
  tickMs: SLEEP_TIMER_TICK_MS,
};

function safeSetVolume(audio: HTMLAudioElement | null, volume: number) {
  if (!audio) return;
  try {
    audio.volume = Math.max(0, Math.min(1, volume));
  } catch {
    // Some mobile webviews expose volume as read-only.
  }
}

export function formatSleepTimerDuration(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatSleepTimerCompact(state: SleepTimerState): string | null {
  if (state.mode === "duration") {
    return formatSleepTimerDuration(state.remainingMs);
  }
  if (state.mode === "books" && state.remainingBooks > 0) {
    return `剩${state.remainingBooks}本`;
  }
  return null;
}

export function formatSleepTimerStatusText(state: SleepTimerState): string {
  if (state.fading) {
    return "正在温和淡出…";
  }
  if (state.mode === "duration") {
    return `剩余 ${formatSleepTimerDuration(state.remainingMs)} 后温和暂停`;
  }
  if (state.mode === "books") {
    return state.remainingBooks <= 1
      ? "播完当前本后停止"
      : `播完 ${state.remainingBooks} 本后停止`;
  }
  return "未开启";
}

/**
 * In bedtime mode, default playback stops after the current book.
 * When the user explicitly sets a duration timer or a multi-book count (> 1),
 * allow continuous series playback until the sleep timer finishes.
 */
export function sleepTimerAllowsBedtimeContinuous(state: SleepTimerState): boolean {
  if (state.mode === "duration") return true;
  if (state.mode === "books" && state.remainingBooks > 1) return true;
  return false;
}

export class SleepTimerController {
  private deps: SleepTimerDeps;
  private state: SleepTimerState = { ...INITIAL_STATE };
  private listeners = new Set<SleepTimerListener>();
  private expiredHandlers = new Set<DurationExpiredHandler>();
  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private fadeHandle: ReturnType<typeof setInterval> | null = null;
  private fadeAudio: HTMLAudioElement | null = null;
  private fadeRestoreVolume = 1;
  private fadeStartedAtMs = 0;
  private lastEmittedSecond = -1;
  private lastPresetId: Exclude<SleepTimerPresetId, "off"> = "min-15";
  private visibilityBound = false;

  constructor(deps: Partial<SleepTimerDeps> = {}) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
  }

  private ensureVisibilitySync() {
    if (this.visibilityBound || typeof document === "undefined") return;
    this.visibilityBound = true;
    const handleWake = () => {
      if (document.visibilityState === "visible") {
        this.syncClock();
      }
    };
    document.addEventListener("visibilitychange", handleWake);
    if (typeof window !== "undefined") {
      window.addEventListener("pageshow", handleWake);
    }
  }

  getState(): SleepTimerState {
    if (this.state.mode === "duration" && this.state.endsAtMs !== null) {
      const remainingMs = Math.max(0, this.state.endsAtMs - this.deps.now());
      return { ...this.state, remainingMs };
    }
    return { ...this.state };
  }

  subscribe(listener: SleepTimerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onDurationExpired(handler: DurationExpiredHandler): () => void {
    this.expiredHandlers.add(handler);
    return () => {
      this.expiredHandlers.delete(handler);
    };
  }

  private emit() {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private stopTickTimer() {
    if (this.tickHandle !== null) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private cancelFade(restoreVolume = true) {
    if (this.fadeHandle !== null) {
      clearInterval(this.fadeHandle);
      this.fadeHandle = null;
    }
    if (restoreVolume && this.fadeAudio) {
      safeSetVolume(this.fadeAudio, this.fadeRestoreVolume);
    }
    this.fadeAudio = null;
    this.fadeRestoreVolume = 1;
  }

  setPreset(presetId: SleepTimerPresetId) {
    if (presetId === "off") {
      this.clear();
      return;
    }
    const option = SLEEP_TIMER_OPTIONS.find((item) => item.id === presetId);
    if (!option) return;

    this.lastPresetId = option.id;
    this.stopTickTimer();
    this.cancelFade(true);

    if (option.mode === "books") {
      this.state = {
        mode: "books",
        presetId: option.id,
        endsAtMs: null,
        remainingMs: 0,
        remainingBooks: option.books ?? 1,
        fading: false,
        triggeredReason: null,
        triggeredAtMs: null,
      };
      this.emit();
      return;
    }

    const durationMs = (option.minutes ?? 15) * 60 * 1000;
    const endsAtMs = this.deps.now() + durationMs;
    this.lastEmittedSecond = Math.ceil(durationMs / 1000);
    this.state = {
      mode: "duration",
      presetId: option.id,
      endsAtMs,
      remainingMs: durationMs,
      remainingBooks: 0,
      fading: false,
      triggeredReason: null,
      triggeredAtMs: null,
    };
    this.ensureVisibilitySync();
    this.startTickLoop();
    this.emit();
  }

  toggle(allowMultiBook = true) {
    if (this.state.mode !== "off") {
      this.clear();
      return;
    }
    const nextPreset =
      !allowMultiBook && this.lastPresetId === "book-2"
        ? "min-15"
        : this.lastPresetId;
    this.setPreset(nextPreset);
  }

  clear(options: { keepTriggeredNotice?: boolean } = {}) {
    this.stopTickTimer();
    this.cancelFade(true);
    this.lastEmittedSecond = -1;
    const keepNotice = Boolean(options.keepTriggeredNotice);
    const nextState: SleepTimerState = {
      ...INITIAL_STATE,
      triggeredReason: keepNotice ? this.state.triggeredReason : null,
      triggeredAtMs: keepNotice ? this.state.triggeredAtMs : null,
    };
    const changed =
      this.state.mode !== nextState.mode ||
      this.state.presetId !== nextState.presetId ||
      this.state.remainingBooks !== nextState.remainingBooks ||
      this.state.fading !== nextState.fading ||
      this.state.triggeredReason !== nextState.triggeredReason;
    this.state = nextState;
    if (changed) {
      this.emit();
    }
  }

  clearTriggeredNotice() {
    if (!this.state.triggeredReason) return;
    this.state = {
      ...this.state,
      triggeredReason: null,
      triggeredAtMs: null,
    };
    this.emit();
  }

  syncClock() {
    if (this.state.mode !== "duration" || this.state.endsAtMs === null) return;
    if (this.state.fading) {
      this.stepFade();
      return;
    }

    const now = this.deps.now();
    const remainingMs = Math.max(0, this.state.endsAtMs - now);
    this.state.remainingMs = remainingMs;
    if (remainingMs <= 0) {
      this.lastEmittedSecond = 0;
      this.beginDurationExpiry(now);
      return;
    }
    const nextSecond = Math.ceil(remainingMs / 1000);
    if (nextSecond !== this.lastEmittedSecond) {
      this.lastEmittedSecond = nextSecond;
      this.emit();
    }
  }

  /**
   * Called when a book finishes its final page.
   * Returns `true` when playback must stop now (do not advance to next book).
   */
  consumeBookCompleted(): boolean {
    if (this.state.mode === "duration" && this.state.endsAtMs !== null) {
      if (this.state.fading || this.deps.now() >= this.state.endsAtMs) {
        this.finalizeDurationExpiry();
        return true;
      }
      return false;
    }

    if (this.state.mode !== "books") {
      return false;
    }

    const nextRemaining = Math.max(0, this.state.remainingBooks - 1);
    if (nextRemaining <= 0) {
      this.stopTickTimer();
      this.cancelFade(true);
      this.state = {
        ...INITIAL_STATE,
        triggeredReason: "books",
        triggeredAtMs: this.deps.now(),
      };
      this.emit();
      return true;
    }

    this.state = {
      ...this.state,
      remainingBooks: nextRemaining,
    };
    this.emit();
    return false;
  }

  private startTickLoop() {
    this.stopTickTimer();
    this.tickHandle = setInterval(() => {
      this.syncClock();
    }, this.deps.tickMs);
  }

  private beginDurationExpiry(now = this.deps.now()) {
    this.stopTickTimer();
    const endsAtMs = this.state.endsAtMs ?? now;
    const overdueMs = Math.max(0, now - endsAtMs);
    const audio = this.deps.getAudio();
    const currentVolume =
      audio && typeof audio.volume === "number" && Number.isFinite(audio.volume)
        ? Math.max(0, Math.min(1, audio.volume))
        : null;
    const missedFadeWindow =
      this.deps.fadeDurationMs <= 0 || overdueMs >= this.deps.fadeDurationMs;
    const isSilenced = Boolean(audio?.muted) || currentVolume === 0;
    const canFade =
      Boolean(audio) &&
      !audio!.paused &&
      !audio!.ended &&
      !missedFadeWindow &&
      !isSilenced;

    if (!canFade || !audio) {
      this.finalizeDurationExpiry();
      return;
    }

    const initialVolume = currentVolume ?? 1;
    this.fadeAudio = audio;
    this.fadeRestoreVolume = initialVolume;
    this.fadeStartedAtMs = endsAtMs;
    this.state = {
      ...this.state,
      remainingMs: 0,
      fading: true,
    };
    if (overdueMs > 0) {
      const ratio = Math.max(0, 1 - overdueMs / this.deps.fadeDurationMs);
      safeSetVolume(audio, initialVolume * ratio);
    }
    this.emit();

    this.fadeHandle = setInterval(() => {
      this.stepFade();
    }, this.deps.fadeStepMs);
  }

  private stepFade() {
    const elapsed = this.deps.now() - this.fadeStartedAtMs;
    if (elapsed >= this.deps.fadeDurationMs || !this.fadeAudio || this.fadeAudio.paused) {
      this.finalizeDurationExpiry();
      return;
    }
    const ratio = Math.max(0, 1 - elapsed / this.deps.fadeDurationMs);
    safeSetVolume(this.fadeAudio, this.fadeRestoreVolume * ratio);
  }

  private finalizeDurationExpiry() {
    this.stopTickTimer();
    const audioToRestore = this.fadeAudio;
    const restoreVolume = this.fadeRestoreVolume;
    this.cancelFade(false);

    this.state = {
      ...INITIAL_STATE,
      triggeredReason: "duration",
      triggeredAtMs: this.deps.now(),
    };
    this.emit();

    for (const handler of Array.from(this.expiredHandlers)) {
      try {
        handler();
      } catch {
        // Keep other listeners running.
      }
    }

    // Restore volume only if we actively faded this audio element so pausing
    // without a fade never boosts a 0/muted or custom volume back to 1.
    if (audioToRestore) {
      safeSetVolume(audioToRestore, restoreVolume);
    }
  }
}

export const sleepTimer = new SleepTimerController();
