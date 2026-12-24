"use client";

import { useSearchParams } from "next/navigation";
import MyBookLibraryReader from "@/components/library/MyBookLibraryReader";

export default function SavedReader() {
  const query = useSearchParams();
  return <MyBookLibraryReader storyId={query.get("book") ?? ""} />;
}
