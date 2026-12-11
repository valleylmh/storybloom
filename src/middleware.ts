import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { reportA7sCrawler } from "@/lib/a7s-crawler";
import { legacyEnglishLibraryPath } from "@/lib/library/paths";
import { legacyStoryCreationRedirect } from "@/lib/story-creation-url";

export function middleware(request: NextRequest, event?: NextFetchEvent) {
  const url = new URL(request.url);
  const englishPath = legacyEnglishLibraryPath(url.pathname);

  let response: NextResponse;
  let status = 0;

  if (englishPath) {
    url.pathname = englishPath;
    response = NextResponse.redirect(url, 308);
    status = 308;
  } else {
    const destination = legacyStoryCreationRedirect(url);
    if (destination) {
      response = NextResponse.redirect(destination, 308);
      status = 308;
    } else {
      response = NextResponse.next();
    }
  }

  const report = reportA7sCrawler(request, status);
  if (report) {
    if (event?.waitUntil) {
      event.waitUntil(report);
    } else {
      void report;
    }
  }

  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
