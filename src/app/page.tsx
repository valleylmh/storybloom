import HomeExperience from "@/components/home/HomeExperience";
import HomeIntroduction from "@/components/home/HomeIntroduction";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { homeMetadata } from "@/lib/seo";
import { getHomeFeaturedLibraryBooks } from "@/lib/library/home-featured";

export const metadata = homeMetadata("zh");

export default function HomePage() {
  return <>
    <HomeStructuredData />
    <HomeExperience key="zh" initialLocale="zh" featuredBooks={getHomeFeaturedLibraryBooks("zh")}>
      <HomeIntroduction />
    </HomeExperience>
  </>;
}
