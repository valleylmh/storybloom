import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

// The generic asset copier excludes ZIPs. Publish only the downloads linked
// from the public pages, assembling gift packs from the checked-in artwork.
export function packagePublicDownloads(out) {
  const downloads = join(out, "downloads");
  mkdirSync(downloads, { recursive: true });
  const skill = "storybloom-1.4.0.zip";
  copyFileSync(join("public", "downloads", skill), join(downloads, skill));

  for (const slug of ["summer-pocket", "joy-day", "birthday-star"]) {
    const cwd = resolve("public", "gift-books", slug);
    const files = ["cover.png", ...Array.from({ length: 5 }, (_, i) => `spread-${i + 1}.png`)];
    if (existsSync(join(cwd, "readme.txt"))) files.push("readme.txt");
    const target = resolve(out, "gift-books", slug);
    mkdirSync(target, { recursive: true });
    const archive = join(target, `${slug}-artwork.zip`);
    if (existsSync(archive)) throw Error("Use an empty staging directory for gift packages");
    execFileSync("zip", ["-Xq", archive, ...files], { cwd });
  }
}
