"use client";

import { redirect, useSearchParams } from "next/navigation";
import MyBookLibraryReader from "@/components/library/MyBookLibraryReader";

export default function SavedReader() {
  const query = useSearchParams();
  const id = query.get("book")?.trim();
  if (!id) redirect("/me/books");
  return <MyBookLibraryReader storyId={id} />;
}
