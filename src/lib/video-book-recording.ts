import type { BookAudio } from "./reader/book-audio-transport";
import type { StoryPage } from "@/types";
import { narrationForPage } from "./story-edition";
import { encodePcmWavFromChannels } from "./pcm-wav-audio";
import type { StoryVideoAudioAsset } from "./story-video";

export function splitBookRecording(
  decoded: AudioBuffer,
  recording: BookAudio,
  pages: StoryPage[],
  mode: "zh" | "en" | "zh-en",
): StoryVideoAudioAsset[] {
  const { pageStarts, duration } = recording;
  if (pageStarts.length !== pages.length || Math.abs(decoded.duration - duration) > 0.5) {
    throw new Error("绘本旁白与页码不匹配，请刷新重试。");
  }
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  return pages.map(page => {
    const start = Math.round(pageStarts[page.page - 1] * decoded.sampleRate);
    const end = Math.min(decoded.length, Math.round((pageStarts[page.page] ?? duration) * decoded.sampleRate));
    if (!(start >= 0 && end > start)) throw new Error(`第 ${page.page} 页旁白时间无效。`);
    const samples = channels.map(channel => channel.subarray(start, end));
    const wav = encodePcmWavFromChannels(samples, decoded.sampleRate);
    return {
      page: page.page,
      text: narrationForPage(page, mode).trim(),
      audioBlob: new Blob([wav], { type: "audio/wav" }),
      audioDataUrl: "",
      durationSeconds: (end - start) / decoded.sampleRate,
    };
  });
}
