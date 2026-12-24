"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Microphone,
  Pause,
  Play,
  Plus,
  SpeakerHigh,
  SpinnerGap,
  Stop,
  Trash,
  UsersThree,
  Waveform,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { useUserFamilyVoices } from "@/hooks/useUserFamilyVoices";
import type { FamilyVoiceOption } from "@/lib/family-voice-client";
import { createPageNarration, defaultNarrationMode, PageAudioError } from "@/lib/reader/page-narration";
import { useTrialVoice } from "@/lib/trial-voice-client";
import type { GenerateResponse } from "@/types";
import type { AlbumPlayback } from "@/lib/reader/album-playback";
import StudioDialog from "./StudioDialog";
import TrialVoiceDialog from "./TrialVoiceDialog";
import styles from "./StoryWorkbench.module.css";

type Mode = "zh" | "en" | "zh-en";
type State = "idle" | "loading" | "playing" | "paused";
type VoiceSource = "narrator" | "trial" | "family";

export default function StudioVoice({ book, playback, selected, onSelect, en, stopKey }: {
  playback: AlbumPlayback; book: GenerateResponse; selected: number; onSelect: (page: number) => void; en: boolean; stopKey: number;
}) {
  const t = useCallback((zh: string, english: string) => (en ? english : zh), [en]);
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [recorderDefaultMode, setRecorderDefaultMode] = useState<"family" | "trial">("family");
  const [mode, setMode] = useState<Mode>(defaultNarrationMode(book.input.language));
  const [rate, setRate] = useState(1);
  const [voiceSource, setVoiceSource] = useState<VoiceSource>("narrator");
  const [selectedFamilyVoiceId, setSelectedFamilyVoiceId] = useState<string>("");
  const [justSavedFamilyVoice, setJustSavedFamilyVoice] = useState<FamilyVoiceOption | null>(null);
  const [error, setError] = useState("");
  const [offerStandardFallback, setOfferStandardFallback] = useState(false);
  const [state, setState] = useState<State>("idle");
  const audio = useRef<HTMLAudioElement>();
  const playing = useRef(0);
  const lastRun = useRef<{ from: number; continuous: boolean }>({ from: selected, continuous: false });
  const controller = useRef<AbortController>();
  const textKey = JSON.stringify(book.pages.map(p => [p.zhText, p.enText]));
  const protagonistId = book.input.protagonistFamilyCharacterId;
  const trial = useTrialVoice(open);
  const familyVoices = useUserFamilyVoices(open, protagonistId);

  const availableFamilyVoices = useMemo(() => {
    if (!justSavedFamilyVoice) return familyVoices.readyVoices;
    const exists = familyVoices.readyVoices.some(
      (item) => item.characterId === justSavedFamilyVoice.characterId,
    );
    return exists
      ? familyVoices.readyVoices
      : [justSavedFamilyVoice, ...familyVoices.readyVoices];
  }, [familyVoices.readyVoices, justSavedFamilyVoice]);

  const activeFamilyVoice = useMemo(() => {
    if (availableFamilyVoices.length === 0) return undefined;
    return (
      availableFamilyVoices.find((item) => item.characterId === selectedFamilyVoiceId) ||
      availableFamilyVoices[0]
    );
  }, [availableFamilyVoices, selectedFamilyVoiceId]);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = undefined;
    playing.current = 0;
    const player = audio.current;
    if (player) {
      player.onended = player.onerror = player.onplaying = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    setState("idle");
  }, []);

  useEffect(() => {
    stop();
    return stop;
  }, [textKey, session?.user.id, protagonistId, stopKey, stop]);

  useEffect(() => {
    if (playing.current && selected !== playing.current) stop();
  }, [selected, stop]);

  useEffect(() => {
    setJustSavedFamilyVoice(null);
    setSelectedFamilyVoiceId("");
    setVoiceSource((current) => (current === "family" ? "narrator" : current));
  }, [session?.user.id]);

  useEffect(() => {
    if (voiceSource === "trial" && !trial.sample) {
      setVoiceSource("narrator");
    }
  }, [trial.sample, voiceSource]);

  useEffect(() => {
    if (availableFamilyVoices.length === 0) {
      if (voiceSource === "family") setVoiceSource("narrator");
      return;
    }
    if (!selectedFamilyVoiceId || !availableFamilyVoices.some((v) => v.characterId === selectedFamilyVoiceId)) {
      setSelectedFamilyVoiceId(availableFamilyVoices[0].characterId);
    }
  }, [availableFamilyVoices, selectedFamilyVoiceId, voiceSource]);

  function start(from: number, continuous: boolean, overrideSource?: VoiceSource) {
    const activeSource = overrideSource ?? voiceSource;
    if (activeSource === "trial" && !trial.sample) {
      setRecorderDefaultMode(familyVoices.enabled ? "family" : "trial");
      setRecorderOpen(true);
      return;
    }
    if (activeSource === "family" && (!activeFamilyVoice || !session)) {
      setRecorderDefaultMode("family");
      setRecorderOpen(true);
      return;
    }
    lastRun.current = { from, continuous };
    stop();
    setOpen(false);
    setError("");
    setOfferStandardFallback(false);
    const run = new AbortController();
    controller.current = run;
    const player = audio.current ??= new Audio();

    function fail(message: string, canFallback = false) {
      if (run.signal.aborted) return;
      stop();
      setError(message);
      setOfferStandardFallback(canFallback);
      setOpen(true);
    }

    const voice = activeSource === "family" && activeFamilyVoice && session
      ? { familyCharacterId: activeFamilyVoice.characterId, familyVoiceRevision: activeFamilyVoice.revision,
          accessToken: session.access_token }
      : activeSource === "trial" && trial.sample
        ? { voiceSampleToken: trial.sample.token }
        : null;
    const narration = createPageNarration({
      storyId: book.storyId, pages: book.pages, mode, voice, signal: run.signal,
    });

    async function read(n: number) {
      if (run.signal.aborted) return;
      const index = n - 1;
      playing.current = n;
      onSelect(n);
      setState("loading");
      try {
        const data = narration.ready(index) ?? await narration.request(index);
        if (run.signal.aborted) return;
        const page = book.pages[index];
        const turn = page.imageStatus === "complete" && page.imageUrl && playback.prepare
          ? playback.wait(n,run.signal) : undefined;
        if (turn && !(await turn)) {
          if (!run.signal.aborted) stop();
          return;
        }
        if (run.signal.aborted) return;
        player.src = data.audioUrl;
        player.playbackRate = rate;
        player.onerror = () => {
          if (run.signal.aborted) return;
          narration.invalidate(index);
          fail(t("音频加载失败，请重试。", "Audio failed to load. Please retry."), Boolean(voice));
        };
        player.onplaying = () => {
          if (continuous && !run.signal.aborted) {
            narration.ahead(index);
            playback.prepare?.(n + 1);
          }
        };
        player.onended = () => {
          if (run.signal.aborted) return;
          if (continuous && n < book.pages.length) void read(n + 1);
          else stop();
        };
        try {
          await player.play();
          if (!run.signal.aborted) setState("playing");
        } catch {
          if (!run.signal.aborted) setState("paused");
        }
      } catch (error) {
        if (run.signal.aborted) return;
        if (activeSource === "trial" && error instanceof PageAudioError && error.status === 410) {
          trial.markExpired();
          setVoiceSource("narrator");
        }
        fail(error instanceof PageAudioError ? error.message :
          t("朗读暂时不可用，请重试。", "Voice unavailable. Please try again."), Boolean(voice));
      }
    }
    void read(from);
  }

  function toggle() {
    const player = audio.current;
    if (!player) return;
    if (state === "playing") { player.pause(); setState("paused"); }
    else if (state === "paused") {
      const run = controller.current;
      void player.play().then(() => { if (!run?.signal.aborted) setState("playing"); }).catch(() => {
        if (run?.signal.aborted) return;
        stop();
        setError(t("无法播放，请重新选择朗读。", "Unable to play. Please retry."));
        setOpen(true);
      });
    }
  }

  const modes: [Mode, string][] = [["zh", "中文"], ["en", "English"], ["zh-en", t("双语", "Both")]];
  const hasFamilyVoices = availableFamilyVoices.length > 0;
  const showVoiceOptions = trial.enabled || hasFamilyVoices || familyVoices.enabled;

  return <>
    {state === "idle" ? (
      <button onClick={() => { setError(""); setOfferStandardFallback(false); setOpen(true); }}>
        <SpeakerHigh />{t("朗读", "Listen")}
      </button>
    ) : (
      <div className={styles.voiceControls} role="group" aria-label={t("朗读控制", "Playback")}>
        <button disabled={state === "loading"} onClick={toggle}>
          {state === "loading" ? <><SpinnerGap className={styles.spin} />{t("准备中", "Loading")}</> :
            state === "paused" ? <><Play />{t("继续", "Resume")}</> : <><Pause />{t("暂停", "Pause")}</>}
        </button>
        <button onClick={stop} aria-label={t("停止朗读", "Stop reading")}><Stop weight="fill" /></button>
      </div>
    )}

    {open && <StudioDialog title={t("给绘本配上声音", "Read aloud")} onClose={() => setOpen(false)} en={en}>
      <div className={styles.form}>
        <strong>{t("朗读语言", "Language")}</strong>
        <div className={styles.segment}>
          {modes.filter(([v]) => !["zh", "en"].includes(book.input.language) || book.input.language === v)
            .map(([value, label]) => <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}
        </div>
        <strong>{t("语速", "Speed")}</strong>
        <div className={styles.segment}>
          {[.8, 1, 1.2].map(v => <button key={v} aria-pressed={rate === v} onClick={() => setRate(v)}>{v}×</button>)}
        </div>

        {showVoiceOptions && <>
          <strong>{t("朗读声音", "Voice")}</strong>
          <div className={styles.segment}>
            <button aria-pressed={voiceSource === "narrator"} onClick={() => { setVoiceSource("narrator"); setError(""); setOfferStandardFallback(false); }}>
              {t("标准旁白", "Narrator")}
            </button>
            {hasFamilyVoices && (
              <button aria-pressed={voiceSource === "family"} onClick={() => { setVoiceSource("family"); setError(""); setOfferStandardFallback(false); }}>
                <UsersThree />{t("家庭声音", "Family voice")}
              </button>
            )}
            {(trial.enabled || (familyVoices.enabled && !hasFamilyVoices)) && (
              <button
                aria-pressed={voiceSource === "trial"}
                onClick={() => {
                  setError("");
                  setOfferStandardFallback(false);
                  if (trial.sample) {
                    setVoiceSource("trial");
                  } else {
                    setRecorderDefaultMode(familyVoices.enabled ? "family" : "trial");
                    setRecorderOpen(true);
                  }
                }}
              >
                <Microphone />
                {trial.sample
                  ? t("临时克隆声音", "Cloned voice")
                  : familyVoices.enabled
                    ? t("克隆声音", "Clone voice")
                    : t("声音克隆（试用）", "Clone voice (Free)")}
              </button>
            )}
          </div>
        </>}

        {voiceSource === "family" && hasFamilyVoices && (
          <div className={styles.familyVoicePicker}>
            <div className={styles.familyVoicePickerHead}>
              <span><Waveform />{t("选择家人声音（永久保存，所有绘本可用）", "Family voices (saved for all books)")}</span>
              <a href="/me/characters" target="_blank" rel="noopener noreferrer">
                {t("管理角色", "Manage")}<ArrowRight />
              </a>
            </div>
            <div className={styles.familyChipRow} role="group" aria-label={t("选择家庭角色声音", "Select family voice")}>
              {availableFamilyVoices.map((item) => (
                <button
                  key={item.characterId}
                  type="button"
                  aria-pressed={activeFamilyVoice?.characterId === item.characterId}
                  onClick={() => setSelectedFamilyVoiceId(item.characterId)}
                >
                  {item.displayName}
                  {item.relationship && item.relationship !== item.displayName ? <small>{item.relationship}</small> : null}
                </button>
              ))}
              {familyVoices.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    setRecorderDefaultMode("family");
                    setRecorderOpen(true);
                  }}
                >
                  <Plus />{t("录新家庭声音", "Add voice")}
                </button>
              )}
            </div>
          </div>
        )}

        {voiceSource === "trial" && trial.sample && (
          <div className={styles.voiceSampleBar}>
            <span><Waveform />{t(`临时克隆声音已就绪 · 约剩 ${trial.remainingMinutes} 分钟`, `Cloned voice ready · ~${trial.remainingMinutes}m left`)}</span>
            <button
              type="button"
              onClick={() => {
                setRecorderDefaultMode(familyVoices.enabled ? "family" : "trial");
                setRecorderOpen(true);
              }}
            >
              {familyVoices.enabled ? t("重录 / 存为家庭声音", "Replace / Save") : t("重录 / 更换", "Replace")}
            </button>
            <button type="button" aria-label={t("删除临时声音", "Delete temporary voice")} onClick={async () => {
              try {
                await trial.clear();
                setVoiceSource("narrator");
                setError("");
              } catch {
                setError(t("临时录音未删除，请重试。", "Could not delete the recording. Try again."));
              }
            }}>
              <Trash />
            </button>
          </div>
        )}

        <p className={styles.hint}>{t("从第 " + selected + " 页开始，连读时自动翻页。修改正文后会使用新稿。", "Starting on page " + selected + ". Continuous reading turns the pages for you.")}</p>

        {(error || familyVoices.error) && (
          <div className={styles.fallbackRow}>
            <p role="alert" className={styles.warning}>{error || familyVoices.error}</p>
            {offerStandardFallback && (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => {
                  setVoiceSource("narrator");
                  start(lastRun.current.from, lastRun.current.continuous, "narrator");
                }}
              >
                {t("切回标准旁白重试", "Retry with narrator")}
              </button>
            )}
          </div>
        )}
      </div>
      <footer className={styles.dialogActions}>
        <button onClick={() => start(selected, false)}>{t("只听这一页", "This page")}</button>
        <button className={styles.primary} onClick={() => start(selected, true)}><Play weight="fill" />{t("从这里连读", "Read from here")}</button>
      </footer>
    </StudioDialog>}

    {recorderOpen && (
      <TrialVoiceDialog
        en={en}
        defaultSaveMode={recorderDefaultMode}
        onClose={() => setRecorderOpen(false)}
        onReady={() => {
          setRecorderOpen(false);
          setVoiceSource("trial");
          setError("");
          setOfferStandardFallback(false);
        }}
        onFamilyVoiceReady={(saved) => {
          setRecorderOpen(false);
          setJustSavedFamilyVoice(saved);
          setSelectedFamilyVoiceId(saved.characterId);
          setVoiceSource("family");
          setError("");
          setOfferStandardFallback(false);
          void familyVoices.refresh();
        }}
      />
    )}
  </>;
}
