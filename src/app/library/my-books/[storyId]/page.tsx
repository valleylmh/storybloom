import { Suspense } from "react";
import { pageMetadata } from "@/lib/seo";
import MyBookLibraryReader from "@/components/library/MyBookLibraryReader";

export const metadata = pageMetadata({
  path: "/library/my-books",
  title: "我的绘本 · 绘本馆 | StoryBloom",
  description: "在绘本馆阅读与睡前连播你自己创作的专属中英双语绘本。",
  noindex: true,
});

export default async function MyBookLibraryPage({
  params,
}: {
  params: Promise<{ storyId: string }>;
}) {
  const { storyId } = await params;
  return (
    <Suspense fallback={null}>
      <MyBookLibraryReader storyId={storyId} />
    </Suspense>
  );
}
