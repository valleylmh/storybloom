import type { Metadata } from "next";
import { Suspense } from "react";
import LoginEntry from "@/components/auth/LoginEntry";

export const metadata: Metadata = {
  title: "登录 | StoryBloom",
  robots: { index: false, follow: true },
};

export default function LoginPage() {
  return <main className="family-page family-centered">
    <Suspense fallback={<p role="status">正在打开登录页…</p>}><LoginEntry /></Suspense>
  </main>;
}
