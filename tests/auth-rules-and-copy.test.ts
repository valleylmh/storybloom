import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import {
  evaluatePassword,
  isValidEmailAddress,
  MIN_PASSWORD_LENGTH,
  OTP_CODE_LENGTH,
  sanitizeOtpDigits,
} from "@/lib/auth/password-rules";
import {
  detectAuthLocale,
  getAuthCopy,
  isRateLimitError,
  mapAuthErrorMessage,
} from "@/lib/auth/auth-copy";
import { openLoginModalFromLink } from "@/lib/auth/modal-trigger";

describe("password rules and OTP sanitization", () => {
  it("evaluates password strength levels and minimum length accurately", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(OTP_CODE_LENGTH).toBe(6);

    const empty = evaluatePassword("");
    expect(empty.level).toBe("empty");
    expect(empty.canSubmit).toBe(false);

    const short = evaluatePassword("abc123");
    expect(short.meetsMinLength).toBe(false);
    expect(short.canSubmit).toBe(false);

    const weakLong = evaluatePassword("aaaaaaaa");
    expect(weakLong.meetsMinLength).toBe(true);
    expect(weakLong.canSubmit).toBe(true);
    expect(weakLong.level).toBe("weak");

    const medium = evaluatePassword("story123");
    expect(medium.meetsMinLength).toBe(true);
    expect(medium.hasLetterAndNumber).toBe(true);
    expect(medium.level).toBe("medium");

    const strong = evaluatePassword("StoryBloom#2026");
    expect(strong.level).toBe("strong");
    expect(strong.score).toBe(3);
  });

  it("sanitizes OTP input to 6 numeric digits", () => {
    expect(sanitizeOtpDigits(" 123-456 ")).toBe("123456");
    expect(sanitizeOtpDigits("12a34b56789")).toBe("123456");
    expect(sanitizeOtpDigits("abc")).toBe("");
  });

  it("validates basic email formats", () => {
    expect(isValidEmailAddress("parent@example.com")).toBe(true);
    expect(isValidEmailAddress("  parent+kid@storybloom.cn ")).toBe(true);
    expect(isValidEmailAddress("not-an-email")).toBe(false);
    expect(isValidEmailAddress("a@b")).toBe(false);
  });
});

describe("bilingual auth copy and error mapping", () => {
  it("detects locale from pathname with explicit override", () => {
    expect(detectAuthLocale("/")).toBe("zh");
    expect(detectAuthLocale("/me/books")).toBe("zh");
    expect(detectAuthLocale("/en")).toBe("en");
    expect(detectAuthLocale("/en/library")).toBe("en");
    expect(detectAuthLocale("/en/library", "zh")).toBe("zh");
    expect(detectAuthLocale("/login", "en")).toBe("en");
  });

  it("maps rate limit, credential, OTP, and password errors in both locales", () => {
    expect(isRateLimitError({ code: "over_request_rate_limit" })).toBe(true);
    expect(isRateLimitError({ message: "For security purposes, you can only request this after 50 seconds." })).toBe(true);

    expect(mapAuthErrorMessage({ code: "invalid_credentials" }, "password_login", "zh")).toContain("邮箱或密码不正确");
    expect(mapAuthErrorMessage({ code: "invalid_credentials" }, "password_login", "en")).toContain("Email or password");

    expect(mapAuthErrorMessage({ code: "otp_expired" }, "signup_verify", "zh")).toContain("已过期");
    expect(mapAuthErrorMessage({ code: "otp_expired" }, "signup_verify", "en")).toContain("expired");

    expect(mapAuthErrorMessage({ code: "same_password" }, "reset_update", "zh")).toContain("不能与原密码相同");
    expect(mapAuthErrorMessage({ code: "weak_password" }, "reset_update", "en")).toContain("stronger password");
  });

  it("provides complete bilingual copy sets", () => {
    const zh = getAuthCopy("zh");
    const en = getAuthCopy("en");
    expect(zh.tabSignIn).toBe("登录");
    expect(zh.tabSignUp).toBe("注册");
    expect(en.tabSignIn).toBe("Sign in");
    expect(en.tabSignUp).toBe("Create account");
    expect(zh.resendCountdown(45)).toContain("45");
    expect(en.resendCountdown(45)).toContain("45");
  });
});

describe("openLoginModalFromLink helper", () => {
  it("prevents navigation and opens modal on plain left click", () => {
    const preventDefault = vi.fn();
    const open = vi.fn();
    openLoginModalFromLink(
      {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault,
      } as unknown as Parameters<typeof openLoginModalFromLink>[0],
      open,
      { locale: "en", mode: "signup" },
    );
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ locale: "en", mode: "signup" });
  });

  it("allows native browser navigation for modified or non-primary clicks", () => {
    const preventDefault = vi.fn();
    const open = vi.fn();
    openLoginModalFromLink(
      {
        defaultPrevented: false,
        button: 0,
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault,
      } as unknown as Parameters<typeof openLoginModalFromLink>[0],
      open,
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});

const requireModule = createRequire(import.meta.url);

function loadTsxComponent(filePath: string, pathname = "/login"): ComponentType<Record<string, unknown>> {
  const cache = new Map<string, unknown>();

  function transpileAndLoad(targetPath: string): unknown {
    if (cache.has(targetPath)) return cache.get(targetPath);
    const compiled = ts.transpileModule(readFileSync(targetPath, "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const mod = { exports: {} as Record<string, unknown> };
    cache.set(targetPath, mod.exports);

    const resolveDep = (id: string): unknown => {
      if (id === "react" || id === "react/jsx-runtime") return requireModule(id);
      if (id === "next/link") {
        return ({ children, href, ...rest }: Record<string, unknown>) =>
          createElement("a", { href, ...rest }, children as never);
      }
      if (id === "@/components/i18n/LocaleProvider") return { useLocale: () => ({ locale: pathname.startsWith("/en") ? "en" : "zh" }) };
      if (id === "next/navigation") {
        return {
          usePathname: () => pathname,
          useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
        };
      }
      if (id === "@phosphor-icons/react") {
        return new Proxy({}, { get: () => () => createElement("svg", { "aria-hidden": "true" }) });
      }
      if (id === "@/hooks/useAuth") {
        return {
          useAuth: () => ({
            session: null,
            loading: false,
            error: null,
            sendEmailCode: vi.fn(),
            verifyEmailCode: vi.fn(),
            signInWithPassword: vi.fn(),
            signUpWithPassword: vi.fn(),
            resendSignupCode: vi.fn(),
            verifySignupCode: vi.fn(),
            sendPasswordReset: vi.fn(),
            verifyRecoveryCode: vi.fn(),
            updatePassword: vi.fn(),
          }),
        };
      }
      if (id === "@/lib/a7s") return { trackA7sEvent: vi.fn() };
      if (id === "@/lib/auth/return-to") {
        return { ACCOUNT_PASSWORD_PATH: "/me/settings#account-password", sanitizeReturnTo: (v?: string) => v || "/" };
      }
      if (id === "@/lib/auth/auth-copy") {
        return { detectAuthLocale, getAuthCopy, mapAuthErrorMessage };
      }
      if (id === "@/lib/auth/password-rules") {
        return { evaluatePassword, isValidEmailAddress, OTP_CODE_LENGTH };
      }
      if (id === "./OtpCodeInput") return transpileAndLoad("src/components/auth/OtpCodeInput.tsx");
      if (id === "./PasswordField") return transpileAndLoad("src/components/auth/PasswordField.tsx");
      if (id === "./AuthFormCard") return transpileAndLoad("src/components/auth/AuthFormCard.tsx");
      if (id.endsWith(".css")) return new Proxy({}, { get: (_t, prop) => String(prop) });
      return {};
    };

    new Function("require", "module", "exports", compiled)(resolveDep, mod, mod.exports);
    cache.set(targetPath, mod.exports);
    return mod.exports;
  }

  return (transpileAndLoad(filePath) as { default: ComponentType<Record<string, unknown>> }).default;
}

describe("redesigned LoginPanel & AuthFormCard rendering", () => {
  it("renders Chinese sign-in / sign-up tabs with password default and secondary code/reset actions", () => {
    const LoginPanel = loadTsxComponent("src/components/auth/LoginPanel.tsx", "/login");
    const html = renderToStaticMarkup(createElement(LoginPanel, { next: "/me" }));
    expect(html).toContain('role="tablist"');
    expect(html).toContain(">登录<");
    expect(html).toContain(">注册<");
    expect(html).toContain("改用邮箱验证码登录");
    expect(html).toContain("忘记密码？");
    expect(html).not.toContain("首次设置密码");
  });

  it("renders sign-up mode with password strength checklist", () => {
    const AuthFormCard = loadTsxComponent("src/components/auth/AuthFormCard.tsx", "/login");
    const html = renderToStaticMarkup(
      createElement(AuthFormCard, { surface: "modal", initialMode: "signup", locale: "zh" }),
    );
    expect(html).toContain("注册 StoryBloom 账号");
    expect(html).toContain("至少 8 位字符");
    expect(html).toContain("下一步 · 发送验证码");
  });

  it("renders bilingual English copy automatically on /en routes", () => {
    const AuthFormCard = loadTsxComponent("src/components/auth/AuthFormCard.tsx", "/en/library");
    const html = renderToStaticMarkup(createElement(AuthFormCard, { surface: "modal" }));
    expect(html).toContain("Sign in to StoryBloom");
    expect(html).toContain("Create account");
    expect(html).toContain("Sign in with email code");
    expect(html).toContain("Forgot password?");
  });
});
