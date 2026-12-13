"use client";

import { useId, useState } from "react";
import { Check, Eye, EyeSlash } from "@phosphor-icons/react";
import { evaluatePassword } from "@/lib/auth/password-rules";
import type { AuthLocale } from "@/lib/auth/auth-copy";
import { getAuthCopy } from "@/lib/auth/auth-copy";
import styles from "./AuthForms.module.css";

export default function PasswordField({
  label,
  value,
  onChange,
  placeholder,
  name = "password",
  autoComplete = "current-password",
  disabled = false,
  required = true,
  autoFocus = false,
  showStrength = false,
  locale = "zh",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  name?: string;
  autoComplete?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  showStrength?: boolean;
  locale?: AuthLocale;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  const copy = getAuthCopy(locale);
  const evaluation = showStrength ? evaluatePassword(value) : null;

  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel} htmlFor={inputId}>
        {label}
      </label>
      <div className={styles.passwordWrap}>
        <input
          id={inputId}
          className={styles.input}
          type={visible ? "text" : "password"}
          name={name}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
        />
        <button
          type="button"
          className={styles.eyeButton}
          aria-label={visible ? copy.hidePassword : copy.showPassword}
          aria-pressed={visible}
          disabled={disabled}
          onClick={() => setVisible((prev) => !prev)}
        >
          {visible ? <EyeSlash size={18} /> : <Eye size={18} />}
        </button>
      </div>

      {showStrength && evaluation && (
        <div className={styles.strengthBox}>
          {evaluation.length > 0 && (
            <div className={styles.strengthHeader}>
              <div className={styles.strengthBars} data-level={evaluation.level} aria-hidden="true">
                <span data-active={evaluation.score >= 1 ? "true" : undefined} />
                <span data-active={evaluation.score >= 2 ? "true" : undefined} />
                <span data-active={evaluation.score >= 3 ? "true" : undefined} />
              </div>
              <span className={styles.strengthText} data-level={evaluation.level}>
                {copy.strengthLabel[evaluation.level]}
              </span>
            </div>
          )}
          <ul className={styles.ruleList}>
            <li data-met={evaluation.meetsMinLength ? "true" : undefined}>
              <Check size={13} weight="bold" aria-hidden="true" />
              <span>{copy.ruleMinLength}</span>
            </li>
            <li data-met={evaluation.hasLetterAndNumber ? "true" : undefined}>
              <Check size={13} weight="bold" aria-hidden="true" />
              <span>{copy.ruleLetterNumber}</span>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
