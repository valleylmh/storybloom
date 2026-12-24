import { Suspense } from "react";
import SavedReader from "./SavedReader";

export const metadata = { title: "我的绘本 | StoryBloom", robots: { index: false, follow: false } };

export default function Page() {
  return <Suspense fallback={null}><SavedReader /></Suspense>;
}
