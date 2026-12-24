import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const out = fileURLToPath(new URL("./dist/",import.meta.url));
const app = ".next/server/app";
if (fs.existsSync(out)) throw Error("Build the studio in a clean staging directory");
const copy=(from,to)=>fs.cpSync(from,path.join(out,to),{recursive:true,filter:p=>!p.endsWith(".map") && !p.endsWith(".zip") && !p.endsWith(".DS_Store")});
for(const name of ["index","en","login","auth/callback","me","me/books","me/read","me/settings","me/characters","growth","family"]){
  for(const ext of [".html",".rsc"])copy(app+"/"+name+ext,"__reading/"+name+ext);
}
copy(".next/static","_next/static");
for(const key of ["fonts","icons","social","characters","offline.html","sw.js","sample-books","support"])copy("public/"+key,key);
for(const name of ["api/library/catalog","api/library/reading-catalog","manifest.webmanifest"])copy(app+"/"+name+".body",name);

// Compile just the searchable public metadata, never all draft pages, into the Worker.
const { require: loadTS } = await import("tsx/cjs/api");
const { buildCatalogIndex } = loadTS("../../src/lib/library/book-agent-index.ts", import.meta.url);
const index = buildCatalogIndex();
const catalog = JSON.parse(fs.readFileSync(path.join(out,"api/library/catalog"),"utf8"));
const ids = new Set(index.map(entry => entry.contentId));
if (!index.length || ids.size !== catalog.length || catalog.some(book => !ids.has(book.contentId))) {
  throw Error("Book Finder index does not match the published catalog");
}
fs.writeFileSync(new URL("./agent-index.generated.js",import.meta.url),
  "export function buildCatalogIndex(){return "+JSON.stringify(index)+"}\n");
