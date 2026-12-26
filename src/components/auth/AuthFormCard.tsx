"use client";

import { useLocale } from "@/components/i18n/LocaleProvider";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle,
  EnvelopeSimple,
  Key,
  ShieldCheck,
  SpinnerGap,
  WarningCircle,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { trackA7sEvent } from "@/lib/a7s";
import { ACCOUNT_PASSWORD_PATH, sanitizeReturnTo } from "@/lib/auth/return-to";
import {
  detectAuthLocale,
  getAuthCopy,
  mapAuthErrorMessage,
  type AuthLocale,
} from "@/lib/auth/auth-copy";
import {
  evaluatePassword,
  isValidEmailAddress,
  OTP_CODE_LENGTH,
} from "@/lib/auth/password-rules";
import type { LoginModalMode } from "./AuthProvider";
import OtpCodeInput from "./OtpCodeInput";
import PasswordField from "./PasswordField";
import styles from "./AuthForms.module.css";

type AuthView =
  | "signin_password"
  | "signin_code"
  | "signup_form"
  | "reset_email"
  | "otp_verify"
  | "reset_password";

type OtpPurpose = "login" | "signup" | "reset";

function initialModeToView(mode?: LoginModalMode): AuthView {
  if (mode === "signup") return "signup_form";
  if (mode === "code") return "signin_code";
  if (mode === "reset") return "reset_email";
  return "signin_password";
}

export default function AuthFormCard({
  surface = "page",
  next = "/",
  variant = "default",
  locale,
  initialMode = "signin",
  modalTitle,
  modalSubtitle,
  onSuccess,
}: {
  surface?: "page" | "modal";
  next?: string;
  variant?: "default" | "family";
  locale?: AuthLocale;
  initialMode?: LoginModalMode;
  modalTitle?: string;
  modalSubtitle?: string;
  onSuccess?: () => void;
}) {
  const {
    session,
    loading,
    error: authError,
    sendEmailCode,
    verifyEmailCode,
    signInWithPassword,
    signUpWithPassword,
    resendSignupCode,
    verifySignupCode,
    sendPasswordReset,
    verifyRecoveryCode,
    updatePassword,
  } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const { locale: appLocale } = useLocale();
  const resolvedLocale = detectAuthLocale(pathname, locale ?? appLocale);
  const copy = getAuthCopy(resolvedLocale);
  const returnTo = sanitizeReturnTo(next);

  const [view, setView] = useState<AuthView>(() => initialModeToView(initialMode));
  const [otpPurpose, setOtpPurpose] = useState<OtpPurpose>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [completed, setCompleted] = useState(false);
  const pending = useRef(false);

  // Keep recovery step 3 open even after verifyRecoveryCode establishes a session.
  const suppressSignedInView = view === "reset_password" || completed;

  useEffect(() => {
    if (!retryAt) {
      setSeconds(0);
      return;
    }
    const update = () => setSeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  function switchView(nextView: AuthView) {
    if (pending.current) return;
    setView(nextView);
    setNotice("");
    setAlreadyRegistered(false);
    setCode("");
    if (nextView === "signin_password" || nextView === "signup_form") {
      setNewPassword("");
    }
  }

  const finishAuthSuccess = useCallback(
    (method: string) => {
      trackA7sEvent("login_completed", { method, variant });
      setCompleted(true);
      if (surface === "modal") {
        window.setTimeout(() => {
          onSuccess?.();
          if (next && next !== "/" && next !== pathname) {
            router.push(returnTo);
          }
        }, 420);
      } else {
        router.replace(returnTo);
      }
    },
    [next, onSuccess, pathname, returnTo, router, surface, variant],
  );

  async function handlePasswordLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const trimmed = email.trim();
    if (!isValidEmailAddress(trimmed)) {
      setNotice(copy.emailInvalid);
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await signInWithPassword(trimmed, password);
      setEmail(trimmed);
      finishAuthSuccess("password");
    } catch (cause) {
      setNotice(mapAuthErrorMessage(cause, "password_login", resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleSendOtpLogin(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (pending.current || Date.now() < retryAt) return;
    const trimmed = email.trim();
    if (!isValidEmailAddress(trimmed)) {
      setNotice(copy.emailInvalid);
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await sendEmailCode(trimmed);
      setEmail(trimmed);
      setOtpPurpose("login");
      setCode("");
      setView("otp_verify");
      setRetryAt(Date.now() + 60_000);
    } catch (cause) {
      setNotice(mapAuthErrorMessage(cause, "otp_send", resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleSignUpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const trimmed = email.trim();
    if (!isValidEmailAddress(trimmed)) {
      setNotice(copy.emailInvalid);
      return;
    }
    if (!evaluatePassword(password).canSubmit) {
      setNotice(
        resolvedLocale === "en"
          ? "Please enter a password with at least 8 characters."
          : "请设置至少 8 位的登录密码。",
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    setAlreadyRegistered(false);
    try {
      const result = await signUpWithPassword(trimmed, password);
      setEmail(trimmed);
      if (result.status === "already_registered") {
        setAlreadyRegistered(true);
        return;
      }
      if (result.status === "signed_in") {
        finishAuthSuccess("email_signup");
        return;
      }
      setOtpPurpose("signup");
      setCode("");
      setView("otp_verify");
      setRetryAt(Date.now() + 60_000);
    } catch (cause) {
      setNotice(mapAuthErrorMessage(cause, "signup_submit", resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleSendResetCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (pending.current || Date.now() < retryAt) return;
    const trimmed = email.trim();
    if (!isValidEmailAddress(trimmed)) {
      setNotice(copy.emailInvalid);
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await sendPasswordReset(trimmed);
      setEmail(trimmed);
      setOtpPurpose("reset");
      setCode("");
      setView("otp_verify");
      setRetryAt(Date.now() + 60_000);
    } catch (cause) {
      setNotice(mapAuthErrorMessage(cause, "reset_send", resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleResendCurrentOtp() {
    if (pending.current || Date.now() < retryAt) return;
    const trimmed = email.trim();
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      if (otpPurpose === "signup") {
        await resendSignupCode(trimmed);
      } else if (otpPurpose === "reset") {
        await sendPasswordReset(trimmed);
      } else {
        await sendEmailCode(trimmed);
      }
      setCode("");
      setRetryAt(Date.now() + 60_000);
    } catch (cause) {
      const ctx =
        otpPurpose === "signup"
          ? "signup_resend"
          : otpPurpose === "reset"
            ? "reset_send"
            : "otp_send";
      setNotice(mapAuthErrorMessage(cause, ctx, resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const verifyCodeValue = useCallback(
    async (rawCode: string) => {
      const token = rawCode.trim();
      if (pending.current || token.length < OTP_CODE_LENGTH) return;
      pending.current = true;
      setBusy(true);
      setNotice("");
      try {
        if (otpPurpose === "signup") {
          await verifySignupCode(email, token);
          finishAuthSuccess("email_signup");
        } else if (otpPurpose === "reset") {
          await verifyRecoveryCode(email, token);
          setNewPassword("");
          setView("reset_password");
        } else {
          await verifyEmailCode(email, token);
          finishAuthSuccess("email_code");
        }
      } catch (cause) {
        const ctx =
          otpPurpose === "signup"
            ? "signup_verify"
            : otpPurpose === "reset"
              ? "reset_verify"
              : "otp_verify";
        setNotice(mapAuthErrorMessage(cause, ctx, resolvedLocale));
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [
      email,
      finishAuthSuccess,
      otpPurpose,
      resolvedLocale,
      verifyEmailCode,
      verifyRecoveryCode,
      verifySignupCode,
    ],
  );

  async function handleVerifyOtpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await verifyCodeValue(code);
  }

  async function handleUpdateNewPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (!evaluatePassword(newPassword).canSubmit) {
      setNotice(
        resolvedLocale === "en"
          ? "Please enter a new password with at least 8 characters."
          : "请设置至少 8 位的新密码。",
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await updatePassword(newPassword);
      finishAuthSuccess("password_reset");
    } catch (cause) {
      setNotice(mapAuthErrorMessage(cause, "reset_update", resolvedLocale));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const activeTopTab = view === "signup_form" ? "signup" : "signin";
  const showTopTabs =
    !session &&
    (view === "signin_password" || view === "signin_code" || view === "signup_form");

  const resolvedModalTitle =
    modalTitle ||
    (view === "signup_form" || (view === "otp_verify" && otpPurpose === "signup")
      ? copy.modalTitleSignUp
      : view === "reset_email" ||
          view === "reset_password" ||
          (view === "otp_verify" && otpPurpose === "reset")
        ? copy.modalTitleReset
        : copy.modalTitleSignIn);

  const resolvedModalSubtitle =
    modalSubtitle ||
    (view === "signup_form" || (view === "otp_verify" && otpPurpose === "signup")
      ? copy.modalSubtitleSignUp
      : view === "reset_email" ||
          view === "reset_password" ||
          (view === "otp_verify" && otpPurpose === "reset")
        ? copy.modalSubtitleReset
        : copy.modalSubtitleSignIn);

  if (completed && surface === "modal") {
    return (
      <div className={styles.successState} role="status">
        <span className={styles.successIcon}>
          <CheckCircle size={32} weight="fill" />
        </span>
        <strong>{copy.successToast}</strong>
        <p>{email || session?.user.email || copy.signedInFallback}</p>
      </div>
    );
  }

  return (
    <div className={styles.authCard} data-surface={surface} lang={resolvedLocale === "en" ? "en" : "zh-CN"}>
      {surface === "modal" && (
        <header className={styles.modalHeader}>
          <div className={styles.modalBrand}>StoryBloom</div>
          <h2>{resolvedModalTitle}</h2>
          <p>{resolvedModalSubtitle}</p>
        </header>
      )}

      {session && !suppressSignedInView ? (
        <div className="family-mail-sent">
          <CheckCircle size={24} />
          <span>
            {copy.signedInAs}
            <br />
            <strong>{session.user.email || copy.signedInFallback}</strong>
          </span>
          <small>
            {surface === "modal" ? (
              <button type="button" className={styles.inlineLinkButton} onClick={() => onSuccess?.()}>
                {copy.continuePrevious}
              </button>
            ) : (
              <>
                <Link href={returnTo}>{copy.continuePrevious}</Link>
                {returnTo !== ACCOUNT_PASSWORD_PATH && (
                  <>
                    {" "}· <Link href={ACCOUNT_PASSWORD_PATH}>{copy.passwordSettings}</Link>
                  </>
                )}
              </>
            )}
          </small>
        </div>
      ) : (
        <>
          {showTopTabs && (
            <div className={styles.segmentedTabs} role="tablist" aria-label={copy.tabsAria}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTopTab === "signin"}
                className={styles.segmentedTab}
                disabled={busy || loading}
                onClick={() => switchView("signin_password")}
              >
                {copy.tabSignIn}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTopTab === "signup"}
                className={styles.segmentedTab}
                disabled={busy || loading}
                onClick={() => switchView("signup_form")}
              >
                {copy.tabSignUp}
              </button>
            </div>
          )}

          {view === "signin_password" && (
            <form className={styles.form} onSubmit={handlePasswordLogin} noValidate>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="auth-email-signin">
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-email-signin"
                  className={styles.input}
                  type="email"
                  name="email"
                  autoComplete="username"
                  placeholder={copy.emailPlaceholder}
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setNotice("");
                  }}
                  required
                  disabled={busy || loading}
                />
              </div>

              <PasswordField
                label={copy.passwordLabel}
                value={password}
                onChange={(nextValue) => {
                  setPassword(nextValue);
                  setNotice("");
                }}
                placeholder={copy.passwordPlaceholder}
                autoComplete="current-password"
                disabled={busy || loading}
                locale={resolvedLocale}
              />

              <button type="submit" className={styles.primaryButton} disabled={busy || loading}>
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.signInBusy}</span>
                  </>
                ) : (
                  copy.signInSubmit
                )}
              </button>

              <div className={styles.secondaryRow}>
                <button
                  type="button"
                  className={styles.secondaryChip}
                  disabled={busy || loading}
                  onClick={() => switchView("signin_code")}
                >
                  <EnvelopeSimple size={15} />
                  <span>{copy.switchToCode}</span>
                </button>
                <button
                  type="button"
                  className={styles.textLink}
                  disabled={busy || loading}
                  onClick={() => switchView("reset_email")}
                >
                  {copy.forgotPassword}
                </button>
              </div>
            </form>
          )}

          {view === "signin_code" && (
            <form className={styles.form} onSubmit={handleSendOtpLogin} noValidate>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="auth-email-otp">
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-email-otp"
                  className={styles.input}
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder={copy.emailPlaceholder}
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setNotice("");
                  }}
                  required
                  disabled={busy || loading}
                />
              </div>

              <p className={styles.helperText}>{copy.otpLoginHint}</p>

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy || loading || seconds > 0}
              >
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.sendingCode}</span>
                  </>
                ) : seconds > 0 ? (
                  copy.resendCountdown(seconds)
                ) : (
                  copy.sendCodeSubmit
                )}
              </button>

              <div className={styles.secondaryRow}>
                <button
                  type="button"
                  className={styles.secondaryChip}
                  disabled={busy || loading}
                  onClick={() => switchView("signin_password")}
                >
                  <Key size={15} />
                  <span>{copy.switchToPassword}</span>
                </button>
              </div>
            </form>
          )}

          {view === "signup_form" && (
            <form className={styles.form} onSubmit={handleSignUpSubmit} noValidate>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="auth-email-signup">
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-email-signup"
                  className={styles.input}
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder={copy.emailPlaceholder}
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setAlreadyRegistered(false);
                    setNotice("");
                  }}
                  required
                  disabled={busy || loading}
                />
              </div>

              <PasswordField
                label={copy.newPasswordLabel}
                value={password}
                onChange={(nextValue) => {
                  setPassword(nextValue);
                  setNotice("");
                }}
                placeholder={copy.newPasswordPlaceholder}
                autoComplete="new-password"
                disabled={busy || loading}
                showStrength
                locale={resolvedLocale}
              />

              {alreadyRegistered && (
                <div className={styles.calloutCard} role="status">
                  <div className={styles.calloutHeader}>
                    <WarningCircle size={18} weight="fill" />
                    <strong>{copy.alreadyRegisteredTitle}</strong>
                  </div>
                  <p>{copy.alreadyRegisteredBody}</p>
                  <div className={styles.calloutActions}>
                    <button
                      type="button"
                      className={styles.calloutPrimary}
                      onClick={() => switchView("signin_password")}
                    >
                      {copy.goPasswordLogin}
                    </button>
                    <button
                      type="button"
                      className={styles.calloutSecondary}
                      onClick={() => switchView("signin_code")}
                    >
                      {copy.goOtpLogin}
                    </button>
                    <button
                      type="button"
                      className={styles.calloutSecondary}
                      onClick={() => switchView("reset_email")}
                    >
                      {copy.goResetPassword}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy || loading || !evaluatePassword(password).canSubmit}
              >
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.signUpBusy}</span>
                  </>
                ) : (
                  copy.signUpSubmit
                )}
              </button>

              <p className={styles.helperText}>{copy.signUpHint}</p>
            </form>
          )}

          {view === "reset_email" && (
            <form className={styles.form} onSubmit={handleSendResetCode} noValidate>
              <button
                type="button"
                className={styles.stepBack}
                disabled={busy}
                onClick={() => switchView("signin_password")}
              >
                <ArrowLeft size={15} />
                <span>{copy.resetBackToLogin}</span>
              </button>

              <div className={styles.stepHeader}>
                <h3>{copy.resetHeading}</h3>
                <p>{copy.resetIntro}</p>
              </div>

              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="auth-email-reset">
                  {copy.emailLabel}
                </label>
                <input
                  id="auth-email-reset"
                  className={styles.input}
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder={copy.emailPlaceholder}
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setNotice("");
                  }}
                  required
                  disabled={busy || loading}
                />
              </div>

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy || loading || seconds > 0}
              >
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.sendingCode}</span>
                  </>
                ) : seconds > 0 ? (
                  copy.resendCountdown(seconds)
                ) : (
                  copy.resetSendSubmit
                )}
              </button>
            </form>
          )}

          {view === "otp_verify" && (
            <form className={styles.form} onSubmit={handleVerifyOtpSubmit} noValidate>
              <button
                type="button"
                className={styles.stepBack}
                disabled={busy}
                onClick={() =>
                  switchView(
                    otpPurpose === "signup"
                      ? "signup_form"
                      : otpPurpose === "reset"
                        ? "reset_email"
                        : "signin_code",
                  )
                }
              >
                <ArrowLeft size={15} />
                <span>{copy.changeEmail}</span>
              </button>

              <div className={styles.stepHeader}>
                <h3>
                  {otpPurpose === "signup"
                    ? copy.otpHeadingSignup
                    : otpPurpose === "reset"
                      ? copy.otpHeadingReset
                      : copy.otpHeadingLogin}
                </h3>
                <p role="status">
                  {copy.otpSentPrefix}{" "}
                  <strong className={styles.emailBadge}>{email}</strong>
                </p>
              </div>

              <OtpCodeInput
                value={code}
                onChange={(nextCode) => {
                  setCode(nextCode);
                  if (notice) setNotice("");
                }}
                onComplete={(completeCode) => {
                  void verifyCodeValue(completeCode);
                }}
                disabled={busy || loading}
                hasError={Boolean(notice)}
                groupLabel={copy.otpGroupAria}
                digitLabel={copy.otpDigitAria}
              />

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy || loading || code.length < OTP_CODE_LENGTH}
              >
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.otpVerifying}</span>
                  </>
                ) : otpPurpose === "signup" ? (
                  copy.otpVerifySignupButton
                ) : otpPurpose === "reset" ? (
                  copy.otpVerifyResetButton
                ) : (
                  copy.otpVerifyButton
                )}
              </button>

              <div className={styles.otpFooter}>
                <button
                  type="button"
                  className={styles.textLink}
                  disabled={busy || seconds > 0}
                  onClick={() => void handleResendCurrentOtp()}
                >
                  {seconds > 0 ? copy.resendCountdown(seconds) : copy.resendReady}
                </button>
                <span className={styles.spamHint}>{copy.otpSpamHint}</span>
              </div>
            </form>
          )}

          {view === "reset_password" && (
            <form className={styles.form} onSubmit={handleUpdateNewPassword} noValidate>
              <div className={styles.verifiedBadge} role="status">
                <ShieldCheck size={18} weight="fill" />
                <span>{copy.resetStep3Body}</span>
              </div>

              <div className={styles.stepHeader}>
                <h3>{copy.resetStep3Heading}</h3>
              </div>

              <PasswordField
                label={copy.resetNewPasswordLabel}
                value={newPassword}
                onChange={(nextValue) => {
                  setNewPassword(nextValue);
                  setNotice("");
                }}
                placeholder={copy.newPasswordPlaceholder}
                autoComplete="new-password"
                disabled={busy || loading}
                autoFocus
                showStrength
                locale={resolvedLocale}
              />

              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy || loading || !evaluatePassword(newPassword).canSubmit}
              >
                {busy || loading ? (
                  <>
                    <SpinnerGap size={18} className="spin" />
                    <span>{copy.resetSaving}</span>
                  </>
                ) : (
                  copy.resetSaveSubmit
                )}
              </button>
            </form>
          )}
        </>
      )}

      {notice || authError ? (
        <p className={styles.errorBanner} role="alert">
          <WarningCircle size={16} weight="fill" aria-hidden="true" />
          <span>{notice || authError}</span>
        </p>
      ) : null}

      {surface === "modal" && (
        <small className={styles.modalPrivacy}>
          <span>{copy.privacyBadge}</span>
          {copy.privacyNote}
        </small>
      )}
    </div>
  );
}
