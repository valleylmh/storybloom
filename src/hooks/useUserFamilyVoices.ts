"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { isFamilyVoiceCloningEnabled } from "@/lib/family-voice";
import {
  FAMILY_VOICE_CHANGED_EVENT,
  listUserFamilyVoices,
  type FamilyPersonOption,
  type FamilyVoiceOption,
} from "@/lib/family-voice-client";

export function useUserFamilyVoices(active = true, protagonistId?: string) {
  const { session, supabase } = useAuth();
  const enabled = isFamilyVoiceCloningEnabled() && Boolean(session && supabase);
  const [readyVoices, setReadyVoices] = useState<FamilyVoiceOption[]>([]);
  const [people, setPeople] = useState<FamilyPersonOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!enabled || !session || !supabase) {
      setReadyVoices([]);
      setPeople([]);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await listUserFamilyVoices(
        supabase,
        session.user.id,
        protagonistId,
      );
      setReadyVoices(result.readyVoices);
      setPeople(result.people);
    } catch {
      setError("无法读取家庭角色声音，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, [enabled, protagonistId, session, supabase]);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener(FAMILY_VOICE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(FAMILY_VOICE_CHANGED_EVENT, onChanged);
  }, [enabled, refresh]);

  return {
    enabled,
    readyVoices,
    people,
    loading,
    error,
    refresh,
  };
}
