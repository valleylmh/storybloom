import { expect, it } from "vitest";
import { splitBookRecording } from "@/lib/video-book-recording";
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
