import { packagePublicDownloads } from "../public-downloads.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const out = fileURLToPath(new URL("./dist/",import.meta.url));
const app = ".next/server/app";
const origin = process.env.NEXT_PUBLIC_APP_URL;
const media = process.env.NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL;
for (const value of [origin, media]) {
  if (!value || !value.startsWith("https://") || new URL(value).origin !== value) {
    throw Error("Set NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL to HTTPS origins without trailing slashes");
  }
}
if (origin === media) throw Error("The Worker and storage must have distinct origins");
if (!fs.readFileSync(app+"/index.html","utf8").includes(origin)) throw Error("Missing public production URL");
const pages = new Set();
const copy=(from,to)=>fs.cpSync(from,path.join(out,to),{recursive:true,filter:p=>!p.endsWith(".map") && !p.endsWith(".zip") && !p.endsWith(".DS_Store")});
if(fs.existsSync(out)) throw Error("Use a clean staging directory for the public artifact");
for(const file of fs.readdirSync(app,{recursive:true})) {
 if (!/^(index|en|(?:en\/)?(?:library(?:\/.*)?|about|skill)|install|child-family-data|privacy|gifts(?:\/.*)?)\.html$/.test(file)) continue;
 const name=file.slice(0,-5),route=name==="index"?"/":"/"+name;
 for(const ext of [".html",".rsc"])copy(app+"/"+name+ext,"__reading/"+name+ext);
 pages.add(route);
}
for(const name of ["custom","login","auth/callback","me","me/books","me/read","me/settings","me/characters","growth","family"]){
  for(const ext of [".html",".rsc"])copy(app+"/"+name+ext,"__reading/"+name+ext);
}
for(const part of ["api/library/catalog","api/library/reading-catalog","manifest.webmanifest","robots.txt","llms.txt","llms-full.txt","sitemap.xml"]){
 const file=app+"/"+part+".body";
 if(!fs.existsSync(file))throw Error("Missing "+file);
 copy(file,part);
}
const sitemap=fs.readFileSync(app+"/sitemap.xml.body","utf8").replace(/<url>[\s\S]*?<\/url>/g,block=>{
 const url=new URL(block.match(/<loc>([^<]+)<\/loc>/)[1]);
 if(url.origin!==origin)throw Error("Unexpected canonical");
 return pages.has(url.pathname)?block:"";
});
fs.writeFileSync(out+"sitemap.xml",sitemap);
fs.writeFileSync(out+"robots.txt",fs.readFileSync(app+"/robots.txt.body","utf8").replace(/^Sitemap: .*\/inspiration\/sitemap.xml.*$/gm,""));
copy(".next/static","_next/static");
for(const key of ["downloads","fonts","icons","social","gift-books","offline.html","sw.js","sample-books","characters"])copy("public/"+key,key);
if (fs.existsSync("public/support")) copy("public/support","support");
packagePublicDownloads(out);
const catalog=JSON.parse(fs.readFileSync(out+"api/library/catalog","utf8"));
const books=[...pages].filter(p=>/^\/library\/(?!topics\/)[^/]+\/[^/]+$/.test(p));
console.log({pages:pages.size,books:books.length,catalog:catalog.length,sitemap:(sitemap.match(/<loc>/g)||[]).length});
if (!catalog.length||books.length<catalog.length)throw Error("Missing books");

// Compile just the searchable public metadata, never all draft pages, into the Worker.
// Packaging runs in a separate process from Next. Use the same public image
// origin in recommendations and fail on inconsistent HTML/catalog builds.
process.env.NEXT_PUBLIC_STUDIO_WORKER = "1";
const { require: loadTS } = await import("tsx/cjs/api");
const { buildCatalogIndex, buildFeedbackIndex } = loadTS("../../src/lib/library/book-agent-index.ts", import.meta.url);
const index = buildCatalogIndex();
const englishTitles = new Map(catalog.map(book => [book.contentId, book.enTitle]));
const englishPaths = new Set();
for (const book of index) {
  if (englishTitles.get(book.contentId) !== book.englishTitle ||
      !pages.has(book.enHref) || englishPaths.has(book.enHref) ||
      !sitemap.includes("<loc>" + origin + book.enHref + "</loc>")) {
    throw Error("Invalid English catalog, page or sitemap entry: " + book.contentId + " " + book.enHref);
  }
  englishPaths.add(book.enHref);
}
console.log("Verified English book pages:", englishPaths.size);
const feedback = buildFeedbackIndex();
if (index.some(book => feedback[book.contentId]?.href !== book.href)) throw Error("Missing feedback book");
const ids = new Set(index.map(entry => entry.contentId));
if (!index.length || ids.size !== catalog.length || catalog.some(book => !ids.has(book.contentId))) {
  throw Error("Book Finder index does not match the published catalog");
}
fs.writeFileSync(new URL("./agent-index.generated.js",import.meta.url),
  "export function buildCatalogIndex(){return "+JSON.stringify(index)+"}\n" +
  "export function buildFeedbackIndex(){return "+JSON.stringify(feedback)+"}\n");

const { getLibraryAssetOrigin } = loadTS("../../src/lib/library-assets.ts", import.meta.url);
const imageOrigin = getLibraryAssetOrigin();
if (!imageOrigin || [catalog,index].some(list => list.some(book =>
  book.coverImage && !book.coverImage.startsWith(imageOrigin + "/library/")
))) throw Error("Rebuild with NEXT_PUBLIC_STUDIO_WORKER=1 and matching public R2 origin");
fs.writeFileSync(path.join(out, "_headers"), [
  "/_next/static/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "  X-Content-Type-Options: nosniff",
  "/fonts/*",
  "  Cache-Control: public, max-age=86400",
  "",
].join("\n"));
