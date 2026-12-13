"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import LibraryLink from "@/components/library/LibraryLink";

// Keep external links, login interceptors and unrelated destinations on their
// original Next.js behavior. Main entry points share the reader's feedback.
type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate"> & { href: string };

export default function NavigationLink(props: Props) {
  const path = props.href.split(/[?#]/, 1)[0];
  if (path === "/" || path === "/en" || /^\/(?:me|(?:en\/)?library)(?:\/|$)/.test(path)) {
    return <LibraryLink {...props} />;
  }
  return <Link {...props} />;
}
