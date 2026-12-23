import {existsSync,realpathSync} from 'node:fs'
import {join,delimiter} from 'node:path'
import {fileURLToPath} from 'node:url'
const binaries = ['google-chrome','chromium','chromium-browser','microsoft-edge','chrome.exe','msedge.exe']
const pathDirs = (process.env.PATH || '').split(delimiter).filter(Boolean)
export const browser = [
  process.env.STORYBLOOM_BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ...['ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'].flatMap(key =>
    process.env[key] ? ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(p=>join(process.env[key],p)) : []),
  ...pathDirs.flatMap(dir=>binaries.map(bin=>join(dir,bin)))
].find(p=>p && existsSync(p))
export const ffmpeg = [
  process.env.STORYBLOOM_FFMPEG,
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
  ...pathDirs.flatMap(dir=>['ffmpeg','ffmpeg.exe'].map(bin=>join(dir,bin)))
].find(p=>p && existsSync(p))
export const templates = fileURLToPath(new URL('../templates/',import.meta.url))
const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
if (isMain) {
  console.log('Node',process.version,'Browser:',browser || 'missing','FFmpeg:',ffmpeg || 'missing (for MP4 video)','Manual:',join(templates,'export.html'))
  console.log('Narration: check native agent TTS for zh and en first. Run narrate.mjs <book folder> for speech jobs.')
  if (!browser || !existsSync(join(templates,'reader.js'))) process.exitCode = 1
}
