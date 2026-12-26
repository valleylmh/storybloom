import { packagePublicDownloads } from "../public-downloads.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const out = fileURLToPath(new URL("./dist/",import.meta.url));
const app = ".next/server/app";
const origin = new URL(process.env.NEXT_PUBLIC_APP_URL).origin;
if (!fs.readFileSync(app+"/index.html","utf8").includes("故事创作和账号服务暂时维护中")) throw Error("Build with NEXT_PUBLIC_READING_ONLY=1");
const pages = new Set();
const copy=(from,to)=>fs.cpSync(from,path.join(out,to),{recursive:true,filter:p=>!p.endsWith(".map") && !p.endsWith(".zip") && !p.endsWith(".DS_Store")});
if(fs.existsSync(out)) throw Error("Use a clean staging directory for the public artifact");
for(const file of fs.readdirSync(app,{recursive:true})) {
 if (!/^(index|en|(?:en\/)?(?:library(?:\/.*)?|about|skill)|install|child-family-data|privacy|gifts(?:\/.*)?)\.html$/.test(file)) continue;
 const name=file.slice(0,-5),route=name==="index"?"/":"/"+name;
 for(const ext of [".html",".rsc"])copy(app+"/"+name+ext,"__reading/"+name+ext);
 pages.add(route);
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
for(const key of ["downloads","fonts","icons","social","gift-books","offline.html","sw.js","support","sample-books","characters"])copy("public/"+key,key);
packagePublicDownloads(out);
const catalog=JSON.parse(fs.readFileSync(out+"api/library/catalog","utf8"));
const books=[...pages].filter(p=>/^\/library\/(?!topics\/)[^/]+\/[^/]+$/.test(p));
console.log({pages:pages.size,books:books.length,catalog:catalog.length,sitemap:(sitemap.match(/<loc>/g)||[]).length});
if (!catalog.length||books.length<catalog.length)throw Error("Missing books");
