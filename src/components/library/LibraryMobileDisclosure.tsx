"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react";

/**
 * Desktop: transparent wrapper rendering children directly in normal flow.
 * Mobile (<= 680px): renders as a native grouped collapsible disclosure row
 * collapsed by default to keep the mobile detail view focused and App-like,
 * while keeping all children SSR-rendered for SEO.
 */
export default function LibraryMobileDisclosure({
  title,
  summary,
  className = "",
  children,
}: {
  title: string;
  summary?: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();

  useEffect(() => {
    setOpen(false);
  }, [title]);

  return (
    <div
      className={`library-mobile-disclosure ${className}`.trim()}
      data-open={open ? "true" : "false"}
    >
      <button
        type="button"
        className="library-mobile-disclosure-trigger"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="library-mobile-disclosure-copy">
          <strong>{title}</strong>
          {summary ? <small>{summary}</small> : null}
        </span>
        <CaretDown
          aria-hidden="true"
          weight="bold"
          className="library-mobile-disclosure-caret"
        />
      </button>
      <div id={contentId} className="library-mobile-disclosure-body">
        {children}
      </div>
    </div>
  );
}
