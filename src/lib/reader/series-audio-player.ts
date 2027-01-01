import type { BrowserNarrationMode } from "@/lib/browser-narration";
import { createPageNarration, type PageAudio, type PageNarration } from "@/lib/reader/page-narration";
import {
  calculateReadingProgressPercent,
  getReadingProgress,
  saveReadingProgress,
  type ReadingProgressRecord,
} from "@/lib/reading-progress";
import { BookAudioTransport, type BookAudio } from "@/lib/reader/book-audio-transport";
import {
  cyclePlaybackOrderMode as nextPlaybackOrderMode,
  formatNextBookAnnouncement,
  getBookAudioForMode,
  parsePlaybackOrderMode,
  PLAYBACK_ORDER_MODE_STORAGE_KEY,
  resolveNextSeriesBook,
  resolvePreviousSeriesBook,
  type PlaybackOrderMode,
  type SeriesPlaylistItem,
} from "@/lib/reader/continuous-playback";
import {
  getReadyAnnouncementUrl,
  invalidateAnnouncementAudio,
  prefetchAnnouncementAudio,
} from "@/lib/reader/next-book-announcement";
import {
  getPreparedNextBookAudio,
  markPreparedBundleActive,
  prefetchNextBookAudioBundle,
  type PreparedNextBookAudio,
} from "@/lib/reader/next-book-bundle";
import type { PlaybackError } from "@/lib/reader/playback-machine";
import {
  clearAudioElementHandlers,
  clearMediaSession,
  getSharedAudioElement,
  updateMediaSession,
  updateMediaSessionPosition,
} from "@/lib/reader/shared-audio-element";
import {
  SLEEP_TIMER_BOOKS_DONE_MESSAGE,
  SLEEP_TIMER_TRIGGERED_MESSAGE,
  sleepTimer as globalSleepTimer,
  type SleepTimerController,
} from "@/lib/reader/sleep-timer";
import type { StoryPage } from "@/types";

export type SeriesFamilyVoiceConfig = {
  familyCharacterId: string;
  familyVoiceRevision?: string;
  accessToken: string;
  label: string;
};

function wholeBookReadyMessage(mode: BrowserNarrationMode): string {
  if (mode === "en") return "英文连续朗读 · 已准备好";
  if (mode === "zh-en") return "中英双语连续朗读 · 已准备好";
  return "中文连续朗读 · 已准备好";
}

function wholeBookErrorMessage(mode: BrowserNarrationMode): string {
  if (mode === "en") return "英文音频加载失败，请检查网络后重试。";
  if (mode === "zh-en") return "中英双语音频加载失败，请检查网络后重试。";
  return "中文音频加载失败，请检查网络后重试。";
}

function isPlayableForMode(
  item: SeriesPlaylistItem | undefined,
  mode: BrowserNarrationMode,
  hasFamilyVoice: boolean,
): item is SeriesPlaylistItem {
  if (!item) return false;
  if (!hasFamilyVoice && getBookAudioForMode(item, mode)) return true;
  return Boolean(item.pages?.length);
}

export type SeriesPlayerPhase =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "announcing"
  | "ended"
  | "error";

export type SeriesPlayerState = {
  bookId: string | null;
  bookTitle: string;
  bookHref: string;
  bookCover?: string;
  seriesTitle?: string;
  languageMode: BrowserNarrationMode;
  familyCharacterId: string | null;
  voiceLabel: string | null;
  familyVoiceFailed: boolean;
  pageIndex: number;
  totalPages: number;
  positionMs: number;
  durationMs: number;
  bookProgressRatio: number;
  hasPreviousBook: boolean;
  hasNextBook: boolean;
  playlist: SeriesPlaylistItem[];
  phase: SeriesPlayerPhase;
  autoAdvance: boolean;
  continuousPlayback: boolean;
  playbackOrderMode: PlaybackOrderMode;
  pendingTarget: SeriesPlaylistItem | null;
  announcementText: string | null;
  announcementPlaying: boolean;
  announcementMode: BrowserNarrationMode;
  handoffOnly: boolean;
  message: string | null;
  error: PlaybackError | null;
};

export const STORYBLOOM_MINI_PLAYER_STORAGE_KEY = "storybloom.mini-player.v1";
const MINI_PLAYER_PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MINI_PLAYER_PERSIST_THROTTLE_MS = 2000;

type PersistedMiniPlayerSession = {
  version: 1;
  updatedAt: number;
  book: SeriesPlaylistItem;
  playlist: SeriesPlaylistItem[];
  seriesTitle?: string;
  languageMode: BrowserNarrationMode;
  pageIndex: number;
  totalPages: number;
  positionMs: number;
  durationMs: number;
  bookProgressRatio: number;
  autoAdvance: boolean;
  continuousPlayback: boolean;
  playbackOrderMode?: PlaybackOrderMode;
};

function sanitizePlaylistItemForStorage(
  item: SeriesPlaylistItem,
): SeriesPlaylistItem {
  const cover =
    item.cover && !item.cover.startsWith("data:") ? item.cover : undefined;
  return {
    id: item.id,
    title: item.title,
    ...(item.englishTitle ? { englishTitle: item.englishTitle } : {}),
    ...(item.announcements ? { announcements: item.announcements } : {}),
    href: item.href,
    ...(cover ? { cover } : {}),
    ...(item.chineseAudio ? { chineseAudio: item.chineseAudio } : {}),
    ...(item.englishAudio ? { englishAudio: item.englishAudio } : {}),
    ...(item.bilingualAudio ? { bilingualAudio: item.bilingualAudio } : {}),
    ...(item.storyKey ? { storyKey: item.storyKey } : {}),
    ...(item.contentType ? { contentType: item.contentType } : {}),
  };
}

function getDefaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export type SeriesAudioPlayerDeps = {
  getAudio: () => HTMLAudioElement | null;
  getStorage: () => Storage | null;
  isDocumentHidden: () => boolean;
  getReadyAnnouncementUrl: typeof getReadyAnnouncementUrl;
  prefetchAnnouncement: (
    book: { title: string; englishTitle?: string },
    mode: BrowserNarrationMode,
  ) => Promise<string | null>;
  invalidateAnnouncement: typeof invalidateAnnouncementAudio;
  getPreparedNextBook: typeof getPreparedNextBookAudio;
  prefetchNextBookBundle: (
    book: SeriesPlaylistItem,
    preferCloudAnnouncement: boolean,
  ) => Promise<PreparedNextBookAudio | null>;
  markPreparedBundleActive: typeof markPreparedBundleActive;
  updateMediaSession: typeof updateMediaSession;
  updateMediaSessionPosition: typeof updateMediaSessionPosition;
  clearMediaSession: typeof clearMediaSession;
  getProgress: (
    contentType: "library" | "personalized",
    contentId: string,
  ) => Promise<ReadingProgressRecord | null>;
  saveProgress: (record: ReadingProgressRecord) => Promise<unknown>;
  fetchImpl?: typeof fetch;
  announcementWatchdogMs: number;
  sleepTimer: SleepTimerController;
  random: () => number;
};

const INITIAL_STATE: SeriesPlayerState = {
  bookId: null,
  bookTitle: "",
  bookHref: "",
  bookCover: undefined,
  seriesTitle: undefined,
  languageMode: "zh",
  familyCharacterId: null,
  voiceLabel: null,
  familyVoiceFailed: false,
  pageIndex: 0,
  totalPages: 0,
  positionMs: 0,
  durationMs: 0,
  bookProgressRatio: 0,
  hasPreviousBook: false,
  hasNextBook: false,
  playlist: [],
  phase: "idle",
  autoAdvance: true,
  continuousPlayback: true,
  playbackOrderMode: "list",
  pendingTarget: null,
  announcementText: null,
  announcementPlaying: false,
  announcementMode: "zh",
  handoffOnly: false,
  message: null,
  error: null,
};

const DEFAULT_DEPS: SeriesAudioPlayerDeps = {
  getAudio: getSharedAudioElement,
  getStorage: getDefaultStorage,
  isDocumentHidden: () =>
    typeof document !== "undefined" && document.visibilityState === "hidden",
  getReadyAnnouncementUrl,
  prefetchAnnouncement: (book, mode) => prefetchAnnouncementAudio(book, mode),
  invalidateAnnouncement: invalidateAnnouncementAudio,
  getPreparedNextBook: getPreparedNextBookAudio,
  prefetchNextBookBundle: (book, preferCloudAnnouncement) =>
    prefetchNextBookAudioBundle(book, { preferCloudAnnouncement }),
  markPreparedBundleActive,
  updateMediaSession,
  updateMediaSessionPosition,
  clearMediaSession,
  getProgress: getReadingProgress,
  saveProgress: saveReadingProgress,
  announcementWatchdogMs: 6_000,
  sleepTimer: globalSleepTimer,
  random: () => Math.random(),
};

function clampRatio(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizePathname(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed || "/";
}

export function isLibraryBookDetailPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  const withoutLocale = normalized.startsWith("/en/")
    ? normalized.slice(3)
    : normalized;
  if (!withoutLocale.startsWith("/library/")) return false;
  const segments = withoutLocale.split("/").filter(Boolean);
  if (segments.length !== 3) return false;
  if (segments[1] === "topics") return false;
  return true;
}

export function shouldShowMiniAudioPlayer(
  state: Pick<SeriesPlayerState, "phase" | "bookId" | "bookHref" | "handoffOnly">,
  pathname: string,
): boolean {
  if (
    state.phase === "idle" ||
    state.handoffOnly ||
    !state.bookId ||
    !state.bookHref
  ) {
    return false;
  }
  const normalizedPath = normalizePathname(pathname);
  if (normalizedPath === "/login" || normalizedPath.startsWith("/auth/")) {
    return false;
  }
  if (normalizedPath === normalizePathname(state.bookHref)) {
    return false;
  }
  if (isLibraryBookDetailPath(normalizedPath)) {
    return (
      state.phase === "playing" ||
      state.phase === "announcing" ||
      state.phase === "loading"
    );
  }
  return true;
}

export class SeriesAudioPlayer {
  private deps: SeriesAudioPlayerDeps;
  private state: SeriesPlayerState = { ...INITIAL_STATE };
  private playlist: SeriesPlaylistItem[] = [];
  private currentBookItem: SeriesPlaylistItem | null = null;
  private activePages: StoryPage[] | null = null;
  private activeStoryKey = "";
  private voiceConfig: SeriesFamilyVoiceConfig | null = null;
  private preferCloudTts = true;
  private transport: BookAudioTransport | null = null;
  private perPageAbort: AbortController | null = null;
  private perPageFinishedHandler: (() => boolean) | null = null;
  private sessionId = 0;
  private listeners = new Set<(state: SeriesPlayerState) => void>();
  private claimedBookId: string | null = null;
  private announcementWatchdog: ReturnType<typeof setTimeout> | null = null;
  private resumingAnnouncement = false;
  private handoffTargetId: string | null = null;
  private handoffListeners = new Set<() => void>();
  private lastSavedPageByBook = new Map<string, string>();
  private lastPerPageSecond = -1;
  private perPageAudioDirty = false;
  private hydratedFromStorage = false;
  private hydratedOrderMode = false;
  private lastPersistedKey = "";
  private lastPersistedAt = 0;
  private shufflePlayedIds = new Set<string>();
  private shuffleHistory: string[] = [];
  private suppressShuffleHistoryPush = false;
  private plannedShuffleNext: { fromBookId: string; targetId: string } | null = null;

  constructor(deps: Partial<SeriesAudioPlayerDeps> = {}) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
    this.deps.sleepTimer.onDurationExpired(() => {
      this.pauseForSleepTimer();
    });
  }

  getState(): SeriesPlayerState {
    return { ...this.state };
  }

  isActive(): boolean {
    return this.state.phase !== "idle";
  }

  ownsBook(bookId: string): boolean {
    if (this.state.phase === "idle") return false;
    return (
      this.state.bookId === bookId ||
      this.state.pendingTarget?.id === bookId ||
      this.handoffTargetId === bookId
    );
  }

  getActiveStateForBook(bookId: string): SeriesPlayerState | null {
    if (this.state.phase === "idle" || this.state.handoffOnly) return null;
    if (this.state.bookId !== bookId) return null;
    return this.getState();
  }

  isPlayingHandoffFor(targetBookId: string): boolean {
    return (
      this.state.handoffOnly &&
      this.state.phase === "announcing" &&
      this.handoffTargetId === targetBookId
    );
  }

  subscribe(listener: (state: SeriesPlayerState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  hydratePlaybackOrderMode(): PlaybackOrderMode {
    if (this.hydratedOrderMode) {
      return this.state.playbackOrderMode;
    }
    this.hydratedOrderMode = true;
    const storage = this.deps.getStorage();
    if (!storage) return this.state.playbackOrderMode;
    try {
      const stored = storage.getItem(PLAYBACK_ORDER_MODE_STORAGE_KEY);
      if (stored) {
        const parsed = parsePlaybackOrderMode(stored);
        if (parsed !== this.state.playbackOrderMode) {
          this.state.playbackOrderMode = parsed;
          this.refreshAdjacentFlags(this.state.bookId);
          this.emit(false);
        }
      }
    } catch {
      // Optional storage.
    }
    return this.state.playbackOrderMode;
  }

  setPlaybackOrderMode(mode: PlaybackOrderMode) {
    this.hydratedOrderMode = true;
    const normalized = parsePlaybackOrderMode(mode);
    const changed = this.state.playbackOrderMode !== normalized;
    this.state.playbackOrderMode = normalized;
    this.plannedShuffleNext = null;
    if (normalized === "shuffle") {
      this.shufflePlayedIds.clear();
      if (this.state.bookId) {
        this.shufflePlayedIds.add(this.state.bookId);
      }
    } else {
      this.shufflePlayedIds.clear();
      this.shuffleHistory = [];
    }
    const storage = this.deps.getStorage();
    if (storage) {
      try {
        storage.setItem(PLAYBACK_ORDER_MODE_STORAGE_KEY, normalized);
      } catch {
        // Optional storage.
      }
    }
    if (!changed) return;
    this.refreshAdjacentFlags(this.state.bookId);
    if (this.currentBookItem && (this.state.phase === "playing" || this.state.phase === "paused")) {
      this.syncBookMediaSession(
        this.currentBookItem,
        this.state.phase === "playing" ? "playing" : "paused",
      );
    }
    if (
      this.state.continuousPlayback &&
      (this.state.phase === "playing" || this.state.phase === "loading")
    ) {
      this.prefetchUpcomingAnnouncement();
    }
    this.emit();
  }

  cyclePlaybackOrderMode(): PlaybackOrderMode {
    const next = nextPlaybackOrderMode(this.state.playbackOrderMode);
    this.setPlaybackOrderMode(next);
    return next;
  }

  private recordBookEntered(bookId: string, pushPreviousToHistory = false) {
    if (this.state.playbackOrderMode !== "shuffle") return;
    if (
      pushPreviousToHistory &&
      this.state.bookId &&
      this.state.bookId !== bookId
    ) {
      this.shuffleHistory.push(this.state.bookId);
      if (this.shuffleHistory.length > 50) {
        this.shuffleHistory.shift();
      }
    }
    this.shufflePlayedIds.add(bookId);
    if (this.playlist.length > 1 && this.shufflePlayedIds.size >= this.playlist.length) {
      this.shufflePlayedIds.clear();
      this.shufflePlayedIds.add(bookId);
    }
    if (this.plannedShuffleNext?.fromBookId === bookId) {
      this.plannedShuffleNext = null;
    }
  }

  private resolveUpcomingBook(
    bookId: string,
    options: { manual?: boolean; consumePlan?: boolean } = {},
  ): SeriesPlaylistItem | undefined {
    const mode = this.state.playbackOrderMode;
    if (mode === "shuffle") {
      if (
        this.plannedShuffleNext &&
        this.plannedShuffleNext.fromBookId === bookId
      ) {
        const planned = this.playlist.find(
          (item) => item.id === this.plannedShuffleNext!.targetId,
        );
        if (planned && planned.id !== bookId) {
          if (options.consumePlan) {
            this.plannedShuffleNext = null;
          }
          return planned;
        }
      }
      const picked = resolveNextSeriesBook(this.playlist, bookId, "shuffle", {
        playedIds: this.shufflePlayedIds,
        random: this.deps.random,
        manual: options.manual,
      });
      if (picked && !options.consumePlan) {
        this.plannedShuffleNext = { fromBookId: bookId, targetId: picked.id };
      } else if (options.consumePlan) {
        this.plannedShuffleNext = null;
      }
      return picked;
    }

    return resolveNextSeriesBook(this.playlist, bookId, mode, {
      manual: options.manual,
    });
  }

  hydratePersistedSession(): boolean {
    this.hydratePlaybackOrderMode();
    if (this.hydratedFromStorage || this.state.phase !== "idle") {
      return false;
    }
    this.hydratedFromStorage = true;
    const storage = this.deps.getStorage();
    if (!storage) return false;
    let raw: string | null = null;
    try {
      raw = storage.getItem(STORYBLOOM_MINI_PLAYER_STORAGE_KEY);
    } catch {
      return false;
    }
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedMiniPlayerSession>;
      if (
        !parsed ||
        parsed.version !== 1 ||
        !parsed.book ||
        typeof parsed.book.id !== "string" ||
        !parsed.book.id ||
        typeof parsed.book.title !== "string" ||
        !parsed.book.title ||
        typeof parsed.book.href !== "string" ||
        !parsed.book.href
      ) {
        return false;
      }
      const updatedAt = typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0;
      if (!updatedAt || Date.now() - updatedAt > MINI_PLAYER_PERSIST_TTL_MS) {
        this.clearPersistedSession();
        return false;
      }
      const languageMode: BrowserNarrationMode =
        parsed.languageMode === "en" || parsed.languageMode === "zh-en"
          ? parsed.languageMode
          : "zh";
      const book = sanitizePlaylistItemForStorage(parsed.book);
      const playlist = Array.isArray(parsed.playlist)
        ? parsed.playlist
            .filter(
              (item): item is SeriesPlaylistItem =>
                Boolean(item && typeof item.id === "string" && typeof item.title === "string" && typeof item.href === "string"),
            )
            .map(sanitizePlaylistItemForStorage)
        : [book];
      const totalPages =
        typeof parsed.totalPages === "number" && parsed.totalPages >= 0
          ? Math.floor(parsed.totalPages)
          : 0;
      const pageIndex =
        typeof parsed.pageIndex === "number" && parsed.pageIndex >= 0
          ? totalPages > 0
            ? Math.min(totalPages - 1, Math.floor(parsed.pageIndex))
            : Math.floor(parsed.pageIndex)
          : 0;
      const positionMs =
        typeof parsed.positionMs === "number" && parsed.positionMs >= 0
          ? parsed.positionMs
          : 0;
      const durationMs =
        typeof parsed.durationMs === "number" && parsed.durationMs >= 0
          ? parsed.durationMs
          : 0;
      const bookProgressRatio = clampRatio(
        typeof parsed.bookProgressRatio === "number"
          ? parsed.bookProgressRatio
          : totalPages > 0
            ? pageIndex / totalPages
            : 0,
      );

      const storedOrderMode = (() => {
        try {
          return storage.getItem(PLAYBACK_ORDER_MODE_STORAGE_KEY);
        } catch {
          return null;
        }
      })();
      const playbackOrderMode = storedOrderMode
        ? parsePlaybackOrderMode(storedOrderMode)
        : parsed.playbackOrderMode
          ? parsePlaybackOrderMode(parsed.playbackOrderMode)
          : this.state.playbackOrderMode;

      this.currentBookItem = book;
      this.playlist = playlist.length > 0 ? playlist : [book];
      this.activePages = null;
      this.activeStoryKey = book.storyKey || "";
      this.state = {
        ...INITIAL_STATE,
        bookId: book.id,
        bookTitle: book.title,
        bookHref: book.href,
        bookCover: book.cover,
        seriesTitle:
          typeof parsed.seriesTitle === "string" ? parsed.seriesTitle : undefined,
        languageMode,
        pageIndex,
        totalPages,
        positionMs,
        durationMs,
        bookProgressRatio,
        playlist: [...this.playlist],
        phase: "paused",
        autoAdvance: parsed.autoAdvance !== false,
        continuousPlayback: parsed.continuousPlayback !== false,
        playbackOrderMode,
      };
      this.refreshAdjacentFlags(book.id);
      this.lastPersistedKey = `${book.id}|paused|${pageIndex}|${languageMode}|${this.state.continuousPlayback ? 1 : 0}|${playbackOrderMode}`;
      this.lastPersistedAt = Date.now();
      this.emit(false);
      return true;
    } catch {
      return false;
    }
  }

  private persistSessionSnapshot() {
    if (
      this.state.phase === "idle" ||
      this.state.phase === "error" ||
      this.state.handoffOnly ||
      !this.currentBookItem ||
      !this.state.bookId ||
      !this.state.bookHref
    ) {
      return;
    }
    const storage = this.deps.getStorage();
    if (!storage) return;
    const key = `${this.state.bookId}|${this.state.phase}|${this.state.pageIndex}|${this.state.languageMode}|${this.state.continuousPlayback ? 1 : 0}|${this.state.playbackOrderMode}`;
    const now = Date.now();
    if (
      key === this.lastPersistedKey &&
      now - this.lastPersistedAt < MINI_PLAYER_PERSIST_THROTTLE_MS
    ) {
      return;
    }
    const payload: PersistedMiniPlayerSession = {
      version: 1,
      updatedAt: now,
      book: sanitizePlaylistItemForStorage(this.currentBookItem),
      playlist: (this.playlist.length ? this.playlist : [this.currentBookItem]).map(
        sanitizePlaylistItemForStorage,
      ),
      ...(this.state.seriesTitle ? { seriesTitle: this.state.seriesTitle } : {}),
      languageMode: this.state.languageMode,
      pageIndex: this.state.pageIndex,
      totalPages: this.state.totalPages,
      positionMs: this.state.positionMs,
      durationMs: this.state.durationMs,
      bookProgressRatio: this.state.bookProgressRatio,
      autoAdvance: this.state.autoAdvance,
      continuousPlayback: this.state.continuousPlayback,
      playbackOrderMode: this.state.playbackOrderMode,
    };
    try {
      storage.setItem(STORYBLOOM_MINI_PLAYER_STORAGE_KEY, JSON.stringify(payload));
      this.lastPersistedKey = key;
      this.lastPersistedAt = now;
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }

  private clearPersistedSession() {
    this.lastPersistedKey = "";
    this.lastPersistedAt = 0;
    const storage = this.deps.getStorage();
    if (!storage) return;
    try {
      storage.removeItem(STORYBLOOM_MINI_PLAYER_STORAGE_KEY);
    } catch {
      // Optional storage.
    }
  }

  private emit(shouldPersist = true) {
    if (shouldPersist) {
      this.persistSessionSnapshot();
    }
    const snapshot = this.getState();
    this.listeners.forEach((listener) => listener(snapshot));
  }

  private clearAnnouncementWatchdog() {
    if (this.announcementWatchdog !== null) {
      clearTimeout(this.announcementWatchdog);
      this.announcementWatchdog = null;
    }
  }

  private abortPerPageSession() {
    this.perPageAbort?.abort();
    this.perPageAbort = null;
    this.lastPerPageSecond = -1;
  }

  private detachTransport() {
    this.transport?.destroy();
    this.transport = null;
    this.abortPerPageSession();
    const audio = this.deps.getAudio();
    if (audio) clearAudioElementHandlers(audio);
  }

  private refreshAdjacentFlags(bookId: string | null) {
    this.state.playlist = [...this.playlist];
    if (!bookId) {
      this.state.hasPreviousBook = false;
      this.state.hasNextBook = false;
      return;
    }
    const mode = this.state.languageMode;
    const hasFamilyVoice = Boolean(this.voiceConfig);
    this.state.hasPreviousBook = isPlayableForMode(
      resolvePreviousSeriesBook(
        this.playlist,
        bookId,
        this.state.playbackOrderMode,
        { historyIds: this.shuffleHistory },
      ),
      mode,
      hasFamilyVoice,
    );
    this.state.hasNextBook = isPlayableForMode(
      resolveNextSeriesBook(this.playlist, bookId, this.state.playbackOrderMode, {
        playedIds: this.shufflePlayedIds,
        random: this.deps.random,
        manual: true,
      }),
      mode,
      hasFamilyVoice,
    );
  }

  /**
   * Records which book detail page is currently mounted. Never stops playback
   * of another book so users can browse freely while listening via the bottom
   * mini player.
   */
  claimBook(bookId: string) {
    this.claimedBookId = bookId;
  }

  /**
   * Detaches the unmounting book detail page while keeping the player session
   * alive (including paused and ended states) so the bottom mini player or
   * floating bubble remains available for resuming, replaying, or picking
   * another book from the playlist.
   */
  releaseBook(bookId: string) {
    if (this.claimedBookId === bookId) {
      this.claimedBookId = null;
    }
  }

  syncSettings(
    bookId: string,
    settings: {
      continuousPlayback: boolean;
      autoAdvance: boolean;
      playlist?: SeriesPlaylistItem[];
      seriesTitle?: string;
      preferCloudTts?: boolean;
      voiceConfig?: SeriesFamilyVoiceConfig | null;
      onPerPageBookFinished?: () => boolean;
    },
  ) {
    if (this.state.bookId !== bookId || this.state.handoffOnly) return;
    this.state.continuousPlayback = settings.continuousPlayback;
    this.state.autoAdvance = settings.autoAdvance;
    if (settings.playlist) {
      this.playlist = settings.playlist;
      this.refreshAdjacentFlags(bookId);
    }
    if (settings.seriesTitle !== undefined) {
      this.state.seriesTitle = settings.seriesTitle;
    }
    if (settings.preferCloudTts !== undefined) {
      this.preferCloudTts = settings.preferCloudTts;
    }
    if (settings.voiceConfig !== undefined) {
      this.voiceConfig = settings.voiceConfig;
      this.state.familyCharacterId = settings.voiceConfig?.familyCharacterId ?? null;
      this.state.voiceLabel = settings.voiceConfig?.label ?? null;
    }
    if (settings.onPerPageBookFinished !== undefined) {
      this.perPageFinishedHandler = settings.onPerPageBookFinished;
    }
    if (
      settings.continuousPlayback &&
      (this.state.phase === "playing" || this.state.phase === "loading")
    ) {
      this.prefetchUpcomingAnnouncement();
    }
  }

  syncVisibility() {
    this.transport?.sync();
    this.deps.sleepTimer.syncClock();
  }

  startBook(input: {
    book: SeriesPlaylistItem;
    playlist: SeriesPlaylistItem[];
    seriesTitle?: string;
    mode?: BrowserNarrationMode;
    pageIndex: number;
    resumeFromMs: number;
    autoAdvance: boolean;
    continuousPlayback: boolean;
    preferCloudTts?: boolean;
    onBookFinished?: () => boolean;
  }): boolean {
    const mode: BrowserNarrationMode = input.mode ?? "zh";
    if (!getBookAudioForMode(input.book, mode)) return false;
    this.deps.sleepTimer.clearTriggeredNotice();
    this.playlist = input.playlist;
    this.preferCloudTts = input.preferCloudTts ?? true;
    this.activePages = null;
    this.activeStoryKey = "";
    this.voiceConfig = null;
    this.state.familyCharacterId = null;
    this.state.voiceLabel = null;
    this.state.familyVoiceFailed = false;
    this.perPageFinishedHandler = input.onBookFinished ?? null;
    this.state.seriesTitle = input.seriesTitle;
    this.state.autoAdvance = input.autoAdvance;
    this.state.continuousPlayback = input.continuousPlayback;
    return this.startBookInternal(input.book, input.pageIndex, input.resumeFromMs, mode);
  }

  startPerPageBook(input: {
    book: SeriesPlaylistItem;
    pages: StoryPage[];
    storyKey: string;
    mode: BrowserNarrationMode;
    playlist: SeriesPlaylistItem[];
    seriesTitle?: string;
    pageIndex: number;
    resumeFromMs: number;
    autoAdvance: boolean;
    continuousPlayback: boolean;
    preferCloudTts?: boolean;
    voiceConfig?: SeriesFamilyVoiceConfig | null;
    onBookFinished?: () => boolean;
  }): boolean {
    if (!input.voiceConfig && getBookAudioForMode(input.book, input.mode)) {
      return this.startBook({
        book: input.book,
        playlist: input.playlist,
        seriesTitle: input.seriesTitle,
        mode: input.mode,
        pageIndex: input.pageIndex,
        resumeFromMs: input.resumeFromMs,
        autoAdvance: input.autoAdvance,
        continuousPlayback: input.continuousPlayback,
        preferCloudTts: input.preferCloudTts,
        onBookFinished: input.onBookFinished,
      });
    }
    if (!input.pages.length) return false;
    this.deps.sleepTimer.clearTriggeredNotice();
    this.playlist = input.playlist;
    this.currentBookItem = input.book;
    this.activePages = input.pages;
    this.activeStoryKey = input.storyKey;
    this.voiceConfig = input.voiceConfig ?? null;
    this.state.familyCharacterId = this.voiceConfig?.familyCharacterId ?? null;
    this.state.voiceLabel = this.voiceConfig?.label ?? null;
    this.state.familyVoiceFailed = false;
    this.preferCloudTts = input.preferCloudTts ?? true;
    this.perPageFinishedHandler = input.onBookFinished ?? null;
    this.state.seriesTitle = input.seriesTitle;
    this.state.autoAdvance = input.autoAdvance;
    this.state.continuousPlayback = input.continuousPlayback;
    this.state.languageMode = input.mode;
    return this.startPerPageInternal(
      input.book,
      input.pages,
      input.storyKey,
      input.mode,
      input.pageIndex,
      input.resumeFromMs,
    );
  }

  private startPlaylistItem(
    target: SeriesPlaylistItem,
    pageIndex = 0,
    resumeFromMs = 0,
  ): boolean {
    const mode = this.state.languageMode;
    if (!this.voiceConfig && getBookAudioForMode(target, mode)) {
      this.activePages = null;
      this.activeStoryKey = "";
      return this.startBookInternal(target, pageIndex, resumeFromMs, mode);
    }
    if (target.pages?.length) {
      const nextStoryKey = target.storyKey || target.id;
      this.currentBookItem = target;
      this.activePages = target.pages;
      this.activeStoryKey = nextStoryKey;
      return this.startPerPageInternal(
        target,
        target.pages,
        nextStoryKey,
        mode,
        pageIndex,
        resumeFromMs,
      );
    }
    return false;
  }

  clearFamilyVoiceAndRetry(): boolean {
    this.voiceConfig = null;
    this.state.familyCharacterId = null;
    this.state.voiceLabel = null;
    this.state.familyVoiceFailed = false;
    this.state.error = null;
    return this.replayCurrentBook(this.state.pageIndex, this.state.positionMs);
  }

  private startBookInternal(
    book: SeriesPlaylistItem,
    pageIndex: number,
    resumeFromMs: number,
    mode: BrowserNarrationMode = "zh",
    overrideAsset?: BookAudio,
    activeBundleKey?: string | null,
  ): boolean {
    const preloaded =
      mode === "zh" && !overrideAsset ? this.deps.getPreparedNextBook(book) : null;
    const resolvedBundleKey =
      activeBundleKey !== undefined
        ? activeBundleKey
        : preloaded?.kind === "separate"
          ? preloaded.key
          : null;
    const asset =
      overrideAsset ??
      (preloaded?.kind === "separate"
        ? preloaded.bookAsset
        : getBookAudioForMode(book, mode));
    const audio = this.deps.getAudio();
    if (!asset || !audio) {
      this.state = {
        ...this.state,
        phase: "error",
        error: {
          code: "audio_failed",
          message: "浏览器音频播放器未准备好。",
          retryable: true,
        },
      };
      this.emit();
      return false;
    }

    this.recordBookEntered(book.id, !this.suppressShuffleHistoryPush);

    this.sessionId += 1;
    const currentSession = this.sessionId;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.perPageAudioDirty = false;
    this.handoffTargetId = null;
    this.handoffListeners.clear();
    this.detachTransport();
    this.deps.markPreparedBundleActive(resolvedBundleKey);
    this.currentBookItem = book;
    this.activePages = null;

    const totalPages = asset.pageStarts.length;
    const safePageIndex = Math.min(
      Math.max(0, pageIndex),
      Math.max(0, totalPages - 1),
    );

    this.state = {
      ...this.state,
      bookId: book.id,
      bookTitle: book.title,
      bookHref: book.href,
      bookCover: book.cover,
      languageMode: mode,
      pageIndex: safePageIndex,
      totalPages,
      positionMs: resumeFromMs,
      durationMs: 0,
      bookProgressRatio:
        asset.duration > 0
          ? clampRatio(
              (asset.pageStarts[safePageIndex] + resumeFromMs / 1000) /
                asset.duration,
            )
          : 0,
      phase: "loading",
      pendingTarget: null,
      announcementText: null,
      announcementPlaying: false,
      announcementMode: mode,
      handoffOnly: false,
      message: `正在准备第 ${safePageIndex + 1} 页…`,
      error: null,
    };
    this.refreshAdjacentFlags(book.id);

    this.syncBookMediaSession(book, "playing");
    this.emit();

    this.transport = new BookAudioTransport(
      audio,
      asset,
      safePageIndex,
      resumeFromMs,
      {
        autoAdvance: () => this.state.autoAdvance,
        position: (index, positionMs, durationMs) => {
          if (this.sessionId !== currentSession) return;
          this.deps.sleepTimer.syncClock();
          if (this.sessionId !== currentSession || this.state.phase === "paused") return;
          const pageChanged = this.state.pageIndex !== index;
          this.state.pageIndex = index;
          this.state.positionMs = positionMs;
          this.state.durationMs = durationMs;
          if (Number.isFinite(audio.currentTime) && asset.duration > 0) {
            this.state.bookProgressRatio = clampRatio(
              audio.currentTime / asset.duration,
            );
            this.deps.updateMediaSessionPosition(asset.duration, audio.currentTime);
          } else if (totalPages > 0) {
            const pageFraction = durationMs > 0 ? positionMs / durationMs : 0;
            this.state.bookProgressRatio = clampRatio(
              (index + pageFraction) / totalPages,
            );
          }
          if (pageChanged) {
            this.persistBookProgress(book.id, index, totalPages, positionMs, false, mode);
          }
          this.emit();
        },
        playing: () => {
          if (this.sessionId !== currentSession) return;
          this.state.phase = "playing";
          this.state.message = wholeBookReadyMessage(mode);
          this.state.error = null;
          this.syncBookMediaSession(book, "playing");
          this.emit();
        },
        paused: (positionMs) => {
          if (this.sessionId !== currentSession) return;
          this.state.phase = "paused";
          this.state.positionMs = positionMs;
          this.syncBookMediaSession(book, "paused");
          this.emit();
        },
        ended: (endedPageIndex) => {
          if (this.sessionId !== currentSession) return;
          this.handleBookTransportEnded(currentSession, book, totalPages, endedPageIndex, mode);
        },
        error: () => {
          if (this.sessionId !== currentSession) return;
          this.detachTransport();
          this.state.phase = "error";
          this.state.message = null;
          this.state.error = {
            code: "audio_failed",
            message: wholeBookErrorMessage(mode),
            retryable: true,
          };
          this.deps.clearMediaSession();
          this.emit();
        },
      },
    );

    this.persistBookProgress(book.id, safePageIndex, totalPages, resumeFromMs, false, mode);
    this.prefetchUpcomingAnnouncement();

    audio.oncanplay = () => {
      if (
        this.sessionId !== currentSession ||
        this.state.phase !== "loading" ||
        !audio.paused
      ) {
        return;
      }
      try {
        const retryPromise = audio.play();
        if (retryPromise && typeof retryPromise.catch === "function") {
          void retryPromise.catch(() => undefined);
        }
      } catch {
        // Initial play handler already tracks playback errors.
      }
    };

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        void playPromise.catch(() => {
          if (this.sessionId !== currentSession) return;
          this.state.phase = "paused";
          this.state.message = "音频已准备好，请点击继续播放。";
          this.syncBookMediaSession(book, "paused");
          this.emit();
        });
      }
    } catch {
      if (this.sessionId === currentSession) {
        this.state.phase = "paused";
        this.state.message = "音频已准备好，请点击继续播放。";
        this.syncBookMediaSession(book, "paused");
        this.emit();
      }
    }
    return true;
  }

  private startPerPageInternal(
    book: SeriesPlaylistItem,
    pages: StoryPage[],
    storyKey: string,
    mode: BrowserNarrationMode,
    pageIndex: number,
    resumeFromMs: number,
  ): boolean {
    const audio = this.deps.getAudio();
    if (!audio) {
      this.state = {
        ...this.state,
        phase: "error",
        error: {
          code: "audio_failed",
          message: "浏览器音频播放器未准备好。",
          retryable: true,
        },
      };
      this.emit();
      return false;
    }

    this.recordBookEntered(book.id, !this.suppressShuffleHistoryPush);

    this.sessionId += 1;
    const currentSession = this.sessionId;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.perPageAudioDirty = false;
    this.handoffTargetId = null;
    this.handoffListeners.clear();
    this.detachTransport();

    const controller = new AbortController();
    this.perPageAbort = controller;

    const totalPages = pages.length;
    const safePageIndex = Math.min(Math.max(0, pageIndex), Math.max(0, totalPages - 1));

    const activeVoice = this.voiceConfig;
    this.state = {
      ...this.state,
      bookId: book.id,
      bookTitle: book.title,
      bookHref: book.href,
      bookCover: book.cover,
      languageMode: mode,
      familyCharacterId: activeVoice?.familyCharacterId ?? null,
      voiceLabel: activeVoice?.label ?? null,
      familyVoiceFailed: false,
      pageIndex: safePageIndex,
      totalPages,
      positionMs: resumeFromMs,
      durationMs: 0,
      bookProgressRatio: totalPages > 0 ? clampRatio(safePageIndex / totalPages) : 0,
      phase: "loading",
      pendingTarget: null,
      announcementText: null,
      announcementPlaying: false,
      announcementMode: mode,
      handoffOnly: false,
      message: activeVoice
        ? `正在用${activeVoice.label}准备第 ${safePageIndex + 1} 页…`
        : `正在准备第 ${safePageIndex + 1} 页…`,
      error: null,
    };
    this.refreshAdjacentFlags(book.id);
    this.emit();

    const personalized = book.contentType === "personalized";
    const narration = createPageNarration({
      storyId: personalized ? book.id : storyKey,
      pages, mode, signal: controller.signal, voice: activeVoice,
      library: !personalized, fetchImpl: this.deps.fetchImpl,
    });
    this.readPage(currentSession, book, pages, mode, safePageIndex, resumeFromMs, narration, activeVoice);
    return true;
  }

  private readPage(
    currentSession: number,
    book: SeriesPlaylistItem,
    pages: StoryPage[],
    mode: BrowserNarrationMode,
    pageIndex: number,
    resumeFromMs: number,
    narration: PageNarration,
    activeVoice: SeriesFamilyVoiceConfig | null,
  ) {
    const play = (result: PageAudio) => this.playPerPageResolved(
      currentSession, book, pages, mode, pageIndex, result, resumeFromMs, narration, activeVoice,
    );
    const ready = narration.ready(pageIndex);
    if (ready) return play(ready);
    this.state.phase = "loading";
    this.state.pageIndex = pageIndex;
    this.state.message = `正在准备第 ${pageIndex + 1} 页…`;
    this.emit();
    void narration.request(pageIndex).then(play).catch(error => {
      if (this.sessionId !== currentSession || error?.name === "AbortError") return;
      this.state.phase = "error";
      this.state.message = null;
      this.state.familyVoiceFailed = Boolean(activeVoice);
      this.state.error = {
        code: "audio_failed",
        message: error instanceof Error ? error.message : "朗读暂不可用，请重试。",
        retryable: true,
      };
      this.deps.clearMediaSession();
      this.emit();
    });
  }

  private playPerPageResolved(
    currentSession: number,
    book: SeriesPlaylistItem,
    pages: StoryPage[],
    mode: BrowserNarrationMode,
    pageIndex: number,
    result: PageAudio,
    resumeFromMs: number,
    narration: PageNarration,
    activeVoice: SeriesFamilyVoiceConfig | null,
  ) {
    if (this.sessionId !== currentSession) return;
    const audio = this.deps.getAudio();
    if (!audio) return;

    const totalPages = pages.length;
    this.lastPerPageSecond = -1;
    clearAudioElementHandlers(audio);
    this.state.pageIndex = pageIndex;
    this.state.positionMs = resumeFromMs;
    this.state.durationMs = 0;
    this.state.bookProgressRatio = totalPages > 0 ? clampRatio(pageIndex / totalPages) : 0;

    audio.onloadedmetadata = () => {
      if (this.sessionId !== currentSession) return;
      const durationMs = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
      if (resumeFromMs > 0 && Number.isFinite(audio.duration) && resumeFromMs < durationMs - 500) {
        audio.currentTime = resumeFromMs / 1000;
      }
      this.state.positionMs = audio.currentTime * 1000;
      this.state.durationMs = durationMs;
      this.emit();
    };
    audio.ontimeupdate = () => {
      if (this.sessionId !== currentSession) return;
      this.deps.sleepTimer.syncClock();
      if (this.sessionId !== currentSession || this.state.phase === "paused") return;
      const sec = Math.floor(audio.currentTime);
      if (sec === this.lastPerPageSecond) return;
      this.lastPerPageSecond = sec;
      const durationMs = Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
      const positionMs = audio.currentTime * 1000;
      this.state.positionMs = positionMs;
      this.state.durationMs = durationMs;
      if (totalPages > 0) {
        const pageFraction = durationMs > 0 ? positionMs / durationMs : 0;
        this.state.bookProgressRatio = clampRatio((pageIndex + pageFraction) / totalPages);
      }
      this.emit();
    };
    audio.onplay = () => {
      if (this.sessionId !== currentSession) return;
      if (this.state.autoAdvance) narration.ahead(pageIndex);
      this.state.phase = "playing";
      this.state.familyVoiceFailed = false;
      this.state.message = activeVoice
        ? `第 ${pageIndex + 1} 页 · ${activeVoice.label}`
        : `第 ${pageIndex + 1} 页 · 标准旁白${result.cached ? " · 已复用音频" : ""}`;
      this.state.error = null;
      this.syncBookMediaSession(book, "playing");
      this.emit();
    };
    audio.onpause = () => {
      if (this.sessionId !== currentSession || audio.ended || this.state.phase !== "playing") {
        return;
      }
      this.state.phase = "paused";
      this.state.positionMs = audio.currentTime * 1000;
      this.syncBookMediaSession(book, "paused");
      this.emit();
    };
    audio.onended = () => {
      if (this.sessionId !== currentSession) return;
      if (this.state.autoAdvance && pageIndex < totalPages - 1) {
        const nextPageIndex = pageIndex + 1;
        this.persistBookProgress(book.id, nextPageIndex, totalPages, 0, false, mode);
        this.readPage(currentSession, book, pages, mode, nextPageIndex, 0, narration, activeVoice);
        return;
      }

      if (pageIndex === totalPages - 1) {
        this.persistBookProgress(book.id, pageIndex, totalPages, 0, true, mode);
        if (this.deps.sleepTimer.consumeBookCompleted()) {
          this.state.phase = "ended";
          this.state.positionMs = 0;
          this.state.bookProgressRatio = 1;
          this.state.pendingTarget = null;
          this.state.announcementText = null;
          this.state.announcementPlaying = false;
          this.state.message = SLEEP_TIMER_BOOKS_DONE_MESSAGE;
          this.deps.clearMediaSession();
          this.emit();
          return;
        }

        if (this.state.playbackOrderMode === "single") {
          this.replayCurrentBook(0, 0);
          return;
        }

        const upcoming = this.state.continuousPlayback
          ? this.resolveUpcomingBook(book.id, { consumePlan: true })
          : undefined;
        const upcomingWholeBook =
          upcoming && !activeVoice
            ? getBookAudioForMode(upcoming, mode)
            : undefined;
        if (upcoming && (upcomingWholeBook || upcoming.pages?.length)) {
          const { text: announcementText } = formatNextBookAnnouncement(upcoming, mode);
          const announcementUrl = this.preferCloudTts
            ? this.deps.getReadyAnnouncementUrl(upcoming, mode)
            : null;
          if (announcementUrl) {
            this.playWholeBookAnnouncement(
              currentSession,
              upcoming,
              announcementUrl,
              announcementText,
            );
            return;
          }
          if (this.deps.isDocumentHidden() || this.claimedBookId !== book.id) {
            if (this.startPlaylistItem(upcoming, 0, 0)) return;
          }
          this.detachTransport();
          this.state.phase = "announcing";
          this.state.pageIndex = pageIndex;
          this.state.positionMs = 0;
          this.state.durationMs = 0;
          this.state.bookProgressRatio = 1;
          this.state.pendingTarget = upcoming;
          this.state.announcementText = announcementText;
          this.state.announcementPlaying = false;
          this.state.announcementMode = mode;
          this.state.handoffOnly = false;
          this.state.message = announcementText;
          this.emit();
          return;
        }

        if (this.claimedBookId === book.id && this.perPageFinishedHandler) {
          const handedOff = this.perPageFinishedHandler();
          if (handedOff) return;
        }
        this.state.phase = "ended";
        this.state.positionMs = 0;
        this.state.bookProgressRatio = 1;
        this.state.message = "整本绘本已播放完毕";
        this.deps.clearMediaSession();
        this.emit();
        return;
      }

      this.state.phase = "ended";
      this.state.positionMs = 0;
      this.state.message = "当前页已播放完毕；自动翻页已关闭。";
      this.deps.clearMediaSession();
      this.emit();
    };
    audio.onerror = () => {
      if (this.sessionId !== currentSession) return;
      audio.onerror = null;
      audio.pause();
      narration.invalidate(pageIndex);
      this.state.phase = "error";
      this.state.message = null;
      this.state.familyVoiceFailed = Boolean(activeVoice);
      this.state.error = {
        code: "audio_failed",
        message: activeVoice
          ? "家庭声音音频加载失败，可重试或切回标准旁白。"
          : "音频加载失败，请重试。",
        retryable: true,
      };
      this.deps.clearMediaSession();
      this.emit();
    };

    audio.src = result.audioUrl;
    audio.preload = "auto";
    audio.load();

    this.persistBookProgress(book.id, pageIndex, totalPages, resumeFromMs, false, mode);

    this.prefetchUpcomingAnnouncement();

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        void playPromise.catch(() => {
          if (this.sessionId !== currentSession) return;
          this.state.phase = "paused";
          this.state.message = `第 ${pageIndex + 1} 页已准备好，请点击继续播放。`;
          this.syncBookMediaSession(book, "paused");
          this.emit();
        });
      }
    } catch {
      if (this.sessionId === currentSession) {
        this.state.phase = "paused";
        this.state.message = `第 ${pageIndex + 1} 页已准备好，请点击继续播放。`;
        this.syncBookMediaSession(book, "paused");
        this.emit();
      }
    }
  }

  private handleBookTransportEnded(
    currentSession: number,
    book: SeriesPlaylistItem,
    totalPages: number,
    endedPageIndex: number,
    mode: BrowserNarrationMode = "zh",
  ) {
    if (endedPageIndex < totalPages - 1) {
      this.state.phase = "ended";
      this.state.pageIndex = endedPageIndex;
      this.state.positionMs = 0;
      this.state.message = "当前页已播放完毕；自动翻页已关闭。";
      this.deps.clearMediaSession();
      this.emit();
      return;
    }

    this.persistBookProgress(book.id, endedPageIndex, totalPages, 0, true, mode);

    if (this.deps.sleepTimer.consumeBookCompleted()) {
      this.state.phase = "ended";
      this.state.pageIndex = endedPageIndex;
      this.state.positionMs = 0;
      this.state.bookProgressRatio = 1;
      this.state.pendingTarget = null;
      this.state.announcementText = null;
      this.state.announcementPlaying = false;
      this.state.message = SLEEP_TIMER_BOOKS_DONE_MESSAGE;
      this.deps.clearMediaSession();
      this.emit();
      return;
    }

    if (this.state.playbackOrderMode === "single") {
      this.replayCurrentBook(0, 0);
      return;
    }

    const upcoming = this.state.continuousPlayback
      ? this.resolveUpcomingBook(book.id, { consumePlan: true })
      : undefined;

    if (!upcoming) {
      this.state.phase = "ended";
      this.state.pageIndex = endedPageIndex;
      this.state.positionMs = 0;
      this.state.bookProgressRatio = 1;
      this.state.pendingTarget = null;
      this.state.announcementText = null;
      this.state.announcementPlaying = false;
      this.state.message = "整本绘本已播放完毕";
      this.deps.clearMediaSession();
      this.emit();
      return;
    }

    const upcomingWholeBookAudio = !this.voiceConfig
      ? getBookAudioForMode(upcoming, mode)
      : undefined;
    const upcomingPlayableInPlayer = Boolean(
      upcomingWholeBookAudio || upcoming.pages?.length,
    );

    if (!upcomingPlayableInPlayer) {
      if (this.claimedBookId === book.id && this.perPageFinishedHandler) {
        const handedOff = this.perPageFinishedHandler();
        if (handedOff) return;
      }
      this.state.phase = "ended";
      this.state.pageIndex = endedPageIndex;
      this.state.positionMs = 0;
      this.state.bookProgressRatio = 1;
      this.state.pendingTarget = null;
      this.state.announcementText = null;
      this.state.announcementPlaying = false;
      this.state.message = "整本绘本已播放完毕";
      this.deps.clearMediaSession();
      this.emit();
      return;
    }

    const { text: announcementText } = formatNextBookAnnouncement(upcoming, mode);
    const prepared =
      mode === "zh" ? this.deps.getPreparedNextBook(upcoming) : null;

    // Best path for mobile PWAs: ONE gapless local RAM blob MP3 containing both
    // the spoken announcement and the next book's audio — zero second src swap
    // and zero background network fetch after the prompt finishes!
    if (prepared?.kind === "combined") {
      this.startCombinedUpcomingBook(book, upcoming, prepared, announcementText);
      return;
    }

    const preloadedBookAsset =
      prepared?.kind === "separate" ? prepared.bookAsset : undefined;
    const preloadedBundleKey = prepared?.kind === "separate" ? prepared.key : null;

    const announcementUrl =
      (prepared?.kind === "separate" ? prepared.announcementUrl : null) ??
      (this.preferCloudTts
        ? this.deps.getReadyAnnouncementUrl(upcoming, mode)
        : null);

    if (announcementUrl) {
      this.playWholeBookAnnouncement(
        currentSession,
        upcoming,
        announcementUrl,
        announcementText,
        preloadedBookAsset,
        preloadedBundleKey,
      );
      return;
    }

    // When locked OR browsing outside the book detail page (where no countdown
    // modal is mounted), chain directly into the next book without stalling.
    if (this.deps.isDocumentHidden() || this.claimedBookId !== book.id) {
      if (preloadedBookAsset || upcomingWholeBookAudio) {
        this.startBookInternal(
          upcoming,
          0,
          0,
          mode,
          preloadedBookAsset,
          preloadedBundleKey,
        );
        return;
      }
      if (this.startPlaylistItem(upcoming, 0, 0)) {
        return;
      }
    }

    // Foreground on the book detail page without preloaded cloud announcement:
    // show countdown dialog (with browser speechSynthesis fallback when visible).
    this.detachTransport();
    this.state.phase = "announcing";
    this.state.pageIndex = endedPageIndex;
    this.state.positionMs = 0;
    this.state.durationMs = 0;
    this.state.bookProgressRatio = 1;
    this.state.pendingTarget = upcoming;
    this.state.announcementText = announcementText;
    this.state.announcementPlaying = false;
    this.state.announcementMode = mode;
    this.state.handoffOnly = false;
    this.state.message = announcementText;
    this.emit();
  }

  private startCombinedUpcomingBook(
    fromBook: SeriesPlaylistItem,
    upcoming: SeriesPlaylistItem,
    prepared: Extract<PreparedNextBookAudio, { kind: "combined" }>,
    announcementText: string,
  ) {
    const audio = this.deps.getAudio();
    const asset = prepared.asset;
    if (!audio) {
      if (upcoming.chineseAudio) this.startBookInternal(upcoming, 0, 0);
      return;
    }

    this.sessionId += 1;
    const currentSession = this.sessionId;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.perPageAudioDirty = false;
    this.handoffTargetId = null;
    this.handoffListeners.clear();
    this.detachTransport();
    this.deps.markPreparedBundleActive(prepared.key);
    this.activePages = null;
    this.perPageFinishedHandler = null;

    const totalPages = asset.pageStarts.length;
    const bookDurationSec = Math.max(0.01, asset.duration - prepared.introDurationSec);
    let promoted = false;

    this.state = {
      ...this.state,
      bookId: fromBook.id,
      bookTitle: fromBook.title,
      bookHref: fromBook.href,
      bookCover: fromBook.cover,
      languageMode: "zh",
      positionMs: 0,
      durationMs: 0,
      bookProgressRatio: 1,
      phase: "announcing",
      pendingTarget: upcoming,
      announcementText,
      announcementPlaying: true,
      announcementMode: "zh",
      handoffOnly: false,
      message: announcementText,
      error: null,
    };

    this.deps.updateMediaSession({
      title: `即将播放：${upcoming.title}`,
      artist: this.state.seriesTitle || "StoryBloom 绘本馆",
      album: "StoryBloom 绘本馆",
      cover: upcoming.cover,
      playbackState: "playing",
      handlers: {
        play: () => {
          void this.resume();
        },
        pause: () => this.pause(),
        stop: () => this.stop(),
        previoustrack: () => {
          this.skipToAdjacentBook(-1);
        },
        nexttrack: () => {
          this.playPendingTargetNow();
        },
      },
    });
    this.emit();

    const promoteToUpcoming = () => {
      if (this.sessionId !== currentSession || promoted) return;
      promoted = true;
      this.resumingAnnouncement = false;
      this.currentBookItem = upcoming;
      this.state = {
        ...this.state,
        bookId: upcoming.id,
        bookTitle: upcoming.title,
        bookHref: upcoming.href,
        bookCover: upcoming.cover,
        languageMode: "zh",
        pageIndex: 0,
        totalPages,
        positionMs: 0,
        durationMs: 0,
        bookProgressRatio: 0,
        phase: audio.paused ? "paused" : "playing",
        pendingTarget: null,
        announcementText: null,
        announcementPlaying: false,
        announcementMode: "zh",
        handoffOnly: false,
        message: "中文连续朗读 · 已准备好",
        error: null,
      };
      this.refreshAdjacentFlags(upcoming.id);
      this.syncBookMediaSession(upcoming, audio.paused ? "paused" : "playing");
      this.persistBookProgress(upcoming.id, 0, totalPages, 0, false, "zh");
      this.emit();
    };

    this.transport = new BookAudioTransport(
      audio,
      asset,
      0,
      0,
      {
        autoAdvance: () => this.state.autoAdvance,
        position: (index, positionMs, durationMs) => {
          if (this.sessionId !== currentSession) return;
          this.deps.sleepTimer.syncClock();
          if (this.sessionId !== currentSession || this.state.phase === "paused") return;
          if (!promoted) promoteToUpcoming();
          const pageChanged = this.state.pageIndex !== index;
          this.state.pageIndex = index;
          this.state.positionMs = positionMs;
          this.state.durationMs = durationMs;
          if (Number.isFinite(audio.currentTime)) {
            const bookElapsedSec = Math.max(
              0,
              audio.currentTime - prepared.introDurationSec,
            );
            this.state.bookProgressRatio = clampRatio(
              bookElapsedSec / bookDurationSec,
            );
            this.deps.updateMediaSessionPosition(bookDurationSec, bookElapsedSec);
          } else if (totalPages > 0) {
            const pageFraction = durationMs > 0 ? positionMs / durationMs : 0;
            this.state.bookProgressRatio = clampRatio(
              (index + pageFraction) / totalPages,
            );
          }
          if (pageChanged) {
            this.persistBookProgress(upcoming.id, index, totalPages, positionMs, false, "zh");
          }
          this.emit();
        },
        playing: () => {
          if (this.sessionId !== currentSession) return;
          if (!promoted && this.transport?.inIntro()) {
            this.resumingAnnouncement = false;
            this.state.phase = "announcing";
            this.state.announcementPlaying = true;
            this.deps.updateMediaSession({
              title: `即将播放：${upcoming.title}`,
              artist: this.state.seriesTitle || "StoryBloom 绘本馆",
              album: "StoryBloom 绘本馆",
              cover: upcoming.cover,
              playbackState: "playing",
            });
            this.emit();
            return;
          }
          if (!promoted) promoteToUpcoming();
          this.state.phase = "playing";
          this.state.message = "中文连续朗读 · 已准备好";
          this.state.error = null;
          this.syncBookMediaSession(upcoming, "playing");
          this.emit();
        },
        paused: (positionMs) => {
          if (this.sessionId !== currentSession) return;
          if (!promoted && this.transport?.inIntro()) {
            this.resumingAnnouncement = true;
            this.state.phase = "paused";
            this.deps.updateMediaSession({
              title: `即将播放：${upcoming.title}`,
              artist: this.state.seriesTitle || "StoryBloom 绘本馆",
              album: "StoryBloom 绘本馆",
              cover: upcoming.cover,
              playbackState: "paused",
            });
            this.emit();
            return;
          }
          this.state.phase = "paused";
          this.state.positionMs = positionMs;
          this.syncBookMediaSession(upcoming, "paused");
          this.emit();
        },
        ended: (endedPageIndex) => {
          if (this.sessionId !== currentSession) return;
          if (!promoted) promoteToUpcoming();
          this.handleBookTransportEnded(currentSession, upcoming, totalPages, endedPageIndex);
        },
        error: () => {
          if (this.sessionId !== currentSession) return;
          this.detachTransport();
          if (!promoted && upcoming.chineseAudio) {
            this.startBookInternal(upcoming, 0, 0, "zh", upcoming.chineseAudio, null);
            return;
          }
          this.state.phase = "error";
          this.state.message = null;
          this.state.error = {
            code: "audio_failed",
            message: "中文音频加载失败，请检查网络后重试。",
            retryable: true,
          };
          this.deps.clearMediaSession();
          this.emit();
        },
      },
      {
        intro: {
          endSec: prepared.introDurationSec,
          onFinished: promoteToUpcoming,
        },
      },
    );

    // Preload the book AFTER `upcoming` right away so even if iOS throttles
    // `ontimeupdate` while locked, the next combined bundle is ready before end.
    this.prefetchUpcomingForBook(upcoming.id);

    audio.oncanplay = () => {
      if (
        this.sessionId !== currentSession ||
        (this.state.phase !== "announcing" && this.state.phase !== "loading") ||
        this.resumingAnnouncement ||
        !audio.paused
      ) {
        return;
      }
      try {
        const retryPromise = audio.play();
        if (retryPromise && typeof retryPromise.catch === "function") {
          void retryPromise.catch(() => undefined);
        }
      } catch {
        // Initial play handler tracks errors.
      }
    };

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        void playPromise.catch(() => {
          if (this.sessionId !== currentSession) return;
          this.state.phase = "paused";
          this.state.message = "音频已准备好，请点击继续播放。";
          this.deps.updateMediaSession({
            title: promoted ? upcoming.title : `即将播放：${upcoming.title}`,
            artist: this.state.seriesTitle || "StoryBloom 绘本馆",
            album: "StoryBloom 绘本馆",
            cover: upcoming.cover,
            playbackState: "paused",
          });
          this.emit();
        });
      }
    } catch {
      if (this.sessionId === currentSession) {
        this.state.phase = "paused";
        this.state.message = "音频已准备好，请点击继续播放。";
        this.emit();
      }
    }
  }

  private playWholeBookAnnouncement(
    expectedSession: number,
    upcoming: SeriesPlaylistItem,
    announcementUrl: string,
    announcementText: string,
    preloadedBookAsset?: BookAudio,
    preloadedBundleKey?: string | null,
  ) {
    const audio = this.deps.getAudio();
    const announcementMode = this.state.languageMode;
    if (!audio) {
      const targetWholeBook = !this.voiceConfig
        ? getBookAudioForMode(upcoming, announcementMode)
        : undefined;
      if ((preloadedBookAsset || targetWholeBook) && !this.voiceConfig) {
        this.startBookInternal(
          upcoming,
          0,
          0,
          announcementMode,
          preloadedBookAsset,
          preloadedBundleKey,
        );
      } else if (upcoming.pages?.length) {
        this.startPlaylistItem(upcoming, 0, 0);
      }
      return;
    }

    this.sessionId += 1;
    const announcementSession = this.sessionId;
    void expectedSession;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.detachTransport();
    if (preloadedBundleKey) {
      this.deps.markPreparedBundleActive(preloadedBundleKey);
    }

    this.state.phase = "announcing";
    this.state.positionMs = 0;
    this.state.durationMs = 0;
    this.state.bookProgressRatio = 1;
    this.state.pendingTarget = upcoming;
    this.state.announcementText = announcementText;
    this.state.announcementPlaying = true;
    this.state.announcementMode = announcementMode;
    this.state.handoffOnly = false;
    this.state.message = announcementText;
    this.state.error = null;

    this.deps.updateMediaSession({
      title: `即将播放：${upcoming.title}`,
      artist: this.state.seriesTitle || "StoryBloom 绘本馆",
      album: "StoryBloom 绘本馆",
      cover: upcoming.cover,
      playbackState: "playing",
      handlers: {
        play: () => {
          void this.resume();
        },
        pause: () => this.pause(),
        stop: () => this.stop(),
        previoustrack: () => {
          this.skipToAdjacentBook(-1);
        },
        nexttrack: () => {
          this.playPendingTargetNow();
        },
      },
    });
    this.emit();

    const finishToUpcoming = (invalidate: boolean) => {
      if (this.sessionId !== announcementSession) return;
      this.clearAnnouncementWatchdog();
      this.resumingAnnouncement = false;
      if (invalidate) {
        this.deps.invalidateAnnouncement(upcoming, announcementMode);
      }
      const targetWholeBook = !this.voiceConfig
        ? getBookAudioForMode(upcoming, announcementMode)
        : undefined;
      if ((preloadedBookAsset || targetWholeBook) && !this.voiceConfig) {
        this.startBookInternal(
          upcoming,
          0,
          0,
          announcementMode,
          preloadedBookAsset,
          preloadedBundleKey,
        );
      } else if (this.startPlaylistItem(upcoming, 0, 0)) {
        return;
      } else {
        this.state.phase = "ended";
        this.state.pendingTarget = upcoming;
        this.state.announcementPlaying = false;
        this.emit();
      }
    };

    audio.onplay = () => {
      if (this.sessionId !== announcementSession) return;
      this.clearAnnouncementWatchdog();
      this.resumingAnnouncement = false;
      this.state.phase = "announcing";
      this.state.announcementPlaying = true;
      this.deps.updateMediaSession({
        title: `即将播放：${upcoming.title}`,
        artist: this.state.seriesTitle || "StoryBloom 绘本馆",
        album: "StoryBloom 绘本馆",
        cover: upcoming.cover,
        playbackState: "playing",
      });
      this.emit();
    };
    audio.onpause = () => {
      if (this.sessionId !== announcementSession || audio.ended) return;
      this.clearAnnouncementWatchdog();
      this.resumingAnnouncement = true;
      this.state.phase = "paused";
      this.deps.updateMediaSession({
        title: `即将播放：${upcoming.title}`,
        artist: this.state.seriesTitle || "StoryBloom 绘本馆",
        album: "StoryBloom 绘本馆",
        cover: upcoming.cover,
        playbackState: "paused",
      });
      this.emit();
    };
    audio.onended = () => finishToUpcoming(false);
    audio.onerror = () => finishToUpcoming(true);

    if (this.deps.announcementWatchdogMs > 0) {
      this.announcementWatchdog = setTimeout(() => {
        finishToUpcoming(false);
      }, this.deps.announcementWatchdogMs / Math.min(1, audio.playbackRate || 1));
    }

    audio.src = announcementUrl;
    audio.preload = "auto";
    audio.load();
    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        void playPromise.catch(() => finishToUpcoming(false));
      }
    } catch {
      finishToUpcoming(false);
    }
  }

  /**
   * Starts a spoken next-book announcement on the shared <audio> element for
   * per-page modes (`en` / `zh-en`) so the announcement bridges route navigation.
   */
  startHandoffAnnouncement(input: {
    fromBookId: string;
    target: SeriesPlaylistItem;
    mode: BrowserNarrationMode;
    announcementUrl: string;
    seriesTitle?: string;
    onComplete?: () => void;
  }): boolean {
    const audio = this.deps.getAudio();
    if (!audio) return false;

    this.sessionId += 1;
    const currentSession = this.sessionId;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.detachTransport();
    this.handoffListeners.clear();
    this.handoffTargetId = input.target.id;
    if (input.onComplete) this.handoffListeners.add(input.onComplete);

    const { text: announcementText } = formatNextBookAnnouncement(
      input.target,
      input.mode,
    );

    this.state = {
      ...this.state,
      bookId: input.fromBookId,
      seriesTitle: input.seriesTitle ?? this.state.seriesTitle,
      languageMode: input.mode,
      phase: "announcing",
      pendingTarget: input.target,
      announcementText,
      announcementPlaying: true,
      announcementMode: input.mode,
      handoffOnly: true,
      positionMs: 0,
      durationMs: 0,
      bookProgressRatio: 1,
      message: announcementText,
      error: null,
    };

    this.deps.updateMediaSession({
      title: `即将播放：${input.target.title}`,
      artist: this.state.seriesTitle || "StoryBloom 绘本馆",
      album: "StoryBloom 绘本馆",
      cover: input.target.cover,
      playbackState: "playing",
      handlers: {
        play: () => {
          void this.resume();
        },
        pause: () => this.pause(),
        stop: () => this.cancelPendingTarget(),
        nexttrack: () => {
          this.playPendingTargetNow();
        },
      },
    });
    this.emit();

    const finish = (invalidate: boolean) => {
      if (this.sessionId !== currentSession) return;
      this.clearAnnouncementWatchdog();
      clearAudioElementHandlers(audio);
      if (invalidate) {
        this.deps.invalidateAnnouncement(input.target, input.mode);
      }
      const callbacks = Array.from(this.handoffListeners);
      this.handoffListeners.clear();
      this.handoffTargetId = null;
      this.state = {
        ...INITIAL_STATE,
        continuousPlayback: this.state.continuousPlayback,
        autoAdvance: this.state.autoAdvance,
      };
      this.emit();
      for (const callback of callbacks) callback();
    };

    audio.onplay = () => {
      if (this.sessionId !== currentSession) return;
      this.clearAnnouncementWatchdog();
    };
    audio.onended = () => finish(false);
    audio.onerror = () => finish(true);

    if (this.deps.announcementWatchdogMs > 0) {
      this.announcementWatchdog = setTimeout(() => {
        finish(false);
      }, this.deps.announcementWatchdogMs / Math.min(1, audio.playbackRate || 1));
    }

    audio.src = input.announcementUrl;
    audio.preload = "auto";
    audio.load();
    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        void playPromise.catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
    return true;
  }

  whenHandoffAnnouncementEnds(
    targetBookId: string,
    callback: () => void,
  ): () => void {
    if (!this.isPlayingHandoffFor(targetBookId)) {
      callback();
      return () => {};
    }
    this.handoffListeners.add(callback);
    return () => {
      this.handoffListeners.delete(callback);
    };
  }

  playPendingTargetNow(): boolean {
    const target = this.state.pendingTarget;
    if (!target) return false;
    if (this.state.handoffOnly) {
      const audio = this.deps.getAudio();
      this.sessionId += 1;
      this.clearAnnouncementWatchdog();
      if (audio) {
        clearAudioElementHandlers(audio);
        audio.pause();
      }
      const callbacks = Array.from(this.handoffListeners);
      this.handoffListeners.clear();
      this.handoffTargetId = null;
      this.state = {
        ...INITIAL_STATE,
        continuousPlayback: this.state.continuousPlayback,
        autoAdvance: this.state.autoAdvance,
      };
      this.emit();
      for (const callback of callbacks) callback();
      return true;
    }
    if (this.transport?.inIntro()) {
      this.transport.skipIntro();
      if (this.deps.getAudio()?.paused) {
        void this.resume();
      }
      return true;
    }
    if (isPlayableForMode(target, this.state.languageMode, Boolean(this.voiceConfig))) {
      return this.startPlaylistItem(target, 0, 0);
    }
    return false;
  }

  cancelPendingTarget() {
    this.sessionId += 1;
    this.clearAnnouncementWatchdog();
    this.resumingAnnouncement = false;
    this.handoffTargetId = null;
    this.handoffListeners.clear();
    const audio = this.deps.getAudio();
    this.detachTransport();
    this.deps.markPreparedBundleActive(null);
    if (audio) audio.pause();
    const wasHandoff = this.state.handoffOnly;
    this.state = wasHandoff
      ? {
          ...INITIAL_STATE,
          continuousPlayback: false,
          autoAdvance: this.state.autoAdvance,
        }
      : {
          ...this.state,
          phase: "ended",
          continuousPlayback: false,
          pendingTarget: null,
          announcementText: null,
          announcementPlaying: false,
          handoffOnly: false,
          message: "整本绘本已播放完毕",
        };
    this.deps.clearMediaSession();
    this.emit();
  }

  pauseForSleepTimer() {
    if (
      this.state.phase === "idle" ||
      this.state.phase === "ended" ||
      this.state.phase === "error"
    ) {
      return;
    }

    const audio = this.deps.getAudio();

    if (
      this.state.phase === "announcing" ||
      this.state.handoffOnly ||
      this.state.pendingTarget
    ) {
      this.sessionId += 1;
      this.clearAnnouncementWatchdog();
      this.resumingAnnouncement = false;
      this.handoffTargetId = null;
      this.handoffListeners.clear();
      this.detachTransport();
      this.deps.markPreparedBundleActive(null);
      if (audio) audio.pause();
      const wasHandoff = this.state.handoffOnly;
      this.state = wasHandoff
        ? {
            ...INITIAL_STATE,
            continuousPlayback: this.state.continuousPlayback,
            autoAdvance: this.state.autoAdvance,
          }
        : {
            ...this.state,
            phase: "ended",
            pendingTarget: null,
            announcementText: null,
            announcementPlaying: false,
            handoffOnly: false,
            message: SLEEP_TIMER_TRIGGERED_MESSAGE,
          };
      this.deps.clearMediaSession();
      this.emit();
      return;
    }

    this.state.phase = "paused";
    this.state.message = SLEEP_TIMER_TRIGGERED_MESSAGE;
    if (audio) {
      if (Number.isFinite(audio.currentTime)) {
        this.state.positionMs = audio.currentTime * 1000;
      }
      audio.pause();
    }
    if (this.currentBookItem) {
      this.syncBookMediaSession(this.currentBookItem, "paused");
    }
    this.emit();
  }

  pause() {
    if (
      this.state.phase !== "playing" &&
      this.state.phase !== "announcing" &&
      this.state.phase !== "loading"
    ) {
      return;
    }
    const audio = this.deps.getAudio();
    if (!audio) return;
    audio.pause();
    if (this.state.phase === "loading") {
      this.state.phase = "paused";
      this.emit();
    }
  }

  async resume(): Promise<boolean> {
    if (this.state.phase !== "paused") return false;
    this.deps.sleepTimer.clearTriggeredNotice();
    const audio = this.deps.getAudio();
    if (!audio?.src || this.perPageAudioDirty) {
      this.perPageAudioDirty = false;
      return this.replayCurrentBook(this.state.pageIndex, this.state.positionMs);
    }
    if (!this.resumingAnnouncement) {
      this.prefetchUpcomingAnnouncement();
    }
    try {
      await audio.play();
      return true;
    } catch {
      this.state.phase = "error";
      this.state.error = {
        code: "autoplay_blocked",
        message: "浏览器阻止了音频播放，请再次点击重试。",
        retryable: true,
      };
      this.emit();
      return false;
    }
  }

  replayCurrentBook(pageIndex = 0, resumeFromMs = 0): boolean {
    if (!this.currentBookItem) return false;
    if (
      !this.voiceConfig &&
      getBookAudioForMode(this.currentBookItem, this.state.languageMode)
    ) {
      return this.startBookInternal(
        this.currentBookItem,
        pageIndex,
        resumeFromMs,
        this.state.languageMode,
      );
    }
    if (this.activePages?.length && this.activeStoryKey) {
      return this.startPerPageInternal(
        this.currentBookItem,
        this.activePages,
        this.activeStoryKey,
        this.state.languageMode,
        pageIndex,
        resumeFromMs,
      );
    }
    return this.startPlaylistItem(this.currentBookItem, pageIndex, resumeFromMs);
  }

  selectPage(pageIndex: number) {
    if (this.state.handoffOnly || this.transport?.inIntro()) return false;
    if (this.transport) {
      if (this.transport.pageIndex === pageIndex) return true;
      this.transport.selectPage(pageIndex);
      return true;
    }
    if (this.currentBookItem && this.activePages?.length && this.activeStoryKey) {
      if (pageIndex < 0 || pageIndex >= this.activePages.length) return false;
      const continuePlaying =
        this.state.phase === "playing" || this.state.phase === "loading";
      if (continuePlaying) {
        return this.startPerPageInternal(
          this.currentBookItem,
          this.activePages,
          this.activeStoryKey,
          this.state.languageMode,
          pageIndex,
          0,
        );
      }
      this.perPageAudioDirty = true;
      this.state.pageIndex = pageIndex;
      this.state.positionMs = 0;
      this.state.durationMs = 0;
      this.state.bookProgressRatio =
        this.activePages.length > 0
          ? clampRatio(pageIndex / this.activePages.length)
          : 0;
      this.emit();
      return true;
    }
    if (
      this.currentBookItem &&
      this.state.totalPages > 0 &&
      pageIndex >= 0 &&
      pageIndex < this.state.totalPages
    ) {
      this.perPageAudioDirty = true;
      this.state.pageIndex = pageIndex;
      this.state.positionMs = 0;
      this.state.durationMs = 0;
      this.state.bookProgressRatio = clampRatio(pageIndex / this.state.totalPages);
      this.emit();
      return true;
    }
    return false;
  }

  skipToAdjacentBook(delta: -1 | 1): boolean {
    if (!this.state.bookId || this.state.handoffOnly) return false;
    const currentId = this.state.bookId;
    if (delta < 0 && this.state.playbackOrderMode === "shuffle") {
      while (this.shuffleHistory.length > 0) {
        const previousId = this.shuffleHistory.pop()!;
        if (previousId === currentId) continue;
        const candidate = this.playlist.find((item) => item.id === previousId);
        if (
          isPlayableForMode(
            candidate,
            this.state.languageMode,
            Boolean(this.voiceConfig),
          )
        ) {
          this.plannedShuffleNext = null;
          this.suppressShuffleHistoryPush = true;
          try {
            return this.startPlaylistItem(candidate, 0, 0);
          } finally {
            this.suppressShuffleHistoryPush = false;
          }
        }
      }
    }
    const candidate =
      delta > 0
        ? this.resolveUpcomingBook(currentId, { manual: true, consumePlan: true })
        : resolvePreviousSeriesBook(
            this.playlist,
            currentId,
            this.state.playbackOrderMode,
            { historyIds: this.shuffleHistory },
          );
    if (!isPlayableForMode(candidate, this.state.languageMode, Boolean(this.voiceConfig))) {
      return false;
    }
    this.suppressShuffleHistoryPush = delta < 0;
    try {
      return this.startPlaylistItem(candidate, 0, 0);
    } finally {
      this.suppressShuffleHistoryPush = false;
    }
  }

  playPlaylistBook(bookId: string): boolean {
    if (!bookId) return false;
    const target = this.playlist.find((item) => item.id === bookId);
    if (!target) return false;
    if (target.id === this.state.bookId && !this.state.handoffOnly) {
      if (
        this.state.phase === "paused" &&
        !this.resumingAnnouncement &&
        !this.transport?.inIntro()
      ) {
        void this.resume();
        return true;
      }
      if (this.state.phase === "playing" || this.state.phase === "loading") {
        return true;
      }
      return this.replayCurrentBook(0, 0);
    }
    if (this.transport?.inIntro() && this.state.pendingTarget?.id === target.id) {
      this.transport.skipIntro();
      if (this.deps.getAudio()?.paused) {
        void this.resume();
      }
      return true;
    }
    if (isPlayableForMode(target, this.state.languageMode, Boolean(this.voiceConfig))) {
      return this.startPlaylistItem(target, 0, 0);
    }
    return false;
  }

  setContinuousPlayback(enabled: boolean) {
    if (this.state.continuousPlayback === enabled) return;
    this.state.continuousPlayback = enabled;
    if (
      enabled &&
      (this.state.phase === "playing" || this.state.phase === "loading")
    ) {
      this.prefetchUpcomingAnnouncement();
    }
    this.emit();
  }

  stop() {
    this.deps.sleepTimer.clear();
    this.clearAnnouncementWatchdog();
    this.sessionId += 1;
    this.resumingAnnouncement = false;
    this.handoffTargetId = null;
    this.handoffListeners.clear();
    this.detachTransport();
    this.deps.markPreparedBundleActive(null);
    this.currentBookItem = null;
    this.activePages = null;
    this.voiceConfig = null;
    this.perPageFinishedHandler = null;
    const audio = this.deps.getAudio();
    if (audio) {
      audio.pause();
    }
    this.state = {
      ...INITIAL_STATE,
      continuousPlayback: this.state.continuousPlayback,
      autoAdvance: this.state.autoAdvance,
      playbackOrderMode: this.state.playbackOrderMode,
    };
    this.shufflePlayedIds.clear();
    this.shuffleHistory = [];
    this.plannedShuffleNext = null;
    this.deps.clearMediaSession();
    this.clearPersistedSession();
    this.emit(false);
  }

  private prefetchUpcomingAnnouncement() {
    if (!this.state.bookId) return;
    this.prefetchUpcomingForBook(this.state.bookId);
  }

  private prefetchUpcomingForBook(bookId: string) {
    if (
      !this.state.continuousPlayback ||
      this.state.playbackOrderMode === "single"
    ) {
      return;
    }
    const upcoming = this.resolveUpcomingBook(bookId, { consumePlan: false });
    if (!upcoming || upcoming.id === bookId) return;
    if (this.preferCloudTts) {
      void this.deps.prefetchAnnouncement(upcoming, this.state.languageMode);
    }
    if (this.state.languageMode === "zh" && upcoming.chineseAudio) {
      void this.deps.prefetchNextBookBundle(upcoming, this.preferCloudTts);
    }
  }

  private syncBookMediaSession(
    book: SeriesPlaylistItem,
    playbackState: "playing" | "paused" | "none",
  ) {
    const mode = this.state.languageMode;
    const hasFamilyVoice = Boolean(this.voiceConfig);
    const hasPrev = isPlayableForMode(
      resolvePreviousSeriesBook(
        this.playlist,
        book.id,
        this.state.playbackOrderMode,
        { historyIds: this.shuffleHistory },
      ),
      mode,
      hasFamilyVoice,
    );
    const hasNext = isPlayableForMode(
      resolveNextSeriesBook(this.playlist, book.id, this.state.playbackOrderMode, {
        playedIds: this.shufflePlayedIds,
        random: this.deps.random,
        manual: true,
      }),
      mode,
      hasFamilyVoice,
    );
    this.deps.updateMediaSession({
      title: book.title,
      artist: this.state.seriesTitle || "StoryBloom 绘本馆",
      album: "StoryBloom 绘本馆",
      cover: book.cover,
      playbackState,
      handlers: {
        play: () => {
          void this.resume();
        },
        pause: () => this.pause(),
        stop: () => this.stop(),
        previoustrack: hasPrev ? () => { this.skipToAdjacentBook(-1); } : null,
        nexttrack: hasNext ? () => { this.skipToAdjacentBook(1); } : null,
      },
    });
  }

  private persistBookProgress(
    bookId: string,
    pageIndex: number,
    totalPages: number,
    positionMs: number,
    completed: boolean,
    languageMode: BrowserNarrationMode,
  ) {
    // When the book is currently mounted, LibraryBookExperience persists
    // progress and syncs to cloud. Always persist completion or background books.
    if (!completed && bookId === this.claimedBookId) {
      return;
    }
    const fingerprint = `${bookId}:${languageMode}:${pageIndex}:${completed ? 1 : 0}`;
    if (this.lastSavedPageByBook.get(bookId) === fingerprint) {
      return;
    }
    this.lastSavedPageByBook.set(bookId, fingerprint);
    const contentType = this.currentBookItem?.contentType ?? "library";
    void (async () => {
      const existing = await this.deps.getProgress(contentType, bookId).catch(() => null);
      const now = new Date().toISOString();
      const maxPageIndex = Math.max(existing?.maxPageIndex ?? 0, pageIndex);
      const completedAt = completed ? now : existing?.completedAt;
      const record: ReadingProgressRecord = {
        contentType,
        contentId: bookId,
        pageIndex,
        maxPageIndex,
        ...(positionMs > 0 && !completed ? { positionMs: Math.floor(positionMs) } : {}),
        languageMode,
        playbackMode: "page",
        autoAdvance: this.state.autoAdvance,
        progressPercent: calculateReadingProgressPercent(
          maxPageIndex,
          totalPages,
          Boolean(completedAt),
        ),
        ...(completedAt ? { completedAt } : {}),
        lastReadAt: now,
        updatedAt: now,
      };
      await this.deps.saveProgress(record);
    })().catch(() => undefined);
  }
}

export const seriesAudioPlayer = new SeriesAudioPlayer();
