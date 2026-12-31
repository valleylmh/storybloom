// Transform private uploads directly through the Images binding.
import { env } from "cloudflare:workers";
import png from "@pdf-lib/upng";
import { Buffer } from "node:buffer";

type ImageBinding = {
  info(input: ReadableStream): Promise<{width:number;height:number;format:string;fileSize:number;frameCount?:number}>;
  input(input: ReadableStream): {
    transform(options:object): {output(options:object): Promise<{response():Response}>};
  };
};
export default function image(bytes: Uint8Array, limits: {limitInputPixels?:number} = {}) {
  const images = (env as unknown as {IMAGES:ImageBinding}).IMAGES;
  const stream = () => new Response(bytes as BodyInit).body!;
  let resize = {}, quality = 88, format = "image/webp";
  let crop: {width:number;height:number;left:number;top:number} | undefined;
  const meta = images.info(stream()).then(info => {
    const {width,height} = info;
    if (!width || !height || width * height > (limits.limitInputPixels ?? 30000000) ||
        !/^image\/(png|jpeg|webp|avif)$/.test(info.format) || (info.frameCount ?? 1) > 1) {
      throw Error("Unsupported image");
    }
    return {width,height,format:info.format.split("/")[1],pages:1,hasAlpha:true};
  });
  async function convert(size:object, output:object) {
    await meta;
    const image = await images.input(stream()).transform(size).output(output);
    const response = image.response();
    if (!response.ok) throw Error("Image conversion failed");
    return response.arrayBuffer();
  }
  return {
    metadata: () => meta,
    rotate() { return this; }, // Images applies EXIF orientation during decoding.
    extract(region:{width:number;height:number;left:number;top:number}) {
      crop = region;
      return this;
    },
    resize({width,height}:{width:number;height:number}) { resize={width,height,fit:"scale-down"}; return this; },
    webp(options:{quality:number}) { quality=options.quality; return this; },
    jpeg(options:{quality:number}) { format="image/jpeg"; quality=options.quality; return this; },
    async toBuffer() {
      const options = crop ? { ...resize, trim: {mode:"area", ...crop} } : resize;
      return Buffer.from(await convert(options,{format,quality}));
    },
    async stats() {
      const data = await convert({width:96,height:96,fit:"scale-down"},{format:"image/png"});
      const input = png.decode(data);
      if (input.width > 96 || input.height > 96) throw Error("Invalid thumbnail");
      const pixels = new Uint8Array(png.toRGBA8(input)[0]);
      const count = pixels.length/4, bins = new Uint32Array(256);
      let alpha=0, gradient=0;
      for(let i=0;i<pixels.length;i+=4) {
        const gray=(pixels[i]*77+pixels[i+1]*150+pixels[i+2]*29)>>8;
        bins[gray]++; alpha+=pixels[i+3];
        pixels[i]=gray;
        if ((i/4)%input.width) gradient+=Math.abs(gray-pixels[i-4]);
        if (i>=input.width*4) gradient+=Math.abs(gray-pixels[i-input.width*4]);
      }
      let entropy=0;
      for(const n of bins) if(n) entropy-=n/count*Math.log2(n/count);
      return {entropy,sharpness:gradient/(2*count),channels:[{mean:alpha/count}]};
    },
  };
}
