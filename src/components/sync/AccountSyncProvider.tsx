"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import { localGrowthRepository } from "@/lib/repositories/local-growth-repository";
import { createCloudStoryRepository } from "@/lib/repositories/cloud-story-repository";
import { createCloudGrowthRepository } from "@/lib/repositories/cloud-growth-repository";
import { createLocalDataImportController } from "@/lib/sync/local-data-import";
import { createIndexedDbSyncMetaStore } from "@/lib/sync/sync-meta";
import { claimRecord } from "@/lib/sync/account-ownership";
import { mergeAccountRows, shouldUpload } from "@/lib/sync/account-sync-model";
import { accountCache, type AccountSnapshot } from "@/lib/sync/account-cache";
import { describeSyncFailure, SyncFailure, type SyncStage } from "@/lib/sync/sync-failure";
import { GUARDIAN_CONSENT_VERSION } from "@/lib/auth/guardian-consent";
import type { GrowthRecord } from "@/lib/growth-records";

const growthId = (row: GrowthRecord) => row.clientRecordId || row.id;
const empty: AccountSnapshot = { stories: [], growth: [] };
type CloudCounts = { stories: number; growth: number };
function revision(rows: { updatedAt: string }[]) {
  return `${rows.length}:${rows.reduce((latest, row) => Math.max(latest, Date.parse(row.updatedAt)), 0)}`;
}
type SyncReport = { owner: string; message: string; photoRecords: number; cloudCounts?: CloudCounts };
type SyncContext = AccountSnapshot & {
  loading: boolean; message: string; needsPhotoConsent: boolean; photoRecords: number; cloudCounts?: CloudCounts;
  refresh: () => Promise<void>; allowPhotos: () => void;
  mutate: (operation: () => Promise<void>) => Promise<void>;
};
const Context = createContext<SyncContext | null>(null);
export function useAccountSync() {
  const context = useContext(Context);
  if (!context) throw new Error("account-sync-provider-missing");
  return context;
}
export default function AccountSyncProvider({ children }: { children: ReactNode }) {
  const { supabase, session, loading: authLoading } = useAuth();
  const pathname = usePathname();
  const userId = session?.user.id;
  const ownerRef = useRef(userId); ownerRef.current = userId;
  const [data, setData] = useState<AccountSnapshot & { owner?: string }>({ ...empty });
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<SyncReport>();
  const controller = useMemo(() => {
    if (!userId || !supabase) return null;
    const cloudStories = createCloudStoryRepository(supabase, userId);
    const cloudGrowth = createCloudGrowthRepository(supabase, userId);
    const metaStore = createIndexedDbSyncMetaStore(userId);
    const consentKey = `storybloom.local-import.guardian-consent.${GUARDIAN_CONSENT_VERSION}.${userId}`;
    let active = true;
    let running: Promise<void> = Promise.resolve();
    let refreshQueued: Promise<void> | null = null;
    let returnTimer: number | undefined;
    let lastRevision = "";
    let checkingRevision = false;
    function enqueue(operation: () => Promise<void>) {
      const next = running.then(operation, operation);
      running = next.catch(() => {});
      return next;
    }
    const current = () => active && ownerRef.current === userId;
    function reportSync(patch: Partial<Omit<SyncReport, "owner">>) {
      if (!current()) return;
      setReport(previous => ({
        ...(previous && previous.owner === userId ? previous : { owner: userId!, message: "", photoRecords: 0 }),
        ...patch,
      }));
    }
    function needsPhotoAuthorization(row: GrowthRecord, consent: boolean) {
      return row.photos.length > 0 && !consent;
    }
    async function readRemote(previous: AccountSnapshot, displayAvailable: (snapshot: AccountSnapshot) => void) {
      const [stories, growth] = await Promise.allSettled([cloudStories.list(), cloudGrowth.list()]);
      const available = {
        stories: stories.status === "fulfilled" ? stories.value : previous.stories,
        growth: growth.status === "fulfilled" ? growth.value : previous.growth,
      };
      displayAvailable(available);
      // Only a complete snapshot is authoritative enough to upload or infer a deletion.
      if (stories.status === "rejected") throw new SyncFailure("books", stories.reason);
      if (growth.status === "rejected") throw new SyncFailure("growth", growth.reason);
      return available;
    }
    const localStories = { ...localStoryRepository, list: async () => {
      const rows = await localStoryRepository.list();
      return current() ? rows.filter(row => claimRecord("story", row.clientStoryId, userId)) : [];
    } };
    const localGrowth = { ...localGrowthRepository, list: async () => {
      const rows = await localGrowthRepository.list();
      return current() ? rows.filter(row => claimRecord("growth", growthId(row), userId)) : [];
    } };
    const engine = createLocalDataImportController({ supabase, userId, localStories, localGrowthRecords: localGrowth });
    async function sync() {
      if (!current()) return;
      let stage: SyncStage = "device";
      setLoading(true); reportSync({ message: "正在同步账号记录…" });
      try {
        const [localBooks, localMoments, metadata, cache] = await Promise.allSettled([
          localStories.list(), localGrowth.list(), metaStore.list(), accountCache(userId!),
        ]);
        if (!current()) return;
        const stories = localBooks.status === "fulfilled" ? localBooks.value : [];
        const growth = localMoments.status === "fulfilled" ? localMoments.value : [];
        const initialMeta = metadata.status === "fulfilled" ? metadata.value : [];
        const cached = cache.status === "fulfilled" ? cache.value : undefined;
        const deviceFailure = [localBooks, localMoments, metadata].find(read => read.status === "rejected");
        const display = (cloud: AccountSnapshot, meta = initialMeta) => {
          if (!current()) return;
          const childAliases = new Map<string, string>();
          for (const row of growth) {
            const remote = cloud.growth.find(item => growthId(item) === growthId(row));
            if (remote) childAliases.set(row.childKey, remote.childKey);
          }
          setData({ owner: userId,
            stories: mergeAccountRows(stories, cloud.stories, row => row.clientStoryId, row => row.updatedAt, meta.filter(row => row.entityType === "story")),
            growth: mergeAccountRows(growth.map(row => ({ ...row, childKey: childAliases.get(row.childKey) || row.childKey })), cloud.growth, growthId, row => row.updatedAt, meta.filter(row => row.entityType === "growth-record")),
          });
        };
        display(cached || empty, cached ? initialMeta : []);
        if (!navigator.onLine) {
          reportSync({ message: deviceFailure ? describeSyncFailure(deviceFailure.reason, "device") : "当前离线，联网后会继续同步。" });
          return;
        }
        let remote = await readRemote(cached || empty, snapshot => display(snapshot));
        if (!current()) return;
        if (deviceFailure) {
          reportSync({
            message: describeSyncFailure(deviceFailure.reason, "device"),
            cloudCounts: { stories: remote.stories.length, growth: remote.growth.length },
          });
          return;
        }
        const metas = new Map(initialMeta.map(row => [`${row.entityType}:${row.localId}`, row]));
        const storyIds = new Set(remote.stories.map(row => row.clientStoryId));
        const growthIds = new Set(remote.growth.map(growthId));
        const pendingStories = stories.filter(row => shouldUpload(row.clientStoryId, row.updatedAt, storyIds, metas.get(`story:${row.clientStoryId}`)));
        const pendingGrowth = growth.filter(row => shouldUpload(growthId(row), row.updatedAt, growthIds, metas.get(`growth-record:${growthId(row)}`)));
        let consent = false;
        try {
          consent = localStorage.getItem(consentKey) !== null;
        } catch {
          consent = false;
        }
        const photoRecords = pendingGrowth.filter(row => needsPhotoAuthorization(row, consent)).length;
        reportSync({ photoRecords, cloudCounts: { stories: remote.stories.length, growth: remote.growth.length } });
        // Importing a growth record also imports its linked story. Do not revive
        // a book that another device has already deleted.
        const deletedLinkedStory = (row: GrowthRecord) => !storyIds.has(row.storyId) && !!metas.get(`story:${row.storyId}`)?.lastSyncedAt;
        const blockedGrowth = pendingGrowth.some(deletedLinkedStory);
        const allowedGrowth = pendingGrowth.filter(row => !needsPhotoAuthorization(row, consent) && !deletedLinkedStory(row));
        const hasUploads = pendingStories.length > 0 || allowedGrowth.length > 0;
        stage = "upload";
        const result = hasUploads
          ? await engine.startImport({ storyIds: pendingStories.map(row => row.clientStoryId), growthRecordIds: allowedGrowth.map(growthId), guardianConsentConfirmed: consent })
          : { conflicts: [], failedCount: 0, pendingCount: 0 };
        if (!current()) return;
        if (hasUploads) remote = await readRemote(remote, snapshot => display(snapshot));
        if (!current()) return;
        stage = "device";
        const meta = await metaStore.list();
        display(remote, meta);
        lastRevision = revision(remote.stories) + "/" + revision(remote.growth);
        await accountCache(userId!, remote).catch(() => {});
        if (!current()) return;
        reportSync({
          message: blockedGrowth ? "部分成长记录关联的绘本已删除，已保留记录，未重新上传该绘本。"
            : result.conflicts.length ? "存在同时修改的记录，已保留两份内容，请在同步详情中选择版本。"
            : result.failedCount || result.pendingCount ? "部分记录尚未同步成功，可点“立即同步”重试。"
            : photoRecords ? `本机有 ${photoRecords} 条含现场照片的成长记录等待授权。` : "账号记录已同步",
          cloudCounts: { stories: remote.stories.length, growth: remote.growth.length },
        });
      } catch (cause) {
        if (current()) {
          setData(previous => previous.owner === userId ? previous : { ...empty, owner: userId });
          reportSync({ message: describeSyncFailure(cause, stage) });
        }
      } finally { if (current()) setLoading(false); }
    }
    function refresh() {
      if (refreshQueued) return refreshQueued;
      refreshQueued = enqueue(sync).finally(() => { refreshQueued = null; });
      return refreshQueued;
    }
    async function checkForRemoteChanges() {
      if (!current() || document.hidden || !navigator.onLine || checkingRevision || refreshQueued) return;
      if (!lastRevision) { await refresh(); return; }
      checkingRevision = true;
      try {
        // A parked bookshelf only needs two counts and timestamps, not every photo's signed URL.
        const latest = await Promise.all(["saved_stories", "growth_records"].map(async table => {
          const { data, count, error } = await supabase!.from(table)
            .select("updated_at", { count: "exact" }).eq("user_id", userId!)
            .order("updated_at", { ascending: false }).limit(1);
          if (error || count === null) throw new Error("sync-revision-unavailable");
          return `${count}:${data?.[0] ? Date.parse(data[0].updated_at) : 0}`;
        }));
        if (current() && latest.join("/") !== lastRevision) await refresh();
      } catch {
        if (current()) await refresh();
      } finally { checkingRevision = false; }
    }
    return {
      refresh,
      checkForRemoteChanges,
      refreshAfterChange() { return enqueue(sync); },
      refreshOnReturn() {
        // Coalesce focus, visibilitychange and pageshow, while still reading changes
        // that arrived during an earlier request.
        window.clearTimeout(returnTimer);
        returnTimer = window.setTimeout(() => {
          if (current() && !document.hidden) void enqueue(sync);
        }, 180);
      },
      mutate(operation: () => Promise<void>) {
        return enqueue(async () => {
          if (!current() || !navigator.onLine) throw new Error("请联网后重试，账号修改需要同步到其他设备。");
          try { await operation(); } finally { await sync(); }
        });
      },
      allowPhotos() {
        if (!current()) return;
        try { localStorage.setItem(consentKey, new Date().toISOString()); void enqueue(sync); }
        catch { reportSync({ message: "授权暂未保存，请确认浏览器允许本站存储后重试。" }); }
      },
      activate() { active = true; },
      stop() { active = false; window.clearTimeout(returnTimer); },
    };
  }, [supabase, userId]);
  useEffect(() => {
    if (!controller || authLoading) return;
    controller.activate();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { if (document.visibilityState === "visible") controller.refreshOnReturn(); };
    const forceRefresh = () => { if (document.visibilityState === "visible") void controller.refresh(); };
    const flushDirty = () => {
      if (timer === undefined) return;
      clearTimeout(timer); timer = undefined;
      void controller.refreshAfterChange();
    };
    const dirty = () => { if (timer === undefined) timer = setTimeout(flushDirty, 1500); };
    const visibilityChanged = () => { if (document.hidden) flushDirty(); else refresh(); };
    refresh();
    window.addEventListener("online", forceRefresh); window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh); window.addEventListener("pagehide", flushDirty);
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("storybloom:account-data-dirty", dirty);
    const interval = setInterval(refresh, 5 * 60_000);
    return () => {
      controller.stop(); clearTimeout(timer); clearInterval(interval);
      window.removeEventListener("online", forceRefresh); window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh); window.removeEventListener("pagehide", flushDirty);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("storybloom:account-data-dirty", dirty);
    };
  }, [controller, authLoading]);
  useEffect(() => {
    if (!controller || authLoading || !(pathname === "/me" || pathname.startsWith("/me/"))) return;
    if (!document.hidden) controller.refreshOnReturn();
    const interval = window.setInterval(() => { void controller.checkForRemoteChanges(); }, 30_000);
    return () => window.clearInterval(interval);
  }, [authLoading, controller, pathname]);
  const visible = userId && data.owner === userId ? data : empty;
  const activeReport = report?.owner === userId ? report : undefined;
  return <Context.Provider value={{ ...visible, loading: authLoading || (!!userId && (data.owner !== userId || loading)),
    message: userId ? activeReport?.message || "正在读取账号记录…" : "登录后，绘本与成长记录自动同步到同一账号。",
    needsPhotoConsent: Boolean(activeReport?.photoRecords), photoRecords: activeReport?.photoRecords ?? 0, cloudCounts: activeReport?.cloudCounts,
    refresh: controller?.refresh || (async () => {}), allowPhotos: controller?.allowPhotos || (() => {}), mutate: controller?.mutate || (async operation => operation()),
  }}>{children}</Context.Provider>;
}
