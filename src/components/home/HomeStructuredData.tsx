import JsonLd from "@/components/seo/JsonLd";
import { homeSearchCopy, localizedPath, PROJECT_REPOSITORY, type SiteLocale } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

export default function HomeStructuredData({ locale = "zh" }: { locale?: SiteLocale }) {
  const publisher = { "@id": toAbsoluteAppUrl("/#organization") };
  const url = toAbsoluteAppUrl(localizedPath("/", locale));
  return <JsonLd data={{ "@context": "https://schema.org", "@graph": [
    {
      "@type": "Organization", ...publisher, name: "StoryBloom",
      url: toAbsoluteAppUrl("/"), logo: toAbsoluteAppUrl("/icons/icon-512.png"),
      contactPoint: {
        "@type": "ContactPoint", contactType: "customer support",
        url: toAbsoluteAppUrl(localizedPath("/about", locale) + "#contact"),
      },
    },
    {
      "@type": "WebSite", "@id": `${url}#website`, name: "StoryBloom", url,
      inLanguage: locale === "en" ? "en" : "zh-CN", publisher,
    },
    {
      "@type": "WebApplication", name: "StoryBloom", url, sameAs: PROJECT_REPOSITORY,
      applicationCategory: "EducationalApplication", operatingSystem: "Web",
      inLanguage: ["zh-CN", "en"], description: homeSearchCopy(locale).description, publisher,
    },
  ] }} />;
}
