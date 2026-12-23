import SkillPage, { skillMetadata } from "@/components/skill/SkillPage";

export const metadata = skillMetadata("zh");

export default function Page() {
  return <SkillPage locale="zh" />;
}
