import { expect, it } from "vitest";
import { selectVideoRecording, splitBookRecording } from "@/lib/video-book-recording";
import { narrationForPage } from "@/lib/story-edition";

const pages = [1, 2, 3].map(page => ({
  page, zhText: "第" + page + "页。", enText: "Page " + page + ".", illustrationPrompt: "",
}));
const recording = { url: "/book.mp3", contentHash: "fixture", pageStarts: [0, 1, 2.5], duration: 4 };
const samples = new Float32Array(32000);
samples.fill(0.25, 8000, 20000);
samples.fill(-0.5, 20000);
const decoded = {
  sampleRate: 8000, length: samples.length, duration: 4, numberOfChannels: 1,
  getChannelData: () => samples,
} as unknown as AudioBuffer;

it("prefers a bilingual recording and only pairs complete default tracks", () => {
  const englishAudio = { ...recording, url: "/en.mp3" };
  const pair = { chineseAudio: recording, englishAudio };
  expect(selectVideoRecording(pair, "zh-en")).toEqual({ zh: recording, en: englishAudio });
  const bilingualAudio = { ...recording, url: "/both.mp3" };
  expect(selectVideoRecording({ ...pair, bilingualAudio }, "zh-en")).toBe(bilingualAudio);
  expect(selectVideoRecording({ englishAudio }, "zh-en")).toBeUndefined();
  expect(selectVideoRecording(pair, "none")).toBeUndefined();
  expect(selectVideoRecording(pair, "zh")).toBe(recording);
  expect(selectVideoRecording(pair, "en")).toBe(englishAudio);
});

it("joins each Chinese page to its own English samples with independent boundaries", async () => {
  const englishSamples = new Float32Array(32000);
  englishSamples.fill(-0.25, 0, 4000);
  englishSamples.fill(0.5, 4000, 24000);
  englishSamples.fill(0.75, 24000);
  const english = {
    decoded: { ...decoded, getChannelData: () => englishSamples } as AudioBuffer,
    recording: { ...recording, pageStarts: [0, 0.5, 3] },
  };
  const clips = splitBookRecording(decoded, recording, pages, "zh-en", english);
  expect(clips.map(clip => clip.durationSeconds)).toEqual([1.85, 4.35, 2.85]);
  for (const [index, clip] of clips.entries()) {
    const pcm = new Int16Array(await clip.audioBlob!.arrayBuffer(), 44);
    const split = index === 0 ? 8000 : 12000;
    expect(pcm.slice(0, split).every(value => Math.abs(value / 32768 - [0, 0.25, -0.5][index]) < 0.001)).toBe(true);
    expect(pcm.slice(split, split + 2800).every(value => value === 0)).toBe(true);
    expect(pcm.slice(split + 2800).every(value => Math.abs(value / 32768 - [-0.25, 0.5, 0.75][index]) < 0.001)).toBe(true);
  }
  expect(() => splitBookRecording(decoded, recording, pages, "zh-en", {
    ...english, recording: { ...recording, pageStarts: [0, 1] },
  })).toThrow();
});

it.each(["zh", "en", "zh-en"] as const)("preserves page boundaries and the final page in %s", async mode => {
  const clips = splitBookRecording(decoded, recording, pages, mode);
  expect(clips.map(clip => clip.durationSeconds)).toEqual([1, 1.5, 1.5]);
  expect(clips[2].text).toBe(narrationForPage(pages[2], mode).trim());
  const second = new Int16Array(await clips[1].audioBlob!.arrayBuffer(), 44);
  const third = new Int16Array(await clips[2].audioBlob!.arrayBuffer(), 44);
  expect(second).toHaveLength(12000);
  expect(second.every(value => value > 0)).toBe(true);
  expect(third).toHaveLength(12000);
  expect(third.every(value => value < 0)).toBe(true);
});

it("rejects truncated audio and invalid page timings", () => {
  for (const invalid of [{ duration: 7 }, { pageStarts: [0, 1] }, { pageStarts: [0, 3, 2] }]) {
    expect(() => splitBookRecording(decoded, { ...recording, ...invalid }, pages, "zh")).toThrow();
  }
});
