import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import {
  AudioDataPolyfill,
  ensureAudioDataPolyfill,
} from "@/lib/audio-data-polyfill";
import {
  browserNeedsPcmWavAudio,
  decodeDataUrlToBlob,
  encodePcmWavFromChannels,
  isPcm16WavBuffer,
} from "@/lib/pcm-wav-audio";

const rootRequire = createRequire(import.meta.url);
const webRendererRequire = createRequire(
  rootRequire.resolve("@remotion/web-renderer/package.json"),
);
const mediabunnyModuleUrl = new URL(
  `file://${webRendererRequire.resolve("mediabunny")}`,
).href;

const originalAudioData = (globalThis as { AudioData?: unknown }).AudioData;
const originalAudioDecoder = (globalThis as { AudioDecoder?: unknown }).AudioDecoder;

afterEach(() => {
  if (originalAudioData === undefined) {
    delete (globalThis as { AudioData?: unknown }).AudioData;
  } else {
    (globalThis as { AudioData?: unknown }).AudioData = originalAudioData;
  }
  if (originalAudioDecoder === undefined) {
    delete (globalThis as { AudioDecoder?: unknown }).AudioDecoder;
  } else {
    (globalThis as { AudioDecoder?: unknown }).AudioDecoder = originalAudioDecoder;
  }
});

describe("AudioDataPolyfill for iOS Safari WebKit", () => {
  it("installs global AudioData only when absent and converts s16 to f32 for mediabunny AudioSample", async () => {
    const { AudioSample } = (await import(mediabunnyModuleUrl)) as {
      AudioSample: new (init: unknown) => {
        format: string;
        sampleRate: number;
        numberOfChannels: number;
        numberOfFrames: number;
        timestamp: number;
        allocationSize: (options: { format: string; planeIndex: number }) => number;
        copyTo: (dest: BufferSource, options: { format: string; planeIndex: number }) => void;
        close: () => void;
      };
    };
    delete (globalThis as { AudioData?: unknown }).AudioData;
    expect(ensureAudioDataPolyfill()).toBe(true);
    expect(ensureAudioDataPolyfill()).toBe(false);

    // Exact shape created by @remotion/web-renderer onlyInlineAudio()
    const pcm = new Int16Array([0, 32767, -32768, 16384, -16384, 0]);
    const AudioDataCtor = (globalThis as unknown as { AudioData: typeof AudioDataPolyfill })
      .AudioData;
    const audioData = new AudioDataCtor({
      data: pcm,
      format: "s16",
      numberOfChannels: 2,
      numberOfFrames: 3,
      sampleRate: 48_000,
      timestamp: 1_500_000,
    });

    const sample = new AudioSample(audioData as unknown as AudioData);
    expect(sample.format).toBe("s16");
    expect(sample.sampleRate).toBe(48_000);
    expect(sample.numberOfChannels).toBe(2);
    expect(sample.numberOfFrames).toBe(3);
    expect(sample.timestamp).toBeCloseTo(1.5, 6);

    // Exact call made by @mediabunny/aac-encoder
    const allocBytes = sample.allocationSize({ format: "f32", planeIndex: 0 });
    expect(allocBytes).toBe(3 * 2 * 4);
    const outBytes = new Uint8Array(allocBytes);
    sample.copyTo(outBytes, { format: "f32", planeIndex: 0 });

    const floats = new Float32Array(outBytes.buffer);
    expect(floats[0]).toBeCloseTo(0, 4);
    expect(floats[1]).toBeCloseTo(1, 4);
    expect(floats[2]).toBeCloseTo(-1, 4);
    expect(floats[3]).toBeCloseTo(0.5, 3);
    expect(floats[4]).toBeCloseTo(-0.5, 3);
    expect(floats[5]).toBeCloseTo(0, 4);

    sample.close();
  });

  it("supports planar extraction, frameOffset/frameCount slicing, and clone/close", () => {
    const pcm = new Int16Array([32767, -32768, 16384, -16384]); // 2 frames, 2 channels
    const audio = new AudioDataPolyfill({
      data: pcm,
      format: "s16",
      numberOfChannels: 2,
      numberOfFrames: 2,
      sampleRate: 44_100,
      timestamp: 0,
    });

    const cloned = audio.clone();
    audio.close();

    const ch1 = new Float32Array(1);
    cloned.copyTo(ch1, {
      format: "f32-planar",
      planeIndex: 1,
      frameOffset: 1,
      frameCount: 1,
    });
    expect(ch1[0]).toBeCloseTo(-0.5, 3);
    cloned.close();
  });

  it("decodes encoded 16-bit PCM WAV via mediabunny AudioSampleSink with no native AudioDecoder or AudioData", async () => {
    delete (globalThis as { AudioData?: unknown }).AudioData;
    delete (globalThis as { AudioDecoder?: unknown }).AudioDecoder;
    expect(await browserNeedsPcmWavAudio()).toBe(true);
    ensureAudioDataPolyfill();

    const sampleRate = 48_000;
    const totalFrames = 4800; // 100ms
    const mono = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i += 1) {
      mono[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
    }

    const wavBytes = encodePcmWavFromChannels([mono], sampleRate);
    expect(isPcm16WavBuffer(wavBytes)).toBe(true);
    expect(isPcm16WavBuffer(new Uint8Array([0x49, 0x44, 0x33, 0x03]))).toBe(false);

    const { ALL_FORMATS, AudioSampleSink, BufferSource, Input } = (await import(
      mediabunnyModuleUrl
    )) as {
      ALL_FORMATS: unknown[];
      BufferSource: new (buf: ArrayBufferView) => unknown;
      Input: new (init: { formats: unknown[]; source: unknown }) => {
        getAudioTracks: () => Promise<
          Array<{
            canDecode: () => Promise<boolean>;
            getCodec: () => Promise<string | null>;
          }>
        >;
        dispose: () => void;
      };
      AudioSampleSink: new (track: unknown) => {
        samples: (
          start: number,
          end: number,
        ) => AsyncIterable<{
          sampleRate: number;
          numberOfChannels: number;
          numberOfFrames: number;
          toAudioData: () => AudioDataPolyfill;
          close: () => void;
        }>;
      };
    };

    const input = new Input({
      formats: ALL_FORMATS,
      source: new BufferSource(wavBytes),
    });

    try {
      const tracks = await input.getAudioTracks();
      expect(tracks.length).toBe(1);
      expect(await tracks[0].getCodec()).toBe("pcm-s16");
      expect(await tracks[0].canDecode()).toBe(true);

      const sink = new AudioSampleSink(tracks[0]);
      let decodedFrames = 0;
      let peakAbs = 0;
      for await (const sample of sink.samples(0, 0.1)) {
        const audioData = sample.toAudioData();
        expect(audioData).toBeInstanceOf(AudioDataPolyfill);
        expect(audioData.format).toBe("s16");
        expect(audioData.sampleRate).toBe(sampleRate);
        expect(audioData.numberOfChannels).toBe(1);
        const pcm = new Int16Array(audioData.numberOfFrames);
        audioData.copyTo(pcm, {
          planeIndex: 0,
          format: "s16",
          frameOffset: 0,
          frameCount: audioData.numberOfFrames,
        });
        for (let i = 0; i < pcm.length; i += 1) {
          peakAbs = Math.max(peakAbs, Math.abs(pcm[i]));
        }
        decodedFrames += audioData.numberOfFrames;
        audioData.close();
        sample.close();
      }
      expect(decodedFrames).toBeGreaterThanOrEqual(4000);
      expect(peakAbs).toBeGreaterThan(15_000);
    } finally {
      input.dispose();
    }
  });

  it("decodes base64 data URLs directly to Blob without calling fetch()", async () => {
    const payload = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
    const base64 = Buffer.from(payload).toString("base64");
    const blob = decodeDataUrlToBlob(`data:audio/mpeg;base64,${base64}`);
    expect(blob.type).toBe("audio/mpeg");
    const decoded = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(decoded)).toEqual(Array.from(payload));
  });
});
