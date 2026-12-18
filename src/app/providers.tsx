"use client";

import type { ReactNode } from "react";
import AccountSyncProvider from "@/components/sync/AccountSyncProvider";
import AuthProvider from "@/components/auth/AuthProvider";
import LoginModal from "@/components/auth/LoginModal";
import LocaleProvider from "@/components/i18n/LocaleProvider";

export default function Providers({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <AuthProvider>
        <AccountSyncProvider>
          {children}
          <LoginModal />
        </AccountSyncProvider>
      </AuthProvider>
    </LocaleProvider>
  );
}
