/// <reference types="miniprogram-api-typings" />
import { catalog } from "./content";
import { saveProgress } from "./device";
import { pageAtTime, validBookAudio } from "./book-audio";
import type { Book, BookAudio, BookSummary } from "./types";

export interface BackgroundState {
  bookId: string; pageIndex: number;
  status: "idle" | "buffering" | "playing" | "paused" | "ended" | "error";
  error: string;
}
export class BackgroundNarration {
  state: BackgroundState = { bookId: "", pageIndex: 0, status: "idle", error: "" };
  private manager?: WechatMiniprogram.BackgroundAudioManager;
  private audio?: BookAudio;
  private url = "";
  private seeking?: number;
  private listeners = new Set<(state: BackgroundState) => void>();
  subscribe(listener: (state: BackgroundState) => void) {
    this.listeners.add(listener); listener({ ...this.state });
    return () => { this.listeners.delete(listener); };
  }
  private emit(status = this.state.status, error = "") {
    this.state = { ...this.state, status, error };
    this.listeners.forEach(listener => listener({ ...this.state }));
  }
  private current() { return Boolean(this.url) && this.manager?.src === this.url; }
  private getManager() {
    if (this.manager) return this.manager;
    const manager = wx.getBackgroundAudioManager();
    this.manager = manager;
    manager.onPlay(() => { if (this.current()) { this.emit("playing"); this.syncPosition(); } });
    manager.onPause(() => { if (this.current() && manager.paused !== false) { this.syncPosition(); this.emit("paused"); } });
    manager.onStop(() => {
      // A late stop for the previous source may arrive after the new one starts.
      if (!this.current() || manager.paused === false) return;
      this.url = ""; this.seeking = undefined; this.emit("idle");
    });
    manager.onWaiting(() => { if (this.current() && this.state.status !== "paused") this.emit("buffering"); });
    manager.onTimeUpdate(() => {
      if (this.current() && this.state.status === "buffering" && manager.paused === false) this.emit("playing");
      this.syncPosition();
    });
    manager.onSeeked(() => this.syncPosition());
    manager.onEnded(() => {
      if (!this.current()) return;
      this.seeking = undefined;
      this.setPage((this.audio?.pageStarts.length || 1) - 1);
      this.url = ""; this.emit("ended");
    });
    manager.onError(() => { if (this.current()) this.fail("音频播放失败，请点击播放重试"); });
    return manager;
  }
  private setPage(pageIndex: number) {
    if (pageIndex === this.state.pageIndex) return;
    this.state.pageIndex = pageIndex;
    saveProgress(catalog.books, this.state.bookId, pageIndex);
    this.emit();
  }
  syncPosition() {
    if (!this.current() || !this.audio || !Number.isFinite(this.manager!.currentTime)) return;
    const time = this.manager!.currentTime;
    // Ignore time notifications from before a pending seek/start offset.
    if (this.seeking !== undefined) {
      if (Math.abs(time - this.seeking) > 1) return;
      this.seeking = undefined;
    }
    this.setPage(pageAtTime(this.audio.pageStarts, time));
  }
  private fail(message: string) {
    this.url = ""; this.seeking = undefined;
    this.manager?.stop(); this.emit("error", message);
  }
  stop() {
    this.url = ""; this.audio = undefined; this.seeking = undefined;
    this.state.bookId = ""; this.manager?.stop(); this.emit("idle");
  }
  pause() {
    if (!this.current()) return;
    this.manager?.pause(); this.emit("paused");
  }
  selectPage(pageIndex: number) {
    if (!this.audio || pageIndex < 0 || pageIndex >= this.audio.pageStarts.length || !this.current()) return false;
    try {
      this.seeking = this.audio.pageStarts[pageIndex];
      this.setPage(pageIndex);
      this.manager!.seek(this.seeking);
      return true;
    } catch { this.fail("跳转音频失败，请点击播放重试"); return false; }
  }
  restart(book: Book, summary: BookSummary) {
    if (this.state.bookId !== book.id || !this.current()) {
      this.start(book, summary, 0);
      return;
    }
    // Seek even if the reader is already on page one. Keep the current source:
    // stop() followed by setting src can deliver onStop after the new onPlay.
    if (!this.selectPage(0)) return;
    saveProgress(catalog.books, book.id, 0);
    try {
      if (this.state.status !== "playing" || this.manager!.paused) {
        this.emit("buffering");
        this.manager!.play();
      }
    } catch { this.fail("无法重新朗读，请重试"); }
  }
  start(book: Book, summary: BookSummary, pageIndex: number) {
    if (this.state.bookId === book.id && this.current()) {
      if (pageIndex !== this.state.pageIndex && !this.selectPage(pageIndex)) return;
      try { this.manager!.play(); } catch { this.fail("无法恢复朗读，请重试"); }
      return;
    }
    // Setting src starts the new track and replaces the previous one.
    this.url = ""; this.audio = undefined; this.seeking = undefined;
    this.state = { bookId: book.id, pageIndex, status: "buffering", error: "" };
    try {
      if (!validBookAudio(book.chineseAudio, book.pages.length)) throw new Error("这本书的中文音频尚未准备好");
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= book.pages.length) throw new Error("阅读页码无效");
      saveProgress(catalog.books, book.id, pageIndex);
      const manager = this.getManager();
      this.audio = book.chineseAudio;
      manager.title = summary.title;
      manager.epname = summary.seriesTitle;
      manager.singer = "StoryBloom 绘本馆";
      manager.coverImgUrl = summary.cover;
      manager.startTime = this.audio.pageStarts[pageIndex];
      this.seeking = manager.startTime;
      this.url = this.audio.url;
      this.emit("buffering");
      manager.src = this.url;
    } catch (error) { this.fail(error instanceof Error ? error.message : "无法开始朗读"); }
  }
}
export const backgroundNarration = new BackgroundNarration();
