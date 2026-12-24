import ReadingHome from "@/components/home/ReadingHome";
import HomeExperience from "@/components/home/HomeExperience";
import HomeIntroduction from "@/components/home/HomeIntroduction";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { homeMetadata } from "@/lib/seo";
import { getHomeFeaturedLibraryBooks } from "@/lib/library/home-featured";

export const metadata = homeMetadata("en");

export default function EnglishHomePage() {
  if (process.env.NEXT_PUBLIC_READING_ONLY === "1") return <ReadingHome en />;
  return <>
    <HomeStructuredData locale="en" />
    <HomeExperience key="en" initialLocale="en" featuredBooks={getHomeFeaturedLibraryBooks("en")}>
      <HomeIntroduction locale="en" />
    </HomeExperience>
  </>;
}
