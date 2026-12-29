// One bounded ledger per source, kept by a SQLite-backed Durable Object.
// Only keyed digests and timestamps are persisted, never URLs or raw IPs.
export const HOUR = 3_600_000;
const BURST = 600_000;
export type Access = { kind: "audio" | "image" | "book"; id: string; book?: string };
type Entry = [string, number];
export type WindowState = {
  image: Entry[];
  audio: Entry[];
  pages: Entry[];
  books: Entry[];
  alerts: Record<string, number>;
};
export const emptyState = (): WindowState => ({ image: [], audio: [], pages: [], books: [], alerts: {} });

function trim(rows: Entry[], since: number) {
  const first = rows.findIndex(([, t]) => t > since);
  if (first !== 0) rows.splice(0, first < 0 ? rows.length : first);
}

export function prune(state: WindowState, now: number) {
  for (const rows of [state.image, state.audio, state.pages]) trim(rows, now - HOUR);
  trim(state.books, now - BURST);
  for (const [key, end] of Object.entries(state.alerts)) if (end <= now) delete state.alerts[key];
  return !!(state.image.length || state.audio.length || state.pages.length || state.books.length ||
    Object.keys(state.alerts).length);
}

export function admit(state: WindowState, event: Access, now: number) {
  const alerts: string[] = [];
  function alert(key: string, end: number) {
    if (state.alerts[key] > now) return;
    alerts.push(key);
    state.alerts[key] = end;
  }
  function observe(rows: Entry[], id: string, ttl: number, cap: number, key: string) {
    trim(rows, now - ttl);
    const index = rows.findIndex(([value]) => value === id);
    if (index >= 0) rows.splice(index, 1);
    rows.push([id, now]);
    if (rows.length > cap) alert(key, now + ttl);
    if (rows.length > cap + 1) rows.shift();
  }
  if (event.kind === "book") {
    observe(state.pages, event.id, HOUR, 50, "pages1h");
    return { retryAt: 0, validUntil: 0, changed: true, alerts };
  }
  const rows = state[event.kind];
  trim(rows, now - HOUR);
  const seen = rows.find(([id]) => id === event.id);
  if (seen) return { retryAt: 0, validUntil: seen[1] + HOUR, changed: false, alerts };

  const [short, long] = event.kind === "image" ? [300, 500] : [30, 100];
  const retryAt = Math.max(
    rows.length >= short ? rows[rows.length - short][1] + BURST : 0,
    rows.length >= long ? rows[0][1] + HOUR : 0,
  );
  if (retryAt > now) {
    alert(event.kind + "_limited", retryAt);
    return { retryAt, validUntil: retryAt, changed: alerts.length > 0, alerts };
  }
  rows.push([event.id, now]);
  if (event.kind === "image" && event.book) observe(state.books, event.book, BURST, 20, "innerBooks10m");
  return { retryAt: 0, validUntil: now + HOUR, changed: true, alerts };
}
