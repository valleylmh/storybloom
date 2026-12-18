import AccountSettingsPanel from "@/components/account/AccountSettingsPanel";
import AccountSyncDetails from "@/components/account/AccountSyncDetails";
import MeSettingsLayout from "@/components/account/MeSettingsLayout";
import MyPreferencesHub from "@/components/account/MyPreferencesHub";

export const metadata = {
  title: "我的与设置 | StoryBloom",
};

export default function SettingsPage() {
  return (
    <MeSettingsLayout
      hub={<MyPreferencesHub />}
      details={
        <>
          <AccountSyncDetails />
          <AccountSettingsPanel />
        </>
      }
    />
  );
}
