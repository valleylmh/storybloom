"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { syncA7s } from "@/lib/a7s";
import { observeAnalyticsPreference } from "@/lib/analytics-consent";

export default function AnalyticsConsentManager() {
  const pathname = usePathname();
  useEffect(() => {
    // The SDK owns pageviews, including History API navigation. Only load it once.
    syncA7s();
    return observeAnalyticsPreference(syncA7s);
  }, [pathname]);
  return null;
}
