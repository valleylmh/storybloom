import JsonLd from "@/components/seo/JsonLd";
import { getPublishedBookCount } from "@/lib/library";
import { homeSearchCopy, localizedPath, PROJECT_REPOSITORY, type SiteLocale } from "@/lib/seo";
import { toAbsoluteAppUrl } from "@/lib/site-url";

export default function HomeStructuredData({ locale = "zh" }: { locale?: SiteLocale }) {
  const publisher = { "@id": toAbsoluteAppUrl("/#organization") };
  const url = toAbsoluteAppUrl(localizedPath("/", locale));
  const bookCount = getPublishedBookCount();
  const featureList =
    locale === "en"
      ? [
          `${bookCount}+ free bilingual Chinese-English illustrated picture books`,
          "One-sentence AI personalized storybook creation with character & scene references",
          "Continuous bedtime audio narration with gentle fade-out sleep timer",
          "Catalog-grounded AI Book Finder for parenting scenarios and ages",
          "Consented family voice cloning for custom bedtime narration",
          "16:9 narrated 3D flipbook MP4 video export and shareable long images",
        ]
      : [
          `免费在线阅读与收听 ${bookCount} 本中英双语插画绘本`,
          "一句话 AI 生成以孩子为主角的专属绘本，支持人物与场景参考图",
          "绘本馆连续有声伴读与睡前柔淡定时关闭",
          "基于真实馆藏的 AI 智能选书助手",
          "经授权的家人声音克隆朗读",
          "16:9 横屏翻页有声绘本 MP4 视频导出与分享长图",
        ];

  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            ...publisher,
            name: "StoryBloom",
            url: toAbsoluteAppUrl("/"),
            logo: toAbsoluteAppUrl("/icons/icon-512.png"),
            sameAs: [PROJECT_REPOSITORY],
            contactPoint: {
              "@type": "ContactPoint",
              contactType: "customer support",
              url: toAbsoluteAppUrl(localizedPath("/about", locale) + "#contact"),
            },
          },
          {
            "@type": "WebSite",
            "@id": `${url}#website`,
            name: "StoryBloom",
            url,
            inLanguage: locale === "en" ? "en" : "zh-CN",
            publisher,
          },
          {
            "@type": "WebApplication",
            name: "StoryBloom",
            url,
            sameAs: [PROJECT_REPOSITORY],
            applicationCategory: "EducationalApplication",
            operatingSystem: "Web",
            isAccessibleForFree: true,
            offers: {
              "@type": "Offer",
              price: "0",
              priceCurrency: "USD",
            },
            inLanguage: ["zh-CN", "en"],
            description: homeSearchCopy(locale).description,
            featureList,
            publisher,
          },
        ],
      }}
    />
  );
}
