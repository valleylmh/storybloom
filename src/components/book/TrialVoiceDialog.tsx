"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Microphone,
  SpinnerGap,
  Stop,
  UploadSimple,
  UsersThree,
  Waveform,
} from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import {
  FAMILY_VOICE_CAPTURE_SAMPLE_RATE_HZ,
  FAMILY_VOICE_MIN_SAMPLE_SECONDS,
  isFamilyVoiceCloningEnabled,
} from "@/lib/family-voice";
import { useUserFamilyVoices } from "@/hooks/useUserFamilyVoices";
import {
  FAMILY_VOICE_RELATIONS,
  saveRecordingToFamilyCharacter,
  type FamilyVoiceOption,
} from "@/lib/family-voice-client";
import {
  TRIAL_VOICE_MAX_SECONDS,
  TRIAL_VOICE_MIN_SECONDS,
  encodeTrialVoiceWav,
  prepareUploadedTrialVoiceFile,
  uploadTrialVoiceSample,
  type StoredTrialVoice,
} from "@/lib/trial-voice-client";
import StudioDialog from "./StudioDialog";
import styles from "./StoryWorkbench.module.css";

const SAMPLE_SCRIPT_ZH =
  "今晚的风轻轻吹过窗台，小星星在天上眨着眼睛。宝贝，盖好小被子，我给你讲一个温暖的睡前故事吧。";
const SAMPLE_SCRIPT_EN =
  "A gentle breeze drifts past the window while little stars blink in the sky. Snuggle under your blanket—let me read you a warm bedtime story.";

const ADULT_RELATIONS = new Set(["爸爸", "妈妈", "爷爷", "奶奶", "外公", "外婆"]);

function formatTimer(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function TrialVoiceDialog({
  en = false,
  tone = "studio",
  defaultSaveMode,
  onClose,
  onReady,
  onFamilyVoiceReady,
}: {
  en?: boolean;
  tone?: "studio" | "library";
  defaultSaveMode?: "family" | "trial";
  onClose: () => void;
  onReady: (sample: StoredTrialVoice) => void;
  onFamilyVoiceReady?: (voice: FamilyVoiceOption) => void;
}) {
  const t = (zh: string, english: string) => (en ? english : zh);
  const { session, supabase } = useAuth();
  const canSaveToFamily = Boolean(
    session && supabase && isFamilyVoiceCloningEnabled() && onFamilyVoiceReady,
  );
  const familyVoices = useUserFamilyVoices(canSaveToFamily);
  const [saveMode, setSaveMode] = useState<"family" | "trial">(() =>
    canSaveToFamily ? (defaultSaveMode ?? "family") : "trial",
  );
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>("__new__");
  const [selectionInitialized, setSelectionInitialized] = useState(false);
  const [newRelation, setNewRelation] = useState<string>("爸爸");
  const [newName, setNewName] = useState<string>("爸爸");

  const [tab, setTab] = useState<"record" | "upload">("record");
  const [recordingState, setRecordingState] = useState<"idle" | "requesting" | "recording" | "ready">("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [prepared, setPrepared] = useState<{ blob: Blob; filename: string; durationSeconds?: number } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(FAMILY_VOICE_CAPTURE_SAMPLE_RATE_HZ);
  const timerRef = useRef<number | null>(null);
  const stopRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    if (!canSaveToFamily) {
      setSaveMode("trial");
    }
  }, [canSaveToFamily]);

  useEffect(() => {
    if (!canSaveToFamily || familyVoices.loading || selectionInitialized) return;
    if (familyVoices.people.length > 0) {
      const preferred =
        familyVoices.people.find((person) => ADULT_RELATIONS.has(person.relationship)) ||
        familyVoices.people[0];
      if (preferred) {
        setSelectedCharacterId(preferred.id);
      }
    } else {
      setSelectedCharacterId("__new__");
    }
    setSelectionInitialized(true);
  }, [canSaveToFamily, familyVoices.loading, familyVoices.people, selectionInitialized]);

  function cleanupAudioGraph() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (stopRef.current !== null) {
      window.clearTimeout(stopRef.current);
      stopRef.current = null;
    }
    processorRef.current?.disconnect();
    processorRef.current = null;
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    gainRef.current?.disconnect();
    gainRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }

  function replacePreview(blob: Blob | null) {
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return blob ? URL.createObjectURL(blob) : "";
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupAudioGraph();
      setPreviewUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return "";
      });
    };
  }, []);

  function finishRecording() {
    const chunks = chunksRef.current;
    const rate = sampleRateRef.current;
    cleanupAudioGraph();
    if (!mountedRef.current) return;
    if (chunks.length === 0) {
      setRecordingState("idle");
      setError(t("没有录到声音，请检查麦克风权限后重试。", "No audio captured. Please check microphone permissions."));
      return;
    }
    try {
      const encoded = encodeTrialVoiceWav(chunks, rate);
      if (encoded.durationSeconds < TRIAL_VOICE_MIN_SECONDS) {
        setRecordingState("idle");
        setPrepared(null);
        replacePreview(null);
        setError(
          t(
            `请至少录制 ${TRIAL_VOICE_MIN_SECONDS} 秒清晰人声（当前 ${Math.floor(encoded.durationSeconds)} 秒），克隆音色会更自然。`,
            `Please record at least ${TRIAL_VOICE_MIN_SECONDS}s of clear speech.`,
          ),
        );
        return;
      }
      setPrepared({ blob: encoded.blob, filename: "trial-voice.wav", durationSeconds: encoded.durationSeconds });
      replacePreview(encoded.blob);
      setRecordingState("ready");
      setError("");
    } catch {
      setRecordingState("idle");
      setError(t("录音编码失败，请重试。", "Unable to encode recording."));
    }
  }

  async function startRecording() {
    if (recordingState === "requesting" || recordingState === "recording") return;
    setError("");
    setPrepared(null);
    replacePreview(null);
    chunksRef.current = [];
    setElapsedSeconds(0);
    setRecordingState("requesting");

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(t("当前浏览器不支持网页录音，可切换到「上传音频」。", "Recording is unavailable here. Try uploading WAV/MP3 instead."));
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error(t("当前浏览器不支持录音编码，可改用上传 MP3/WAV。", "Audio encoding unavailable. Please upload WAV/MP3."));
      }
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;

      streamRef.current = stream;
      audioCtxRef.current = ctx;
      sourceRef.current = source;
      processorRef.current = processor;
      gainRef.current = mute;
      sampleRateRef.current = ctx.sampleRate;

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        chunksRef.current.push(new Float32Array(input));
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(ctx.destination);

      const startedAt = Date.now();
      setRecordingState("recording");
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((Date.now() - startedAt) / 1000);
      }, 200);
      stopRef.current = window.setTimeout(() => {
        finishRecording();
      }, TRIAL_VOICE_MAX_SECONDS * 1000);
    } catch (err) {
      cleanupAudioGraph();
      if (!mountedRef.current) return;
      setRecordingState("idle");
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("无法打开麦克风，请允许麦克风权限或改用上传音频。", "Could not access microphone."),
      );
    }
  }

  async function handleFileSelect(file: File | undefined) {
    if (!file) return;
    setError("");
    setPrepared(null);
    replacePreview(null);
    try {
      const processed = await prepareUploadedTrialVoiceFile(file);
      if (!mountedRef.current) return;
      setPrepared(processed);
      replacePreview(processed.blob);
      setRecordingState("ready");
    } catch (err) {
      if (!mountedRef.current) return;
      setRecordingState("idle");
      setError(err instanceof Error ? err.message : t("音频文件处理失败，请重试。", "Failed to process audio file."));
    }
  }

  const selectedPerson = familyVoices.people.find(
    (person) => person.id === selectedCharacterId,
  );
  const isFamilySave = canSaveToFamily && saveMode === "family";
  const needsNewCharacter = isFamilySave && (!selectedPerson || selectedCharacterId === "__new__");
  const familyTargetReady = !isFamilySave || Boolean(selectedPerson || newName.trim());

  async function handleConfirm() {
    if (!prepared || !consent || submitting || !familyTargetReady) return;
    setSubmitting(true);
    setError("");
    try {
      if (isFamilySave && supabase && session && onFamilyVoiceReady) {
        const durationSeconds = prepared.durationSeconds;
        if (
          typeof durationSeconds !== "number" ||
          durationSeconds < FAMILY_VOICE_MIN_SAMPLE_SECONDS
        ) {
          throw new Error(
            t(
              `永久保存到家庭角色需要至少 ${FAMILY_VOICE_MIN_SAMPLE_SECONDS} 秒清晰人声（当前音频不足或无法读取时长），请重新录制或切换到「仅本次试用」。`,
              `Saving permanently requires at least ${FAMILY_VOICE_MIN_SAMPLE_SECONDS}s of clear speech.`,
            ),
          );
        }
        const savedVoice = await saveRecordingToFamilyCharacter({
          supabase,
          session,
          blob: prepared.blob,
          filename: prepared.filename,
          durationSeconds,
          target: selectedPerson
            ? {
                mode: "existing",
                characterId: selectedPerson.id,
                displayName: selectedPerson.displayName,
                relationship: selectedPerson.relationship,
              }
            : {
                mode: "new",
                displayName: newName.trim(),
                relationship: newRelation,
              },
        });
        if (!mountedRef.current) return;
        onFamilyVoiceReady(savedVoice);
        return;
      }

      const saved = await uploadTrialVoiceSample(
        prepared.blob,
        prepared.filename,
        t("我的克隆声音", "My cloned voice"),
      );
      if (!mountedRef.current) return;
      onReady(saved);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : t("声音保存失败，请稍后重试。", "Failed to save voice."));
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }

  const isRecording = recordingState === "recording";

  return (
    <StudioDialog
      title={
        canSaveToFamily
          ? t("小米 MiMo 声音克隆", "MiMo Voice Clone")
          : t("小米 MiMo 声音克隆（免费试用）", "MiMo Voice Clone (Free Trial)")
      }
      en={en}
      tone={tone}
      locked={submitting || isRecording}
      onClose={onClose}
    >
      <div className={styles.form}>
        <div className={styles.segment} role="group" aria-label={t("声音提供方式", "Voice input mode")}>
          <button
            type="button"
            aria-pressed={tab === "record"}
            disabled={isRecording || submitting}
            onClick={() => { setTab("record"); setError(""); }}
          >
            <Microphone />{t("麦克风录制", "Record")}
          </button>
          <button
            type="button"
            aria-pressed={tab === "upload"}
            disabled={isRecording || submitting}
            onClick={() => { setTab("upload"); setError(""); }}
          >
            <UploadSimple />{t("上传 MP3 / WAV", "Upload MP3 / WAV")}
          </button>
        </div>

        {tab === "record" ? (
          <>
            <div className={styles.voiceScript}>
              <small>{t("参考朗读词（约 12 秒，用平时讲故事的语气自然读完即可）", "Sample script (~12s, read naturally)")}</small>
              <p>{en ? SAMPLE_SCRIPT_EN : SAMPLE_SCRIPT_ZH}</p>
            </div>
            <div className={styles.voiceRecorderRow}>
              {isRecording ? (
                <button type="button" className={styles.primary} onClick={finishRecording}>
                  <Stop weight="fill" />{t("结束录制", "Stop")} · {formatTimer(elapsedSeconds)} / 0:{TRIAL_VOICE_MAX_SECONDS}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.primary}
                  disabled={recordingState === "requesting" || submitting}
                  onClick={() => void startRecording()}
                >
                  {recordingState === "requesting" ? <SpinnerGap className={styles.spin} /> : <Microphone weight="fill" />}
                  {prepared ? t("重新录制", "Record again") : t("开始录制（10~20 秒）", "Start recording (10–20s)")}
                </button>
              )}
              {isRecording && (
                <span className={styles.hint}>
                  {elapsedSeconds < TRIAL_VOICE_MIN_SECONDS
                    ? t(`请再读 ${Math.ceil(TRIAL_VOICE_MIN_SECONDS - elapsedSeconds)} 秒…`, `${Math.ceil(TRIAL_VOICE_MIN_SECONDS - elapsedSeconds)}s more…`)
                    : t("时长已够，随时可点结束录制", "Ready—click Stop anytime")}
                </span>
              )}
            </div>
          </>
        ) : (
          <label>
            {t("选择一段 10~20 秒清晰人声（WAV 或 MP3）", "Choose a 10–20s clear voice clip (WAV or MP3)")}
            <input
              type="file"
              accept=".wav,.mp3,audio/wav,audio/mpeg"
              disabled={submitting}
              onChange={(event) => void handleFileSelect(event.target.files?.[0])}
            />
            <span className={styles.hint}>
              {t("超过 20 秒的录音会自动截取前 20 秒并压缩为单声道。", "Clips over 20s are trimmed and compressed automatically.")}
            </span>
          </label>
        )}

        {previewUrl && (
          <div className={styles.voicePreview}>
            <span><Waveform />{t("试听刚才的录音", "Preview sample")}{prepared?.durationSeconds ? ` · ${Math.round(prepared.durationSeconds)}s` : ""}</span>
            <audio controls src={previewUrl} preload="metadata" />
          </div>
        )}

        {canSaveToFamily && (
          <div className={styles.familySaveCard}>
            <div className={styles.familySaveHead}>
              <strong><UsersThree />{t("保存方式", "Save as")}</strong>
              <div className={styles.segment} role="group" aria-label={t("声音保存方式", "Voice save mode")}>
                <button
                  type="button"
                  aria-pressed={saveMode === "family"}
                  disabled={submitting}
                  onClick={() => { setSaveMode("family"); setError(""); }}
                >
                  {t("保存到家庭角色（长期复用）", "Save to Family Character")}
                </button>
                <button
                  type="button"
                  aria-pressed={saveMode === "trial"}
                  disabled={submitting}
                  onClick={() => { setSaveMode("trial"); setError(""); }}
                >
                  {t("仅本次试用（2 小时）", "Temporary (2h)")}
                </button>
              </div>
            </div>

            {saveMode === "family" && (
              <div className={styles.familyTargetBody}>
                {familyVoices.people.length > 0 && (
                  <label className={styles.familyField}>
                    <span>{t("绑定角色", "Character")}</span>
                    <select
                      className={styles.familySelect}
                      value={selectedCharacterId}
                      disabled={submitting}
                      onChange={(event) => {
                        setSelectedCharacterId(event.target.value);
                        setError("");
                      }}
                    >
                      {familyVoices.people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.displayName}
                          {person.relationship && person.relationship !== person.displayName
                            ? `（${person.relationship}）`
                            : ""}
                          {person.hasReadyVoice ? t(" · 已有声音", " · Has voice") : ""}
                        </option>
                      ))}
                      <option value="__new__">{t("+ 新建家庭角色", "+ Create new character")}</option>
                    </select>
                  </label>
                )}

                {selectedPerson?.hasReadyVoice && (
                  <span className={styles.hint}>
                    {t(
                      `将替换「${selectedPerson.displayName}」原有的声音，所有绘本同步更新。`,
                      `Replaces ${selectedPerson.displayName}'s existing voice across all books.`,
                    )}
                  </span>
                )}

                {needsNewCharacter && (
                  <>
                    <div className={styles.familyInlineRow}>
                      <label className={styles.familyField}>
                        <span>{t("关系", "Relation")}</span>
                        <select
                          className={styles.familySelect}
                          value={newRelation}
                          disabled={submitting}
                          onChange={(event) => {
                            const prev = newRelation;
                            const next = event.target.value;
                            setNewRelation(next);
                            if (!newName.trim() || newName.trim() === prev) {
                              setNewName(next);
                            }
                          }}
                        >
                          {FAMILY_VOICE_RELATIONS.map((relation) => (
                            <option key={relation} value={relation}>
                              {relation}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.familyField}>
                        <span>{t("角色称呼", "Name")}</span>
                        <input
                          type="text"
                          className={styles.familyInput}
                          maxLength={24}
                          value={newName}
                          disabled={submitting}
                          placeholder={t("例如：爸爸、妈妈、童童爸", "e.g. Mom, Dad")}
                          onChange={(event) => setNewName(event.target.value)}
                        />
                      </label>
                    </div>
                    <span className={styles.hint}>
                      {t("自动建立该角色并永久绑定录音，之后可到「家庭角色」页补充照片。", "Creates this character with your voice. Add photos anytime in Family Characters.")}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <label className={styles.consentRow}>
          <input
            type="checkbox"
            checked={consent}
            disabled={submitting}
            onChange={(event) => setConsent(event.target.checked)}
          />
          <span>
            {isFamilySave
              ? t(
                  "我确认这是我本人的声音，授权小米 MiMo 保存到所选家庭角色用于绘本朗读与视频（随时可在「家庭角色」页删除）。",
                  "I confirm this is my own voice and authorize Xiaomi MiMo to save it to this family character for story narration and video (removable anytime).",
                )
              : t(
                  "我确认这是我本人的声音，授权小米 MiMo 仅用于本次绘本试听与视频，服务端 2 小时后自动删除。",
                  "I confirm this is my own voice and authorize Xiaomi MiMo for temporary narration/video only (auto-deleted after 2 hours).",
                )}
          </span>
        </label>

        {error && <p role="alert" className={styles.warning}>{error}</p>}
      </div>

      <footer className={styles.dialogActions}>
        <button type="button" disabled={submitting || isRecording} onClick={onClose}>
          {t("取消", "Cancel")}
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={!prepared || !consent || submitting || isRecording || !familyTargetReady}
          onClick={() => void handleConfirm()}
        >
          {submitting ? (
            <><SpinnerGap className={styles.spin} />{isFamilySave ? t("正在保存…", "Saving…") : t("正在启用…", "Activating…")}</>
          ) : (
            <><Check weight="bold" />{isFamilySave ? t("保存并启用家庭声音", "Save & use family voice") : t("启用我的克隆声音", "Use my cloned voice")}</>
          )}
        </button>
      </footer>
    </StudioDialog>
  );
}
