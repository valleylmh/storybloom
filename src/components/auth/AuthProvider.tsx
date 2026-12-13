"use client";

import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, SupabaseClient, User } from "@supabase/supabase-js";

import { setActiveRecordOwner } from "@/lib/sync/account-ownership";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { ACCOUNT_PASSWORD_PATH, buildAuthCallbackUrl } from "@/lib/auth/return-to";
import {
  openLoginModalFromLink,
  type LoginModalMode,
  type LoginModalState,
  type OpenLoginModalOptions,
} from "@/lib/auth/modal-trigger";

export { openLoginModalFromLink, type LoginModalMode, type LoginModalState, type OpenLoginModalOptions };

export type SignUpWithPasswordResult = {
  status: "needs_verification" | "already_registered" | "signed_in";
};

export type AuthContextValue = {
  supabase: SupabaseClient | null;
  session: Session | null;
  user: User | null;
  loading: boolean;
  error: string | null;
  sendEmailCode: (email: string) => Promise<void>;
  verifyEmailCode: (email: string, token: string) => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signUpWithPassword: (email: string, password: string) => Promise<SignUpWithPasswordResult>;
  resendSignupCode: (email: string) => Promise<void>;
  verifySignupCode: (email: string, token: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  verifyRecoveryCode: (email: string, token: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  loginModal: LoginModalState;
  openLoginModal: (options?: OpenLoginModalOptions) => void;
  closeLoginModal: () => void;
};

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loginModal, setLoginModal] = useState<LoginModalState>({ open: false });

  useEffect(() => {
    let active = true;

    try {
      const client = getSupabaseBrowserClient();
      setSupabase(client);

      void client.auth.getSession().then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) setError(sessionError.message);
        setActiveRecordOwner(data.session?.user.id || null);
        setSession(data.session);
        setLoading(false);
      });

      const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
        if (!active) return;
        setActiveRecordOwner(nextSession?.user.id || null);
        setSession(nextSession);
        setError(null);
        setLoading(false);
      });

      return () => {
        active = false;
        data.subscription.unsubscribe();
      };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "账户服务初始化失败");
      setLoading(false);
    }

    return () => {
      active = false;
    };
  }, []);

  const sendEmailCode = useCallback(async (email: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { error: sendError } = await supabase.auth.signInWithOtp({
      email: email.trim(), options: { shouldCreateUser: true },
    });
    if (sendError) throw sendError;
  }, [error, supabase]);

  const verifyEmailCode = useCallback(async (email: string, token: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(), token: token.trim(), type: "email",
    });
    if (verifyError) throw verifyError;
    if (!data.session) throw new Error("登录未完成，请重新验证");
    setActiveRecordOwner(data.session.user.id);
    setSession(data.session);
  }, [error, supabase]);

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) throw signInError;
    if (!data.session) throw new Error("登录未完成");
    setActiveRecordOwner(data.session.user.id);
    setSession(data.session);
  }, [error, supabase]);

  const signUpWithPassword = useCallback(async (email: string, password: string): Promise<SignUpWithPasswordResult> => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const trimmed = email.trim();
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: trimmed,
      password,
    });
    if (signUpError) {
      if (
        signUpError.code === "user_already_exists" ||
        /already registered|already exists/i.test(signUpError.message)
      ) {
        return { status: "already_registered" };
      }
      throw signUpError;
    }
    if (data.session) {
      setActiveRecordOwner(data.session.user.id);
      setSession(data.session);
      return { status: "signed_in" };
    }
    // Supabase returns a fake user with empty identities when email enumeration protection is active.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { status: "already_registered" };
    }
    return { status: "needs_verification" };
  }, [error, supabase]);

  const resendSignupCode = useCallback(async (email: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { error: resendError } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
    });
    if (resendError) throw resendError;
  }, [error, supabase]);

  const verifySignupCode = useCallback(async (email: string, token: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: token.trim(),
      type: "signup",
    });
    if (verifyError) throw verifyError;
    if (!data.session) throw new Error("注册验证未完成，请重新尝试");
    setActiveRecordOwner(data.session.user.id);
    setSession(data.session);
  }, [error, supabase]);

  const sendPasswordReset = useCallback(async (email: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: buildAuthCallbackUrl(window.location.origin, ACCOUNT_PASSWORD_PATH),
    });
    if (resetError) throw resetError;
  }, [error, supabase]);

  const verifyRecoveryCode = useCallback(async (email: string, token: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: token.trim(),
      type: "recovery",
    });
    if (verifyError) throw verifyError;
    if (!data.session) throw new Error("验证未完成，请重试");
    setActiveRecordOwner(data.session.user.id);
    setSession(data.session);
  }, [error, supabase]);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) throw new Error(error || "账户服务尚未准备好，请稍后再试");
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) throw updateError;
  }, [error, supabase]);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) throw signOutError;
    setActiveRecordOwner(null);
    setSession(null);
  }, [supabase]);

  const openLoginModal = useCallback((options?: OpenLoginModalOptions) => {
    setLoginModal({ ...options, open: true });
  }, []);

  const closeLoginModal = useCallback(() => {
    setLoginModal((current) => (current.open ? { ...current, open: false } : current));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      supabase,
      session,
      user: session?.user || null,
      loading,
      error,
      sendEmailCode,
      verifyEmailCode,
      signInWithPassword,
      signUpWithPassword,
      resendSignupCode,
      verifySignupCode,
      sendPasswordReset,
      verifyRecoveryCode,
      updatePassword,
      signOut,
      loginModal,
      openLoginModal,
      closeLoginModal,
    }),
    [
      error,
      loading,
      session,
      sendEmailCode,
      verifyEmailCode,
      signInWithPassword,
      signUpWithPassword,
      resendSignupCode,
      verifySignupCode,
      sendPasswordReset,
      verifyRecoveryCode,
      updatePassword,
      signOut,
      supabase,
      loginModal,
      openLoginModal,
      closeLoginModal,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
