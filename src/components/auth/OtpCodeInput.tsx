"use client";

import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { OTP_CODE_LENGTH, sanitizeOtpDigits } from "@/lib/auth/password-rules";
import styles from "./AuthForms.module.css";

export default function OtpCodeInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  hasError = false,
  autoFocus = true,
  groupLabel,
  digitLabel,
}: {
  value: string;
  onChange: (nextValue: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  hasError?: boolean;
  autoFocus?: boolean;
  groupLabel: string;
  digitLabel: (index: number) => string;
}) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const lastCompletedRef = useRef("");
  const digits = Array.from({ length: OTP_CODE_LENGTH }, (_, index) => value[index] || "");

  useEffect(() => {
    if (value.length < OTP_CODE_LENGTH) {
      lastCompletedRef.current = "";
    }
  }, [value]);

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const frame = window.requestAnimationFrame(() => {
      inputsRef.current[0]?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, disabled]);

  function focusIndex(index: number) {
    const clamped = Math.max(0, Math.min(OTP_CODE_LENGTH - 1, index));
    const el = inputsRef.current[clamped];
    if (el) {
      el.focus();
      el.select();
    }
  }

  function commitValue(nextValue: string, nextFocusIndex?: number) {
    const clean = sanitizeOtpDigits(nextValue, OTP_CODE_LENGTH);
    onChange(clean);
    if (typeof nextFocusIndex === "number") {
      focusIndex(nextFocusIndex);
    }
    if (clean.length === OTP_CODE_LENGTH && !disabled && lastCompletedRef.current !== clean) {
      lastCompletedRef.current = clean;
      onComplete?.(clean);
    }
  }

  function handleChange(index: number, raw: string) {
    const clean = sanitizeOtpDigits(raw, OTP_CODE_LENGTH);
    if (!clean) {
      const next = digits.slice();
      next[index] = "";
      commitValue(next.join(""));
      return;
    }

    // Multi-character input (paste or iOS/browser one-time-code autofill)
    if (clean.length > 1) {
      const merged =
        clean.length >= OTP_CODE_LENGTH
          ? clean.slice(0, OTP_CODE_LENGTH)
          : `${value.slice(0, index)}${clean}`.slice(0, OTP_CODE_LENGTH);
      const targetIndex = Math.min(merged.length, OTP_CODE_LENGTH - 1);
      commitValue(merged, targetIndex);
      return;
    }

    const next = digits.slice();
    next[index] = clean;
    const joined = next.join("");
    const nextFocus = index < OTP_CODE_LENGTH - 1 ? index + 1 : index;
    commitValue(joined, nextFocus);
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace") {
      event.preventDefault();
      if (digits[index]) {
        const next = digits.slice();
        next[index] = "";
        commitValue(next.join(""), index);
      } else if (index > 0) {
        const next = digits.slice();
        next[index - 1] = "";
        commitValue(next.join(""), index - 1);
      }
      return;
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusIndex(index - 1);
      return;
    }
    if (event.key === "ArrowRight" && index < OTP_CODE_LENGTH - 1) {
      event.preventDefault();
      focusIndex(index + 1);
    }
  }

  function handlePaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    const pasted = sanitizeOtpDigits(event.clipboardData.getData("text"), OTP_CODE_LENGTH);
    if (!pasted) return;
    event.preventDefault();
    const merged =
      pasted.length >= OTP_CODE_LENGTH || index === 0
        ? pasted.slice(0, OTP_CODE_LENGTH)
        : `${value.slice(0, index)}${pasted}`.slice(0, OTP_CODE_LENGTH);
    commitValue(merged, Math.min(merged.length, OTP_CODE_LENGTH - 1));
  }

  return (
    <div
      className={styles.otpGrid}
      role="group"
      aria-label={groupLabel}
      data-error={hasError ? "true" : undefined}
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          aria-label={digitLabel(index + 1)}
          className={styles.otpCell}
          data-filled={digit ? "true" : undefined}
          value={digit}
          disabled={disabled}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => handleChange(index, event.target.value)}
          onKeyDown={(event) => handleKeyDown(index, event)}
          onPaste={(event) => handlePaste(index, event)}
        />
      ))}
    </div>
  );
}
