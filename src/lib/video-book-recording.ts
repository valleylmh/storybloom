import type { BookAudio } from "./reader/book-audio-transport";
import type { StoryPage } from "@/types";
import { narrationForPage } from "./story-edition";
import { encodePcmWavFromChannels } from "./pcm-wav-audio";
import type { StoryVideoAudioAsset, StoryVideoNarrationMode } from "./story-video";
import type { LibraryBookAudioSet } from "./library-book-audio";

export type VideoRecording = BookAudio | { zh: BookAudio; en: BookAudio };

export function selectVideoRecording(audio: LibraryBookAudioSet | undefined, mode: StoryVideoNarrationMode): VideoRecording | undefined {
  if (!audio || mode === "none") return;
  if (mode === "zh") return audio.chineseAudio;
  if (mode === "en") return audio.englishAudio;
  if (audio.bilingualAudio) return audio.bilingualAudio;
  if (audio.chineseAudio && audio.englishAudio) return { zh: audio.chineseAudio, en: audio.englishAudio };
}

function pageSamples(decoded: AudioBuffer, recording: BookAudio, pageCount: number) {
  const { pageStarts, duration } = recording;
  if (pageStarts.length !== pageCount || Math.abs(decoded.duration - duration) > 0.5) {
    throw new Error("绘本旁白与页码不匹配，请刷新重试。");
  }
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  return (page: number) => {
    const start = Math.round(pageStarts[page - 1] * decoded.sampleRate);
    const end = Math.min(decoded.length, Math.round((pageStarts[page] ?? duration) * decoded.sampleRate));
    if (!(start >= 0 && end > start)) throw new Error(`第 ${page} 页旁白时间无效。`);
    return channels.map(channel => channel.subarray(start, end));
  };
}

export function splitBookRecording(
  decoded: AudioBuffer,
  recording: BookAudio,
  pages: StoryPage[],
  mode: "zh" | "en" | "zh-en",
  english?: { decoded: AudioBuffer; recording: BookAudio },
): StoryVideoAudioAsset[] {
  if (english && (mode !== "zh-en" || english.decoded.sampleRate !== decoded.sampleRate)) {
    throw new Error("双语旁白的采样率或语言不匹配。");
  }
  const primaryPage = pageSamples(decoded, recording, pages.length);
  const englishPage = english && pageSamples(english.decoded, english.recording, pages.length);
  const gap = Math.round(decoded.sampleRate * 0.35);
  return pages.map(page => {
    const primary = primaryPage(page.page);
    const secondary = englishPage?.(page.page);
    const samples = secondary ? Array.from({ length: Math.max(primary.length, secondary.length) }, (_, index) => {
      const zh = primary[index] ?? primary[0];
      const en = secondary[index] ?? secondary[0];
      const joined = new Float32Array(zh.length + gap + en.length);
      joined.set(zh);
      joined.set(en, zh.length + gap);
      return joined;
    }) : primary;
    const wav = encodePcmWavFromChannels(samples, decoded.sampleRate);
    return {
      page: page.page,
      text: narrationForPage(page, mode).trim(),
      audioBlob: new Blob([wav], { type: "audio/wav" }),
      audioDataUrl: "",
      durationSeconds: samples[0].length / decoded.sampleRate,
    };
  });
}
