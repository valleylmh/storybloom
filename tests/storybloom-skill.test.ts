import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { join } from "node:path";

import { toAlbum, makeReader, planSkillVideoTimeline } from "../src/skill/offline";
import { albumOpenings, getAlbumImage, normalizeEdition } from "../src/lib/story-edition";

const dir = "skills/storybloom";
const text = (name: string) => readFileSync(join(dir, name), "utf8");
const example = JSON.parse(text("examples/book.json"));
const validate = runInNewContext(
  text("templates/export.js").split("$('go').onclick")[0] + "\nvalidate",
  { location: { protocol: "file:" } },
);

describe("StoryBloom downloadable skill", () => {
  it("accepts the example and rejects duplicate ids and paths outside images", () => {
    validate(example);
    const copy = structuredClone(example);
    copy.pages[1].id = copy.pages[0].id;
    copy.pages[2].image = "images/../secret.png";
    expect(() => validate(copy)).toThrow(/duplicate id[\s\S]*Invalid image path/);
  });
  it("rejects missing bilingual copy and reports the page", () => {
    const copy = structuredClone(example);
    copy.pages[2].en = " ";
    expect(() => validate(copy)).toThrow(/#3 .*Missing text/);
  });
  it("retains title and page tracks and limits import to local audio", () => {
    const copy = structuredClone(example);
    copy.audio = {zh:"audio/title.mp3"};
    copy.pages[0].audio = {zh:"audio/1-zh.wav",en:"audio/1-en.m4a"};
    validate(copy);
    const album = toAlbum(copy);
    expect(album.tracks.slice(0,3)).toEqual([copy.audio,copy.pages[0].audio,{}]);
    expect(makeReader(album, "", "")).toContain("media-src data:");
    for (const path of ["audio/../bad.mp3","http://example.org/a.wav","audio/x.js"]) {
      copy.pages[0].audio.zh = path;
      expect(() => validate(copy)).toThrow(/Invalid audio path/);
    }
  });
  it("escapes story text in the standalone script", () => {
    const html = makeReader(toAlbum({ ...example, zh: "</script><script>alert(1)</script>" }), "", "");
    expect(html.match(/<\/script>/gi)).toHaveLength(2);
    expect(html).not.toContain("<script>alert");
  });
  it("uses workbench defaults, cover and back cover in order", () => {
    const album = toAlbum(example);
    expect(album.edition).toEqual(normalizeEdition(undefined, "", 8));
    expect(albumOpenings(album.edition)).toEqual(Array.from({length:10}, (_,i)=>[i]));
    expect(getAlbumImage(album, 0)).toBe(example.pages[0].image);
    expect(getAlbumImage(album, 9)).toBeUndefined();
    expect(() => toAlbum({...example,pages:Array(21).fill(example.pages[0])})).toThrow();
  });
  it("keeps custom boards, adjacent single leaves and dedication", () => {
    const album = toAlbum({...example,image:"images/cover.png",edition:{
      spans:[1,1],theme:"ocean",dedication:"一路顺风",fonts:["brush"],
    }});
    expect(getAlbumImage(album,0)).toBe("images/cover.png");
    expect(getAlbumImage(album,1)).toBe(example.pages[0].image);
    expect(albumOpenings(album.edition)[1]).toEqual([1,2]);
    expect(album.edition.dedication).toBe("一路顺风");
    expect(album.edition.fonts[0]).toBe("brush");
  });
  it("plans agent speech before system fallback and preserves supplied tracks", () => {
    const root = mkdtempSync(join(tmpdir(), "storybloom-voice-"));
    const file = join(root,"book.json");
    const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath,
      [join(dir,"scripts/narrate.mjs"),root,...args],{encoding:"utf8",stdio:"pipe"}));
    try {
      const old = "audio/local-0-zh-aaaaaaaaaaaaaaaa.mp3";
      const input = {...example,audio:{zh:old,en:"audio/family.mp3"},pages:[example.pages[0]]};
      writeFileSync(file,JSON.stringify(input));
      const {jobs} = run();
      expect(jobs.map((j: {lang:string})=>j.lang)).toEqual(["zh","zh","en"]);
      expect(JSON.parse(readFileSync(file,"utf8"))).toEqual(input);
      expect(() => run("--apply")).toThrow(/Missing agent audio/);
      expect(JSON.parse(readFileSync(file,"utf8"))).toEqual(input);
      for (const job of jobs) writeFileSync(join(root,job.output),"mock voice");
      expect(run("--apply","--system","zh,en")).toEqual({agent:3,system:0,device:0});
      const saved = JSON.parse(readFileSync(file,"utf8"));
      expect(saved.audio).toEqual({zh:jobs[0].output,en:"audio/family.mp3"});
      expect(run().jobs).toHaveLength(0);
      saved.pages[0].zh = "改一句话";
      writeFileSync(file,JSON.stringify(saved));
      expect(run().jobs).toEqual([expect.objectContaining({id:1,lang:"zh",text:"改一句话"})]);
    } finally { rmSync(root,{recursive:true,force:true}); }
  });
  it("plans flipbook video timelines across zh, en, zh-en and silent modes", () => {
    const edition = normalizeEdition(undefined, "", 2);
    const durations = [{ zh: 1.5, en: 1.2 }, { zh: 3.1, en: 2.8 }, { zh: 2.4, en: 2.0 }];
    const zhPlan = planSkillVideoTimeline({ edition, narrationMode: "zh", trackDurations: durations });
    expect(zhPlan.width).toBe(1280);
    expect(zhPlan.height).toBe(720);
    expect(zhPlan.fps).toBe(24);
    expect(zhPlan.openings).toHaveLength(4);
    expect(zhPlan.audioClips.map((c) => `${c.page}:${c.lang}`)).toEqual(["0:zh", "1:zh", "2:zh"]);
    expect(zhPlan.openings[1].sweepClips).toHaveLength(1);
    expect(zhPlan.openings[1].sweepClips[0].lang).toBe("zh");

    const biPlan = planSkillVideoTimeline({ edition, narrationMode: "zh-en", trackDurations: durations });
    expect(biPlan.audioClips.map((c) => `${c.page}:${c.lang}`)).toEqual(["0:zh", "0:en", "1:zh", "1:en", "2:zh", "2:en"]);
    expect(biPlan.openings[1].sweepClips.map((c) => c.lang)).toEqual(["zh", "en"]);
    expect(biPlan.openings[1].sweepClips[1].startFrame).toBeGreaterThan(biPlan.openings[1].sweepClips[0].startFrame);
    expect(biPlan.totalFrames).toBeGreaterThan(zhPlan.totalFrames);

    const silentPlan = planSkillVideoTimeline({ edition, narrationMode: "none", trackDurations: durations });
    expect(silentPlan.audioClips).toHaveLength(0);
    expect(silentPlan.openings.every((o) => o.sweepClips.length === 0)).toBe(true);
    expect(silentPlan.totalFrames).toBeGreaterThan(0);
  });
  it("ships matching sources and an offline workbench bundle", () => {
    const zip = "public/downloads/storybloom-1.4.0.zip";
    const entries = execFileSync("unzip", ["-Z1",zip],{encoding:"utf8"}).trim().split("\n").filter(x=>!x.endsWith("/"));
    const files = ["SKILL.md", ...["scripts","references","templates","examples"].flatMap(d=>readdirSync(join(dir,d)).map(f=>d+"/"+f))];
    expect(entries.sort()).toEqual([...files, "NOTICES.txt", "templates/reader.js"].map(f=>"storybloom/"+f).sort());
    for(const file of files) {
      expect(execFileSync("unzip",["-p",zip,"storybloom/"+file]).equals(readFileSync(join(dir,file)))).toBe(true);
    }
    const bundle = execFileSync("unzip",["-p",zip,"storybloom/templates/reader.js"], {encoding:"utf8",maxBuffer:16*1024*1024});
    expect(bundle.includes("renderAlbumPdf")).toBe(true);
    expect(bundle.includes("createSkillVideoRenderer")).toBe(true);
    expect(bundle.includes("planSkillVideoTimeline")).toBe(true);
    expect(bundle.includes("/fonts/edition/")).toBe(false);
  });
});
