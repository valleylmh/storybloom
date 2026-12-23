import SkillPage, { skillMetadata } from "@/components/skill/SkillPage";

export const metadata = skillMetadata("en");

export default function Page() {
  return <SkillPage locale="en" />;
}
