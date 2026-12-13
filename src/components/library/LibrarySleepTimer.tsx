"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Timer } from "@phosphor-icons/react";
import {
  formatSleepTimerCompact,
  formatSleepTimerStatusText,
  SLEEP_TIMER_OPTIONS,
  sleepTimer,
  type SleepTimerPresetId,
  type SleepTimerState,
} from "@/lib/reader/sleep-timer";

export default function LibrarySleepTimer({
  allowMultiBook = true,
  variant = "toolbar",
}: {
  allowMultiBook?: boolean;
  variant?: "toolbar" | "panel" | "mini";
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [timerState, setTimerState] = useState<SleepTimerState>(() =>
    sleepTimer.getState(),
  );

  useEffect(() => {
    setTimerState(sleepTimer.getState());
    return sleepTimer.subscribe(setTimerState);
  }, []);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (
        detailsRef.current &&
        event.target instanceof Node &&
        !detailsRef.current.contains(event.target)
      ) {
        detailsRef.current.open = false;
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  const options = SLEEP_TIMER_OPTIONS.filter(
    (option) => allowMultiBook || !option.requiresMultiBook,
  );
  const active = timerState.mode !== "off";
  const compactBadge = formatSleepTimerCompact(timerState);
  const statusText = formatSleepTimerStatusText(timerState);

  const handleSelect = (presetId: SleepTimerPresetId) => {
    sleepTimer.setPreset(presetId);
    if (detailsRef.current) {
      detailsRef.current.open = false;
    }
  };

  const summaryLabel = active
    ? `定时关闭：${statusText}`
    : "定时关闭";

  const triggerClass =
    variant === "mini"
      ? `library-sleep-timer-trigger library-sleep-timer-trigger-mini${
          active ? " is-active" : ""
        }`
      : `library-reader-icon-btn library-sleep-timer-trigger${
          active ? " is-active" : ""
        }`;

  return (
    <details
      ref={detailsRef}
      className={`library-sleep-timer library-sleep-timer-${variant}`}
      data-active={active ? "true" : "false"}
      onKeyDown={(event) => {
        if (event.key === "Escape" && detailsRef.current?.open) {
          event.stopPropagation();
          detailsRef.current.open = false;
          detailsRef.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        className={triggerClass}
        aria-label={summaryLabel}
        title={summaryLabel}
      >
        <Timer aria-hidden="true" weight={active ? "fill" : "regular"} />
        {compactBadge ? (
          <span className="library-sleep-timer-badge">{compactBadge}</span>
        ) : null}
      </summary>

      <div
        className="library-sleep-timer-popover"
        role="group"
        aria-label="定时关闭选项"
      >
        <div className="library-sleep-timer-head">
          <div className="library-sleep-timer-head-copy">
            <strong>定时关闭</strong>
            <span className="library-sleep-timer-status" aria-live="polite">
              {statusText}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={active}
            aria-label={active ? "关闭定时" : "开启定时"}
            className={`library-sleep-timer-switch${active ? " is-on" : ""}`}
            onClick={() => sleepTimer.toggle(allowMultiBook)}
          >
            <span className="library-sleep-timer-switch-thumb" aria-hidden="true" />
          </button>
        </div>

        <div className="library-sleep-timer-grid">
          {options.map((option) => {
            const selected = active && timerState.presetId === option.id;
            return (
              <button
                key={option.id}
                type="button"
                className={`library-sleep-timer-option${
                  selected ? " is-selected" : ""
                }`}
                aria-pressed={selected}
                onClick={() => handleSelect(selected ? "off" : option.id)}
              >
                <span>{option.label}</span>
                {selected ? <Check aria-hidden="true" weight="bold" /> : null}
              </button>
            );
          })}
        </div>

        <p className="library-sleep-timer-hint">
          按分钟定时到期前，音量会温和淡出 3 秒后暂停。
        </p>
      </div>
    </details>
  );
}
