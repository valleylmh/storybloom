"use client";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import AccountSyncStatus from "@/components/sync/AccountSyncStatus";
import GrowthJournal from "./GrowthJournal";
export default function UnifiedGrowthLibrary() {
  const sync = useAccountSync();
  return <main><AccountSyncStatus /><GrowthJournal records={sync.growth} loading={sync.loading} /></main>;
}
