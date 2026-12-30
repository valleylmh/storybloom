import { fitIllustration, spreadArtFrame } from "./story-edition-canvas";
import type { PageLayout } from "./story-edition";

export class FlipbookAnimation {
  private decoder?: ImageDecoder;
  private opening = -1;
  private nextIndex = 0;
  private endUs = 0;
  private previousUs = -1;
  private cycleUs = 0;

  constructor(private readonly sources: Map<number, { data: ArrayBuffer; layout: PageLayout | "cover" }>) {}

  close() {
    this.decoder?.close();
    this.decoder = undefined;
    this.opening = -1;
    this.cycleUs = 0;
    this.previousUs = -1;
  }

  async paint(opening: number, elapsedUs: number, canvas: HTMLCanvasElement) {
    const source = this.sources.get(opening);
    if (!source) {
      this.close();
      return;
    }
    if (opening !== this.opening) {
      this.close();
      this.decoder = new ImageDecoder({ data: source.data, type: "image/webp", preferAnimation: true });
      this.opening = opening;
    }
    const decoder = this.decoder!;
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
    if (count < 2) throw new Error("绘本动图缺少动画帧。");
    let time = this.cycleUs ? elapsedUs % this.cycleUs : elapsedUs;
    if (time < this.previousUs || this.previousUs < 0) {
      this.nextIndex = 0;
      this.endUs = 0;
    }
    while (time >= this.endUs) {
      if (this.nextIndex === count) {
        this.cycleUs = this.endUs;
        time %= this.cycleUs;
        this.endUs = 0;
        this.nextIndex = 0;
      }
      const { image } = await decoder.decode({ frameIndex: this.nextIndex });
      try {
        this.nextIndex++;
        this.endUs += Math.max(1000, image.duration ?? 100000);
        if (time < this.endUs) {
          const box = fitIllustration(spreadArtFrame(source.layout), image.displayWidth, image.displayHeight);
          canvas.getContext("2d")!.drawImage(image, box.x, box.y, box.w, box.h);
        }
      } finally {
        image.close();
      }
    }
    this.previousUs = time;
  }
}
