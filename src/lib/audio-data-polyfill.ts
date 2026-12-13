export type WebCodecsAudioSampleFormat =
  | "u8"
  | "s16"
  | "s32"
  | "f32"
  | "u8-planar"
  | "s16-planar"
  | "s32-planar"
  | "f32-planar";

export type AudioDataPolyfillInit = {
  format: WebCodecsAudioSampleFormat;
  sampleRate: number;
  numberOfFrames: number;
  numberOfChannels: number;
  timestamp: number;
  data: AllowSharedBufferSource;
};

export type AudioDataPolyfillCopyOptions = {
  planeIndex: number;
  frameOffset?: number;
  frameCount?: number;
  format?: WebCodecsAudioSampleFormat;
};

function bytesPerSample(format: WebCodecsAudioSampleFormat): number {
  switch (format) {
    case "u8":
    case "u8-planar":
      return 1;
    case "s16":
    case "s16-planar":
      return 2;
    case "s32":
    case "s32-planar":
    case "f32":
    case "f32-planar":
      return 4;
  }
}

function isPlanarFormat(format: WebCodecsAudioSampleFormat): boolean {
  return format.endsWith("-planar");
}

function copySourceBytes(source: AllowSharedBufferSource): Uint8Array<ArrayBuffer> {
  const view = ArrayBuffer.isView(source)
    ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    : new Uint8Array(source);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy;
}

function readNormalizedSample(
  view: DataView,
  byteOffset: number,
  format: WebCodecsAudioSampleFormat,
): number {
  switch (format) {
    case "u8":
    case "u8-planar":
      return (view.getUint8(byteOffset) - 128) / 128;
    case "s16":
    case "s16-planar": {
      const value = view.getInt16(byteOffset, true);
      return value < 0 ? value / 32768 : value / 32767;
    }
    case "s32":
    case "s32-planar": {
      const value = view.getInt32(byteOffset, true);
      return value < 0 ? value / 2147483648 : value / 2147483647;
    }
    case "f32":
    case "f32-planar":
      return view.getFloat32(byteOffset, true);
  }
}

function writeNormalizedSample(
  view: DataView,
  byteOffset: number,
  sample: number,
  format: WebCodecsAudioSampleFormat,
) {
  const clamped = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
  switch (format) {
    case "u8":
    case "u8-planar":
      view.setUint8(byteOffset, Math.max(0, Math.min(255, Math.round(clamped * 128 + 128))));
      return;
    case "s16":
    case "s16-planar":
      view.setInt16(
        byteOffset,
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767),
        true,
      );
      return;
    case "s32":
    case "s32-planar":
      view.setInt32(
        byteOffset,
        clamped < 0 ? Math.round(clamped * 2147483648) : Math.round(clamped * 2147483647),
        true,
      );
      return;
    case "f32":
    case "f32-planar":
      view.setFloat32(byteOffset, sample, true);
  }
}

/**
 * Minimal WebCodecs AudioData polyfill for browsers (notably iOS Safari) that
 * support VideoEncoder + WASM audio encoders (mediabunny) but do not expose
 * global `AudioData`.
 */
export class AudioDataPolyfill {
  readonly format: WebCodecsAudioSampleFormat | null;
  readonly sampleRate: number;
  readonly numberOfFrames: number;
  readonly numberOfChannels: number;
  readonly timestamp: number;
  readonly duration: number;

  private bytes: Uint8Array<ArrayBuffer> | null;
  private closed = false;

  constructor(init: AudioDataPolyfillInit) {
    if (!init || typeof init !== "object") {
      throw new TypeError("AudioDataInit must be an object.");
    }
    const bps = bytesPerSample(init.format);
    const expectedBytes = init.numberOfFrames * init.numberOfChannels * bps;
    const copied = copySourceBytes(init.data);
    if (copied.byteLength < expectedBytes) {
      throw new TypeError(
        `AudioData buffer too small: expected at least ${expectedBytes} bytes, got ${copied.byteLength}.`,
      );
    }
    this.format = init.format;
    this.sampleRate = init.sampleRate;
    this.numberOfFrames = init.numberOfFrames;
    this.numberOfChannels = init.numberOfChannels;
    this.timestamp = Math.trunc(init.timestamp);
    this.duration = Math.round((init.numberOfFrames / init.sampleRate) * 1_000_000);
    this.bytes = copied.subarray(0, expectedBytes);
  }

  allocationSize(options: AudioDataPolyfillCopyOptions): number {
    if (this.closed || !this.format) {
      throw new DOMException("AudioData is closed.", "InvalidStateError");
    }
    const targetFormat = options.format ?? this.format;
    const frameOffset = options.frameOffset ?? 0;
    const frameCount =
      options.frameCount !== undefined
        ? options.frameCount
        : this.numberOfFrames - frameOffset;
    if (
      frameOffset < 0 ||
      frameOffset > this.numberOfFrames ||
      (frameCount > 0 && frameOffset >= this.numberOfFrames)
    ) {
      throw new RangeError("frameOffset out of range.");
    }
    if (frameCount < 0 || frameOffset + frameCount > this.numberOfFrames) {
      throw new RangeError("frameCount out of range.");
    }
    const planar = isPlanarFormat(targetFormat);
    if (planar) {
      if (options.planeIndex < 0 || options.planeIndex >= this.numberOfChannels) {
        throw new RangeError("planeIndex out of range.");
      }
      return frameCount * bytesPerSample(targetFormat);
    }
    if (options.planeIndex !== 0) {
      throw new RangeError("planeIndex must be 0 for interleaved audio.");
    }
    return frameCount * this.numberOfChannels * bytesPerSample(targetFormat);
  }

  copyTo(destination: AllowSharedBufferSource, options: AudioDataPolyfillCopyOptions): void {
    if (this.closed || !this.bytes || !this.format) {
      throw new DOMException("AudioData is closed.", "InvalidStateError");
    }
    const required = this.allocationSize(options);
    const destBytes = ArrayBuffer.isView(destination)
      ? new Uint8Array(destination.buffer, destination.byteOffset, destination.byteLength)
      : new Uint8Array(destination);
    if (destBytes.byteLength < required) {
      throw new RangeError("Destination buffer is too small.");
    }

    const srcFormat = this.format;
    const destFormat = options.format ?? srcFormat;
    const frameOffset = options.frameOffset ?? 0;
    const frameCount =
      options.frameCount !== undefined
        ? options.frameCount
        : this.numberOfFrames - frameOffset;
    const srcBps = bytesPerSample(srcFormat);
    const destBps = bytesPerSample(destFormat);
    const srcPlanar = isPlanarFormat(srcFormat);
    const destPlanar = isPlanarFormat(destFormat);

    // Fast path: identical format and layout.
    if (srcFormat === destFormat) {
      if (srcPlanar) {
        const planeStart =
          options.planeIndex * this.numberOfFrames * srcBps + frameOffset * srcBps;
        destBytes.set(this.bytes.subarray(planeStart, planeStart + required), 0);
      } else {
        const start = frameOffset * this.numberOfChannels * srcBps;
        destBytes.set(this.bytes.subarray(start, start + required), 0);
      }
      return;
    }

    const srcView = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset,
      this.bytes.byteLength,
    );
    const destView = new DataView(
      destBytes.buffer,
      destBytes.byteOffset,
      destBytes.byteLength,
    );

    const readAt = (frame: number, channel: number): number => {
      const bytePos = srcPlanar
        ? (channel * this.numberOfFrames + frame) * srcBps
        : (frame * this.numberOfChannels + channel) * srcBps;
      return readNormalizedSample(srcView, bytePos, srcFormat);
    };

    if (destPlanar) {
      const channel = options.planeIndex;
      for (let i = 0; i < frameCount; i += 1) {
        const sample = readAt(frameOffset + i, channel);
        writeNormalizedSample(destView, i * destBps, sample, destFormat);
      }
      return;
    }

    let writeOffset = 0;
    for (let i = 0; i < frameCount; i += 1) {
      const frame = frameOffset + i;
      for (let ch = 0; ch < this.numberOfChannels; ch += 1) {
        const sample = readAt(frame, ch);
        writeNormalizedSample(destView, writeOffset, sample, destFormat);
        writeOffset += destBps;
      }
    }
  }

  clone(): AudioDataPolyfill {
    if (this.closed || !this.bytes || !this.format) {
      throw new DOMException("AudioData is closed.", "InvalidStateError");
    }
    return new AudioDataPolyfill({
      format: this.format,
      sampleRate: this.sampleRate,
      numberOfFrames: this.numberOfFrames,
      numberOfChannels: this.numberOfChannels,
      timestamp: this.timestamp,
      data: this.bytes,
    });
  }

  close(): void {
    this.bytes = null;
    this.closed = true;
  }
}

export function ensureAudioDataPolyfill(): boolean {
  if (typeof globalThis.AudioData !== "undefined") {
    return false;
  }
  (globalThis as unknown as { AudioData: typeof AudioDataPolyfill }).AudioData =
    AudioDataPolyfill;
  return true;
}
