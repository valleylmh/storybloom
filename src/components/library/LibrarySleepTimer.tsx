"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Timer } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import {
  formatLocalizedSleepTimerCompact,
  formatLocalizedSleepTimerStatus,
  getLocalizedSleepTimerOptionLabel,
} from "@/lib/i18n/locale";
import {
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
  const { locale, isEn, t } = useLocale();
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
  const compactBadge = formatLocalizedSleepTimerCompact(timerState, locale);
  const statusText = formatLocalizedSleepTimerStatus(timerState, locale);

  const handleSelect = (presetId: SleepTimerPresetId) => {
    sleepTimer.setPreset(presetId);
    if (detailsRef.current) {
      detailsRef.current.open = false;
    }
  };

  const summaryLabel = active
    ? isEn
      ? `Sleep timer: ${statusText}`
      : `定时关闭：${statusText}`
    : t("定时关闭", "Sleep timer");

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
        aria-label={t("定时关闭选项", "Sleep timer options")}
      >
        <div className="library-sleep-timer-head">
          <div className="library-sleep-timer-head-copy">
            <strong>{t("定时关闭", "Sleep timer")}</strong>
            {active ? (
              <span className="library-sleep-timer-status" aria-live="polite">
                {statusText}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={active}
            aria-label={
              active
                ? t("关闭定时", "Turn off sleep timer")
                : t("开启定时", "Turn on sleep timer")
            }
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
                <span>{getLocalizedSleepTimerOptionLabel(option, locale)}</span>
                {selected ? <Check aria-hidden="true" weight="bold" /> : null}
              </button>
            );
          })}
        </div>

        <p className="library-sleep-timer-hint">
          {t(
            "按分钟定时到期前，音量会温和淡出 3 秒后暂停。",
            "Timed sessions fade out gently over 3 seconds before pausing.",
          )}
        </p>
      </div>
    </details>
  );
}
