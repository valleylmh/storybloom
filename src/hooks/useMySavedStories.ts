"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccountSync } from "@/components/sync/AccountSyncProvider";
import { useAuth } from "@/hooks/useAuth";
import {
  buildMyBooksPlaylist,
  sortPlayableSavedStories,
} from "@/lib/library/my-books";
import { localStoryRepository } from "@/lib/repositories/local-story-repository";
import type { SavedStory } from "@/lib/repositories/story-repository";

export function useMySavedStories() {
  const { session, loading: authLoading } = useAuth();
  const sync = useAccountSync();
  const [localStories, setLocalStories] = useState<SavedStory[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [error, setError] = useState("");

  const refreshLocal = useCallback(async () => {
    try {
      const rows = await localStoryRepository.list();
      setLocalStories(rows);
      setError("");
    } catch {
      setError("本机作品暂时未能读取，请稍后重试。");
    } finally {
      setLocalLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session || authLoading) return;
    let active = true;
    const load = () => {
      void localStoryRepository
        .list()
        .then((rows) => {
          if (active) {
            setLocalStories(rows);
            setError("");
          }
        })
        .catch(() => {
          if (active) setError("本机作品暂时未能读取，请稍后重试。");
        })
        .finally(() => {
          if (active) setLocalLoading(false);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [session, authLoading]);

  const stories = session ? sync.stories : localStories;
  const loading = authLoading || (session ? sync.loading : localLoading);

  const playableStories = useMemo(
    () => sortPlayableSavedStories(stories),
    [stories],
  );
  const playlist = useMemo(
    () => buildMyBooksPlaylist(playableStories),
    [playableStories],
  );

  return {
    stories,
    playableStories,
    playlist,
    loading,
    error,
    refreshLocal,
  };
}
