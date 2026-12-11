"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle, SpinnerGap } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { trackA7sEvent } from "@/lib/a7s";
import { ACCOUNT_PASSWORD_PATH, sanitizeReturnTo } from "@/lib/auth/return-to";
import styles from "./AuthForms.module.css";

export type LoginPanelVariant = "default" | "family";

export default function LoginPanel({
  next = "/",
  variant = "default",
}: {
  next?: string;
  variant?: LoginPanelVariant;
}) {
  const { session, loading, error: authError, sendEmailCode, verifyEmailCode, signInWithPassword, sendPasswordReset } = useAuth();
  const [method, setMethod] = useState<"password" | "code" | "reset">("password");
  const [setupAfterCode, setSetupAfterCode] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const pending = useRef(false);
  const router = useRouter();
  useEffect(() => {
    const update = () => setSeconds(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const returnTo = setupAfterCode ? ACCOUNT_PASSWORD_PATH : sanitizeReturnTo(next);
  const family = variant === "family";

  function chooseMethod(value: typeof method, setup = false) {
    if (pending.current) return;
    setMethod(value);
    setSetupAfterCode(setup);
    setSent(false);
    setResetSent(false);
    setCode("");
    setNotice("");
  }

  async function sendCode(address = email) {
    if (pending.current || Date.now() < retryAt) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await sendEmailCode(address);
      setEmail(address.trim());
      setSent(true);
      setCode("");
      setRetryAt(Date.now() + 60_000);
    } catch {
      setNotice("验证码发送失败，请检查邮箱；若操作频繁，请稍后重试。");
      setRetryAt(Date.now() + 60_000);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || (method === "reset" && Date.now() < retryAt)) return;
    const fields = new FormData(event.currentTarget);
    const address = String(fields.get("email") || "").trim();
    const password = fields.get("password");
    setEmail(address);
    if (method === "code") { await sendCode(address); return; }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      if (method === "reset") {
        await sendPasswordReset(address);
        setRetryAt(Date.now() + 60_000);
        setResetSent(true);
      } else if (typeof password === "string") {
        await signInWithPassword(address, password);
        trackA7sEvent("login_completed", {
          method: "password",
          variant,
        });
        router.replace(returnTo);
      }
    } catch (cause) {
      const errorCode = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
      setNotice(method === "reset" ? "重设邮件暂未发出，请检查邮箱和网络后重试。"
        : errorCode === "over_request_rate_limit" ? "登录尝试过于频繁，请稍后再试。"
        : errorCode === "invalid_credentials" || errorCode === "email_not_confirmed"
          ? "邮箱或密码未通过验证。你也可以用邮箱验证码登录。"
          : "暂时无法登录，请检查网络后重试，或使用邮箱验证码。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      await verifyEmailCode(email, code);
      trackA7sEvent("login_completed", {
        method: "email_code",
        variant,
      });
      router.replace(returnTo);
    } catch {
      setNotice("验证码无效或已过期，请检查邮件中的最新验证码，或重新发送。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="family-login-shell">
      <div className="family-login">
        <Link href="/" className="family-back">
          <ArrowLeft /> 返回首页
        </Link>
        <Link href="/" className="family-login-brand">
          StoryBloom<span>{family ? "家庭角色库" : "我的账户"}</span>
        </Link>
        <p className="family-kicker">
          {family ? "PRIVATE FAMILY LIBRARY" : "YOUR STORYBLOOM ACCOUNT"}
        </p>
        <h1>
          {family ? (
            <>
              把最熟悉的人，<br />写进每一页故事里
            </>
          ) : (
            <>
              登录后，继续管理<br />属于你的故事
            </>
          )}
        </h1>
        <p>
          {family
            ? "保存一次家庭角色，以后只用一句话，就能让孩子和家人一起走进新的绘本冒险。"
            : "用同一邮箱登录手机和电脑，即可查看账号中的绘本和成长记录。"}
        </p>

        {!session && <div className={styles.methods} role="group" aria-label="登录方式">
          <button type="button" aria-pressed={method !== "code"} disabled={busy || loading} onClick={() => chooseMethod("password")}>密码登录</button>
          <button type="button" aria-pressed={method === "code"} disabled={busy || loading} onClick={() => chooseMethod("code")}>验证码登录</button>
        </div>}
        {session ? (
          <div className="family-mail-sent">
            <CheckCircle size={24} />
            <span>
              已登录为<br />
              <strong>{session.user.email || "StoryBloom 用户"}</strong>
            </span>
            <small>
              <Link href={returnTo}>继续前往原页面</Link>
              {returnTo !== ACCOUNT_PASSWORD_PATH && <> · <Link href={ACCOUNT_PASSWORD_PATH}>设置登录密码</Link></>}
            </small>
          </div>
        ) : method === "code" && sent ? (
          <div>
            <p role="status">验证码已发送至 <strong>{email}</strong>，请输入邮件中的数字验证码。</p>
            <form onSubmit={handleVerify}>
              <label>
                <span>邮箱验证码</span>
                <input type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus required
                  pattern="[0-9]{6,10}" minLength={6} maxLength={10} value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  placeholder="输入验证码" disabled={busy} />
              </label>
              <button disabled={busy || loading}>{busy ? "正在验证…" : "验证并登录"}</button>
            </form>
            <div className="email-code-actions">
              <button type="button" disabled={busy || seconds > 0} onClick={() => void sendCode()}>
                {seconds > 0 ? `${seconds} 秒后可重发` : "重新发送"}
              </button>
              <button type="button" disabled={busy} onClick={() => { setSent(false); setCode(""); setNotice(""); }}>更换邮箱</button>
            </div>
            <p>没有收到？请检查垃圾邮件。新邮箱验证后将自动注册。</p>
          </div>
        ) : (
          <>
          {method === "reset" && <p>输入账号邮箱，在此浏览器打开邮件中的链接即可重设密码。</p>}
          {setupAfterCode && <p>先用原来的邮箱验证身份，登录后即可设置密码。</p>}
          <form key={method} className={styles.loginForm} onSubmit={handleSubmit}>
            <label>
              <span>家长邮箱</span>
              <input
                disabled={busy || loading}
                type="email"
                required
                defaultValue={email}
                onChange={(event) => { setEmail(event.target.value); setResetSent(false); setNotice(""); }}
                placeholder="name@example.com"
                name="email" autoComplete={method === "password" ? "username" : "email"}
              />
            </label>
            {method === "password" && <label>
              <span>登录密码</span>
              <input type="password" name="password" autoComplete="current-password" required disabled={busy || loading} />
            </label>}
            <button type="submit" disabled={busy || loading || (method !== "password" && seconds > 0)}>
              {busy || loading ? <SpinnerGap className="spin" /> : method === "password" ? "登录"
                : seconds > 0 ? `${seconds} 秒后可重发` : method === "reset" ? "发送重设邮件" : "发送验证码"}
            </button>
          </form>
          {resetSent && <p role="status">如该邮箱已注册，请查收密码重设邮件。</p>}
          {method === "password" && <div className={styles.actions}>
            <button type="button" disabled={busy || loading} onClick={() => chooseMethod("code", true)}>首次设置密码</button>
            <button type="button" disabled={busy || loading} onClick={() => chooseMethod("reset")}>忘记密码？</button>
          </div>}
          </>
        )}

        {notice || authError ? (
          <p className="family-error" role="alert">{notice || authError}</p>
        ) : null}
        <small className="family-privacy">
          <span>私</span>新邮箱可通过验证码注册，家庭资料由家长管理。
        </small>
      </div>
      <aside className="family-login-visual" aria-hidden="true">
        <div className="family-orbit family-orbit-one" />
        <div className="family-orbit family-orbit-two" />
        <div className="family-portrait family-portrait-child"><span>孩子</span></div>
        <div className="family-portrait family-portrait-parent"><span>家人</span></div>
        <div className="family-portrait family-portrait-pet"><span>宠物</span></div>
        <div className="family-visual-copy">
          <p>{family ? "一次创建，反复使用" : "匿名创作，登录管理"}</p>
          <strong>
            {family ? (
              <>每个新故事，<br />都有熟悉的人。</>
            ) : (
              <>创作不设门槛，<br />账户始终可选。</>
            )}
          </strong>
        </div>
      </aside>
    </section>
  );
}
