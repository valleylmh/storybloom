/**
 * Web Audio API -> 16-bit PCM WAV fallback for browsers (notably iOS Safari)
 * that lack WebCodecs `AudioDecoder`.
 *
 * `mediabunny` (used internally by `@remotion/media`) cannot decode MP3/AAC
 * when `AudioDecoder` is unavailable, which causes `@remotion/media` to stall
 * on `delayRender("Extracting audio for frame 0")` during client-side renders.
 * For uncompressed 16-bit PCM WAV (`pcm-s16`), `mediabunny` uses its pure-JS
 * `PcmAudioDecoderWrapper` with zero dependency on `AudioDecoder`.
 */

const WAV_HEADER_BYTES = 44;

/**
 * Decodes a `data:` URL directly into a `Blob` in JavaScript without calling
 * `fetch(dataUrl)`. Safari / WebKit frequently throws `TypeError: Load failed`
 * when calling `fetch()` on large base64 `data:` URLs (such as bilingual TTS).
 */
export function decodeDataUrlToBlob(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIndex === -1) {
    throw new Error("无效的 data URL 资源。");
  }
  const header = dataUrl.slice(5, commaIndex);
  const payload = dataUrl.slice(commaIndex + 1);
  const parts = header.split(";").filter(Boolean);
  const isBase64 = parts.some((part) => part.toLowerCase() === "base64");
  const mimeType =
    parts.find((part) => !part.includes("=") && part.toLowerCase() !== "base64") ||
    "application/octet-stream";

  if (isBase64) {
    const cleaned = payload.replace(/\s+/g, "");
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  return new Blob([decodeURIComponent(payload)], { type: mimeType });
}

function clampInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
  return clamped < 0
    ? Math.max(-32768, Math.round(clamped * 32768))
    : Math.min(32767, Math.round(clamped * 32767));
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encodes 1 or 2 Float32 PCM channel arrays into a standard 44-byte-header
 * interleaved 16-bit signed little-endian PCM WAV file (`audio/wav`).
 */
export function encodePcmWavFromChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  if (channels.length === 0) {
    throw new Error("Audio buffer has no channels.");
  }
  const normalizedSampleRate = Math.max(8000, Math.round(sampleRate));
  const numChannels = Math.min(2, channels.length);
  const numFrames = channels[0].length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = numFrames * blockAlign;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, normalizedSampleRate, true);
  view.setUint32(28, normalizedSampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(view, 36, "data");
  view.setUint32(40, dataByteLength, true);

  let writeOffset = WAV_HEADER_BYTES;
  for (let frame = 0; frame < numFrames; frame += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const channelData = channels[ch];
      const sample = frame < channelData.length ? channelData[frame] : 0;
      view.setInt16(writeOffset, clampInt16(sample), true);
      writeOffset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Checks whether a byte buffer is already a standard 16-bit PCM RIFF/WAVE file
 * (which `mediabunny`'s pure-JS `PcmAudioDecoderWrapper` decodes directly).
 */
export function isPcm16WavBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < WAV_HEADER_BYTES) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isRiff =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  const isWave =
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45;
  if (!isRiff || !isWave) {
    return false;
  }

  // Walk RIFF subchunks to locate `fmt ` cleanly even if metadata chunks precede it.
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkSize = view.getUint32(offset + 4, true);
    const isFmt =
      bytes[offset] === 0x66 &&
      bytes[offset + 1] === 0x6d &&
      bytes[offset + 2] === 0x74 &&
      bytes[offset + 3] === 0x20;
    if (isFmt) {
      if (offset + 8 + 16 > bytes.byteLength || chunkSize < 16) {
        return false;
      }
      const audioFormat = view.getUint16(offset + 8, true);
      const bitsPerSample = view.getUint16(offset + 22, true);
      return audioFormat === 1 && bitsPerSample === 16;
    }
    const paddedSize = chunkSize + (chunkSize % 2);
    offset += 8 + paddedSize;
  }

  return false;
}

/**
 * Returns `true` when the browser cannot decode MP3 via WebCodecs `AudioDecoder`
 * (e.g. iOS Safari) and therefore needs audio clips converted to 16-bit PCM WAV
 * before handing them to `@remotion/media`.
 */
export async function browserNeedsPcmWavAudio(): Promise<boolean> {
  if (typeof globalThis.AudioDecoder === "undefined") {
    return true;
  }
  try {
    const support = await globalThis.AudioDecoder.isConfigSupported({
      codec: "mp3",
      numberOfChannels: 2,
      sampleRate: 44100,
    });
    return support.supported !== true;
  } catch {
    return true;
  }
}

type WebkitAudioWindow = Window & {
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
  webkitAudioContext?: typeof AudioContext;
};

function decodeAudioBufferCompat(
  context: BaseAudioContext,
  arrayBuffer: ArrayBuffer,
): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const done = (audioBuffer: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(audioBuffer);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error("音频解码失败。"));
    };

    try {
      const maybePromise = context.decodeAudioData(
        arrayBuffer.slice(0),
        done,
        fail,
      );
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(done, fail);
      }
    } catch (error) {
      fail(error);
    }
  });
}

export type WebAudioWavTranscoder = {
  toPcmWav: (blob: Blob) => Promise<Blob>;
  dispose: () => void;
};

/**
 * Creates a reusable Web Audio decoder context for converting compressed audio
 * blobs (such as MP3 narration clips) into 16-bit PCM WAV blobs.
 *
 * Prefers `OfflineAudioContext` at 48 kHz (matching Remotion's target sample
 * rate) so iOS Safari does not open hardware audio sessions or hit the active
 * `AudioContext` limit across multi-page storybooks.
 */
export function createWebAudioWavTranscoder(): WebAudioWavTranscoder {
  let context: BaseAudioContext | null = null;
  let shouldClose = false;

  const getContext = (): BaseAudioContext => {
    if (context) {
      return context;
    }
    if (typeof window === "undefined") {
      throw new Error("当前环境不支持 Web Audio 解码。");
    }
    const win = window as WebkitAudioWindow;
    const OfflineCtor =
      typeof OfflineAudioContext !== "undefined"
        ? OfflineAudioContext
        : win.webkitOfflineAudioContext;
    if (OfflineCtor) {
      try {
        context = new OfflineCtor(1, 1, 48000);
        return context;
      } catch {
        try {
          context = new OfflineCtor(1, 1, 44100);
          return context;
        } catch {
          // Fall through to AudioContext.
        }
      }
    }
    const AudioCtor =
      typeof AudioContext !== "undefined"
        ? AudioContext
        : win.webkitAudioContext;
    if (!AudioCtor) {
      throw new Error("当前浏览器不支持 Web Audio 解码。");
    }
    context = new AudioCtor();
    shouldClose = true;
    return context;
  };

  return {
    async toPcmWav(blob: Blob): Promise<Blob> {
      const rawBuffer = await blob.arrayBuffer();
      if (isPcm16WavBuffer(new Uint8Array(rawBuffer))) {
        return blob.type === "audio/wav"
          ? blob
          : new Blob([rawBuffer], { type: "audio/wav" });
      }
      const audioBuffer = await decodeAudioBufferCompat(
        getContext(),
        rawBuffer,
      );
      const channelCount = Math.min(2, audioBuffer.numberOfChannels);
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < channelCount; ch += 1) {
        channels.push(audioBuffer.getChannelData(ch));
      }
      const wavBytes = encodePcmWavFromChannels(channels, audioBuffer.sampleRate);
      return new Blob([wavBytes], { type: "audio/wav" });
    },
    dispose() {
      if (shouldClose && context && "close" in context && typeof context.close === "function") {
        void context.close().catch(() => {});
      }
      context = null;
      shouldClose = false;
    },
  };
}
