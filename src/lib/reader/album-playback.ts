// One instance per reader. A spread may cover two consecutive narration tracks.
export function createAlbumPlayback() {
  let visible: number[] = [];
  let failed = false;
  let pending: { page: number; finish: (ok: boolean) => void } | undefined;
  return {
    prepare: undefined as ((page: number) => void) | undefined,
    waitingFor(page: number) { return pending?.page === page; },
    showing(pages: number[], ok = true) {
      visible = pages;
      failed = !ok;
      if (pending && pages.includes(pending.page)) pending.finish(ok);
    },
    wait(page: number, signal: AbortSignal): Promise<boolean> | undefined {
      if (signal.aborted) return Promise.resolve(false);
      // Preserve synchronous playback for cached audio on an already visible page.
      if (visible.includes(page)) return failed ? Promise.resolve(false) : undefined;
      if (document.hidden) return undefined;
      pending?.finish(false);
      return new Promise(resolve => {
        function finish(ok: boolean) {
          signal.removeEventListener("abort", abort);
          document.removeEventListener("visibilitychange", background);
          if (pending?.finish === finish) pending = undefined;
          resolve(ok);
        }
        const abort = () => finish(false);
        // Animation frames stop in background tabs. Keep screen-off listening usable.
        const background = () => { if (document.hidden) finish(true); };
        pending = { page, finish };
        signal.addEventListener("abort", abort, { once: true });
        document.addEventListener("visibilitychange", background);
      });
    },
    detach() {
      visible = [];
      this.prepare = undefined;
      pending?.finish(true);
    },
  };
}
export type AlbumPlayback = ReturnType<typeof createAlbumPlayback>;
