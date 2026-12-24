"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import styles from "./StoryWorkbench.module.css";

export default function StudioDialog({ title, children, onClose, wide = false, locked = false, closeOnBackdropClick = true, en = false, tone = "studio" }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean; locked?: boolean; closeOnBackdropClick?: boolean; en?: boolean; tone?: "studio" | "library";
}) {
  const label = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus({ preventScroll: true });
    function key(event: KeyboardEvent) {
      if (!panel.current || document.querySelector(".share-dialog-backdrop, .social-share-dialog-backdrop")) return;
      if (event.key === "Escape" && !locked) {
        event.preventDefault();
        close.current();
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex='0']",
      )).filter(item => item.getClientRects().length);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) { event.preventDefault(); return; }
      const focused = document.activeElement;
      if (event.shiftKey && (focused === panel.current || focused === first)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && focused === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      previous?.focus({ preventScroll: true });
    };
  }, [locked]);
  return createPortal(
    <div className={styles.backdrop} onClick={e => { if (e.target === e.currentTarget && closeOnBackdropClick && !locked) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={label} tabIndex={-1}
        className={styles.dialog} data-wide={wide} data-tone={tone}>
        <header className={styles.dialogTitle}>
          <h3 id={label}>{title}</h3>
          <button type="button" className={styles.icon} disabled={locked} aria-label={en ? "Close" : "关闭"} onClick={onClose}><X /></button>
        </header>
        {children}
      </div>
    </div>, document.body,
  );
}
