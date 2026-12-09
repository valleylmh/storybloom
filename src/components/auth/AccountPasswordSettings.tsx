"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/hooks/useAuth";
import account from "@/components/account/AccountSettings.module.css";
import styles from "./AuthForms.module.css";

export default function AccountPasswordSettings({ email }: { email: string }) {
  const { supabase, sendPasswordReset } = useAuth();
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [needsCurrent, setNeedsCurrent] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (window.location.hash === "#account-password") heading.current?.focus();
  }, []);

  async function sendVerification(reset = false) {
    if (!supabase || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(""); setNotice("");
    try {
      if (reset) {
        await sendPasswordReset(email);
        setNotice("请在此浏览器打开账号邮箱中的重设链接。");
      } else {
        const response = await supabase.auth.reauthenticate();
        if (response.error) throw response.error;
        setNotice("验证码已发送到账号邮箱。");
      }
    } catch {
      setError("验证邮件暂未发出，请稍后重试。");
    } finally {
      pending.current = false; setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || pending.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get("password") ?? "");
    setError(""); setNotice("");
    if (!password || password !== fields.get("confirm")) {
      setError("两次输入的密码需要一致。");
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({
        password,
        ...(needsCode ? { nonce: String(fields.get("nonce") ?? "").trim() } : {}),
        ...(needsCurrent ? { current_password: String(fields.get("current") ?? "") } : {}),
      });
      if (authError) {
        if (["reauthentication_needed", "reauth_nonce_missing", "reauthentication_not_valid"].includes(authError.code || "")) {
          setNeedsCode(true);
          setError("账号需要再次验证。请获取新的邮箱验证码，再保存密码。");
        } else if (authError.code === "invalid_credentials" || /current.password/i.test(authError.message)) {
          setNeedsCurrent(true);
          setError("请填写账号的当前密码，或通过邮箱重设。");
        } else if (authError.code === "weak_password") {
          setError("这个密码未达到账号的强度要求，请换一个更长、更难猜的密码。");
        } else if (authError.code === "same_password") {
          setError("输入的是当前密码。如要更换，请填写新密码。");
        } else {
          setError("密码未保存，请检查网络和登录状态后重试。");
        }
        return;
      }
      form.reset();
      setNeedsCode(false); setNeedsCurrent(false);
      setNotice("密码已保存，下次可以用这个邮箱和密码登录。");
    } catch {
      setError("暂时无法确认密码是否已保存，请检查网络和登录状态。");
    } finally {
      pending.current = false; setBusy(false);
    }
  }

  return <section id="account-password" className={account.card} aria-labelledby="account-password-title">
    <h2 id="account-password-title" ref={heading} tabIndex={-1}>登录密码</h2>
    <form className={styles.passwordForm} onSubmit={save}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      {needsCurrent && <div className={styles.verification}>
        <label>当前密码<input name="current" type="password" autoComplete="current-password" required disabled={busy} /></label>
        <button type="button" className={account.buttonSecondary} onClick={() => void sendVerification(true)} disabled={busy}>通过邮箱重设</button>
      </div>}
      <label>新密码<input name="password" type="password" autoComplete="new-password" required disabled={busy} /></label>
      <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required disabled={busy} /></label>
      {needsCode && <div className={styles.verification}>
        <label>邮箱验证码<input name="nonce" type="text" inputMode="numeric" autoComplete="one-time-code" required disabled={busy} /></label>
        <button type="button" className={account.buttonSecondary} onClick={() => void sendVerification()} disabled={busy}>获取验证码</button>
      </div>}
      <button type="submit" className={account.button} disabled={busy || !supabase}>{busy ? "处理中…" : "保存登录密码"}</button>
    </form>
    {error && <p role="alert" className={account.error}>{error}</p>}
    {notice && <p role="status" className={account.success}>{notice}</p>}
  </section>;
}
