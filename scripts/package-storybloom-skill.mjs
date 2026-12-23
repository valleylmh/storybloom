import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'

const stage = mkdtempSync(join(tmpdir(),'storybloom-pack-'))
const files = ['SKILL.md','references/install.md','references/story.md','examples/book.json',
  'scripts/check-env.mjs','scripts/narrate.mjs','scripts/export.mjs','scripts/video.mjs','templates/export.html','templates/export.js']
const read = path => readFileSync(path,'utf8')
function bundle(entry,name) {
  execFileSync(resolve('node_modules/.bin/esbuild'),[entry,'--bundle','--minify','--jsx=automatic',
    '--define:process.env.NODE_ENV="production"','--external:/fonts/*','--global-name='+name,
    '--outfile='+join(stage,name+'.js')])
  return read(join(stage,name+'.js'))
}
try {
  for (const file of files) {
    const target = join(stage,'storybloom',file)
    mkdirSync(dirname(target),{recursive:true})
    copyFileSync(join('skills/storybloom',file),target)
  }
  const engine = bundle('src/skill/offline.ts','StoryBloom')
  const script = bundle('src/skill/reader.tsx','Reader')
  const css = read(join(stage,'Reader.css')).replace(/@font-face\{[^}]*\}/g,'')
  const fonts = {}
  for (const [family,file] of Object.entries({SBKuaiLe:'zcoolkuaile',SBXiaoWei:'zcoolxiaowei',SBMaShan:'mashanzheng'})) {
    const base = 'public/fonts/edition/'+file
    const data = readFileSync(base+'.woff2','base64')
    fonts[family] = {
      css:'@font-face{font-family:'+family+';src:url(data:font/woff2;base64,'+data+') format("woff2")}',
      license:read(base+'-OFL.txt'),
    }
  }
  const license = ['LICENSE',...['pdf-lib/LICENSE.md','react/LICENSE','react-dom/LICENSE','@phosphor-icons/react/LICENSE']
    .map(file=>'node_modules/'+file)].map(read).join('\n')
  writeFileSync(join(stage,'storybloom/NOTICES.txt'),license+'\n'+Object.values(fonts).map(f=>f.license).join('\n'))
  const assets = {css,script,fonts,license}
  writeFileSync(join(stage,'storybloom/templates/reader.js'),engine+'\nconst assets = '+JSON.stringify(assets)+';\n')
  const archive = 'storybloom-1.4.0.zip'
  execFileSync('zip',['-Xqr',archive,'storybloom'],{cwd:stage})
  mkdirSync('public/downloads',{recursive:true})
  copyFileSync(join(stage,archive),resolve('public/downloads',archive))
} finally {rmSync(stage,{recursive:true,force:true})}
