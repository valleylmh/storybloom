import type { MouseEvent } from "react";
import type { AuthLocale } from "./auth-copy";

export type LoginModalMode = "signin" | "signup" | "code" | "reset";

export type OpenLoginModalOptions = {
  mode?: LoginModalMode;
  variant?: "default" | "family";
  locale?: AuthLocale;
  next?: string;
  title?: string;
  subtitle?: string;
};

export type LoginModalState = OpenLoginModalOptions & {
  open: boolean;
};

export function openLoginModalFromLink(
  event: MouseEvent<HTMLAnchorElement>,
  openLoginModal?: (options?: OpenLoginModalOptions) => void,
  options?: OpenLoginModalOptions,
) {
  if (
    !openLoginModal ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  openLoginModal(options);
}
