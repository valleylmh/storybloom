// A repository can use an external URL without storing a binary in Git.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const path = process.env.STORYBLOOM_SUPPORT_QR_URL;
if (!path || path.startsWith("https://")) process.exit(0);
if (!/^\/support\/[a-zA-Z0-9_-]+\.png$/.test(path)) throw Error("Invalid support image path");
const bytes = Buffer.from([1,2,3].map(i=>process.env["SUPPORT_IMAGE_PART_"+i] || "").join(""),"base64");
if (bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" ||
    createHash("sha256").update(bytes).digest("hex") !== process.env.SUPPORT_IMAGE_SHA256) {
  throw Error("Support image integrity check failed");
}
mkdirSync("public/support",{recursive:true});
writeFileSync("public"+path,bytes);
