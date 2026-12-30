import { afterEach, expect, it, vi } from "vitest";
import { FlipbookAnimation } from "../src/lib/flipbook-animation";

afterEach(() => vi.unstubAllGlobals());

it("uses actual WebP durations, loops, rewinds and releases frames and decoders", async () => {
  const closeFrame = vi.fn();
  const closeDecoder = vi.fn();
  const drawImage = vi.fn();
  vi.stubGlobal("ImageDecoder", class {
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 3 } };
    close = closeDecoder;
    async decode({ frameIndex }: { frameIndex: number }) {
      return { image: {
        frameIndex, displayWidth: 480, displayHeight: 480,
        duration: [50000, 100000, 75000][frameIndex], close: closeFrame,
      } };
    }
  });
  const canvas = { getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement;
  const animation = new FlipbookAnimation(new Map([
    [0, { data: new ArrayBuffer(0), layout: "cover" }],
    [1, { data: new ArrayBuffer(0), layout: "left" }],
    [2, { data: new ArrayBuffer(0), layout: "right" }],
  ]));
  for (const time of [0, 41000, 50000, 150000, 225000, 340000, 9000]) {
    await animation.paint(1, time, canvas);
  }
  expect(drawImage.mock.calls.map(([frame]) => frame.frameIndex)).toEqual([0, 1, 2, 0, 1, 0]);
  expect(drawImage.mock.calls[0].slice(1)).toEqual([0, 50, 900, 900]);
  await animation.paint(2, 0, canvas);
  expect(drawImage.mock.calls.at(-1)?.slice(1)).toEqual([900, 50, 900, 900]);
  await animation.paint(3, 0, canvas);
  await animation.paint(0, 0, canvas);
  await animation.paint(0, 50000, canvas);
  expect(drawImage.mock.calls.at(-1)?.slice(1)).toEqual([230, 312, 472, 472]);
  expect(drawImage.mock.calls.at(-1)?.[0].frameIndex).toBe(1);
  animation.close();
  expect(closeFrame).toHaveBeenCalledTimes(9);
  expect(closeDecoder).toHaveBeenCalledTimes(3);
});
