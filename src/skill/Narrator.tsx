import { useEffect, useRef, useState } from "react";
import { Pause, Play, SpeakerHigh, Stop } from "@phosphor-icons/react";
import type { Tracks } from "./offline";
import type { Album } from "@/lib/story-edition";

type Language = "zh" | "en";
type Mode = Language | "both";
type Book = Album & { englishTitle: string; tracks: Tracks[] };

export default function Narrator({book, n, select, en, control}: {
  book: Book; n: number; select: (page:number)=>void; en: boolean;
  control: React.MutableRefObject<(() => void) | undefined>;
}) {
  const [mode, setMode] = useState<Mode>("zh");
  const [speed, setSpeed] = useState(1);
  const [status, setStatus] = useState<"idle"|"playing"|"paused">("idle");
  const [error, setError] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  const current = useRef<{cancel:()=>void; pause:()=>void; resume:()=>void}>();
  const t = (zh:string, english:string) => en ? english : zh;

  function stop() {
    current.current?.cancel();
    current.current = undefined;
    setStatus("idle");
  }
  useEffect(() => {
    control.current = stop;
    return () => { current.current?.cancel(); control.current = undefined; };
  }, [control]);

  function start() {
    stop();
    setError("");
    setStatus("playing");
    const audio = player.current!;
    const synth = window.speechSynthesis;
    const languages: Language[] = mode === "both" ? ["zh","en"] : [mode];
    let page = n > book.pages.length ? 0 : n;
    let idx = 0;
    let cancelled = false;
    let utterance: SpeechSynthesisUtterance | undefined;
    let timer = 0;
    let paused = false;
    let pending = false;
    function fail() {
      if (cancelled) return;
      stop();
      setError(t("无法播放，请检查本机语音或导入朗读音频。","Check your system voices or import narration."));
    }
    function advance() {
      if (cancelled) return;
      if (++idx < languages.length) { play(); return; }
      if (++page > book.pages.length) { stop(); select(page); return; }
      idx = 0;
      select(page);
      pending = true;
      timer = window.setTimeout(play, 850);
    }
    function play() {
      if (cancelled || paused) return;
      pending = false;
      const lang = languages[idx];
      const track = book.tracks[page]?.[lang];
      if (track) {
        utterance = undefined;
        audio.src = track;
        audio.playbackRate = speed;
        audio.onended = advance;
        audio.onerror = fail;
        audio.play().catch(() => { if (!paused) fail(); });
      } else if (synth) {
        const text = page ? book.pages[page-1][lang === "zh" ? "zhText" : "enText"]
          : lang === "zh" ? book.coverTitle : book.englishTitle;
        utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang === "zh" ? "zh-CN" : "en-US";
        utterance.rate = speed;
        utterance.onend = advance;
        utterance.onerror = fail;
        synth.speak(utterance);
      } else fail();
    }
    current.current = {
      cancel() {
        cancelled = true;
        clearTimeout(timer);
        audio.onended = audio.onerror = null;
        audio.pause();
        if (utterance) synth.cancel();
      },
      pause() {
        paused = true;
        clearTimeout(timer);
        if (utterance) synth.pause(); else audio.pause();
        setStatus("paused");
      },
      resume() {
        paused = false;
        setStatus("playing");
        if (pending) play();
        else if (utterance) synth.resume();
        else audio.play().catch(fail);
      },
    };
    if (n !== page) select(page);
    play();
  }
  const playing = status === "playing";
  return <>
    <audio ref={player} hidden/>
    <button id="speak" onClick={() => playing ? current.current?.pause() : status === "paused" ? current.current?.resume() : start()}>
      {playing ? <Pause/> : status === "paused" ? <Play/> : <SpeakerHigh/>}
      {playing ? t("暂停","Pause") : status === "paused" ? t("继续","Resume") : t("朗读","Listen")}
    </button>
    {status !== "idle" && <button id="stop" aria-label={t("停止","Stop")} onClick={stop}><Stop/></button>}
    <select id="voice" aria-label="朗读语言 / Narration" value={mode} onChange={e=>{stop();setMode(e.target.value as Mode);}}>
      <option value="zh">{t("中文朗读","Chinese")}</option>
      <option value="en">{t("英文朗读","English")}</option>
      <option value="both">{t("中英连读","Both")}</option>
    </select>
    <select id="speed" aria-label="语速 / Speed" value={speed} onChange={e=>{stop();setSpeed(Number(e.target.value));}}>
      {[0.8,1,1.2,1.5].map(r=><option key={r} value={r}>{r}×</option>)}
    </select>
    {error && <span role="alert">{error}</span>}
  </>;
}
