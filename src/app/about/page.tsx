import AboutStoryBloom, { aboutMetadata } from "@/components/home/AboutStoryBloom";

export const metadata = aboutMetadata("zh");

export default function AboutPage() {
  return <AboutStoryBloom locale="zh" />;
}
