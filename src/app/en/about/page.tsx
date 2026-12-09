import AboutStoryBloom, { aboutMetadata } from "@/components/home/AboutStoryBloom";

export const metadata = aboutMetadata("en");

export default function EnglishAboutPage() {
  return <AboutStoryBloom locale="en" />;
}
