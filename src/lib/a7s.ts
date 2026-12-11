export type A7sEventProps = Record<string, string | number | boolean | undefined>;

export interface A7sFunction {
  (name: "visitor", callback?: (id: string | null) => void): string | null;
  (name: string, props?: Record<string, string | number | boolean>): void;
  q?: unknown[][];
  ready?: number;
}

declare global {
  interface Window {
    a7s?: A7sFunction;
  }
}

export function trackA7sEvent(name: string, props?: A7sEventProps): void {
  if (typeof window === "undefined") return;
  try {
    if (!props) {
      window.a7s?.(name);
      return;
    }

    const cleanProps: Record<string, string | number | boolean> = {};
    let count = 0;
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined) continue;
      cleanProps[key] = value;
      count += 1;
    }

    if (count > 0) {
      window.a7s?.(name, cleanProps);
    } else {
      window.a7s?.(name);
    }
  } catch {
    // Never let analytics interfere with product flows.
  }
}
