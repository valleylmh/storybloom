import {browser,ffmpeg,templates} from './check-env.mjs'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {readFile,realpath,mkdir,mkdtemp,rename,rm} from 'node:fs/promises'

const MODES = new Set(['zh','en','zh-en','none'])

function parseArgs(argv) {
  let folder = '', lang = '', outName = 'book.mp4'
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--lang') lang = argv[++i] || ''
    else if (arg.startsWith('--lang=')) lang = arg.slice(7)
    else if (arg === '--out') outName = argv[++i] || ''
    else if (arg.startsWith('--out=')) outName = arg.slice(6)
    else if (!arg.startsWith('-') && !folder) folder = arg
    else throw Error('Usage: node video.mjs <book-directory> [--lang zh|en|zh-en|none] [--out book.mp4]')
  }
  if (!folder) throw Error('Usage: node video.mjs <book-directory> [--lang zh|en|zh-en|none] [--out book.mp4]')
  if (lang && !MODES.has(lang)) throw Error('Invalid --lang. Expected zh, en, zh-en, or none.')
  if (!/^[a-zA-Z0-9._-]+\.mp4$/i.test(outName)) throw Error('Invalid --out filename. Use a flat .mp4 name such as book.mp4.')
  return {folder,lang,outName}
}

function defaultMode(parsed) {
  const entries = [parsed,...(parsed.pages || [])]
  if (entries.some(p => typeof p?.audio?.zh === 'string' && p.audio.zh.trim())) return 'zh'
  if (entries.some(p => typeof p?.audio?.en === 'string' && p.audio.en.trim())) return 'en'
  return 'none'
}

async function resolveAudioFile(root, allowed, relPath) {
  if (!allowed.has(relPath) || !/^audio\/[^/\\:]+\.(mp3|m4a|wav)$/i.test(relPath)) {
    throw Error('Invalid audio clip path: ' + relPath)
  }
  const target = await realpath(join(root, relPath))
  if (dirname(target) !== join(root, 'audio')) throw Error('Audio path outside audio/: ' + relPath)
  return target
}

async function exportVideo(argv) {
  const {folder, lang: requestedLang, outName} = parseArgs(argv)
  if (!browser) throw Error('Set STORYBLOOM_BROWSER or open ' + join(templates,'export.html'))
  if (!ffmpeg) throw Error('FFmpeg is required for CLI MP4 export. Install ffmpeg (or set STORYBLOOM_FFMPEG), or open ' + join(templates,'export.html') + ' to record video in a browser.')
  const root = await realpath(folder)
  const book = await readFile(join(root,'book.json'))
  const parsed = JSON.parse(book)
  const mode = requestedLang || defaultMode(parsed)
  const allowed = new Set([parsed,...(parsed.pages || [])].flatMap(p=>[p?.image,p?.audio?.zh,p?.audio?.en]))
  const outDir = resolve(root,'exports')
  await mkdir(outDir,{recursive:true})
  if (await realpath(outDir) !== outDir) throw Error('Expected a local exports directory')

  const stage = await mkdtemp(join(outDir,'.video-'))
  const stagedFile = join(stage, outName)
  const profile = await mkdtemp(join(tmpdir(),'storybloom-video-'))
  const prefix = '/'+randomUUID()+'/'

  let child, encoder, encoderDone, timer
  let ffmpegStderr = ''
  let finish, fail
  let settled = false
  const resolveDone = () => { if (!settled) { settled = true; finish() } }
  const rejectDone = error => { if (!settled) { settled = true; fail(error) } }
  const completed = new Promise((res,rej)=>{finish=res;fail=rej})

  async function startEncoder(plan) {
    const fps = Number(plan.fps) || 24
    const totalFrames = Number(plan.totalFrames) || 0
    if (totalFrames < 1) throw Error('Empty video timeline')
    const totalSeconds = (totalFrames / fps).toFixed(3)
    const clips = Array.isArray(plan.clips) ? plan.clips : []
    const audioFiles = []
    for (const clip of clips) {
      audioFiles.push({
        file: await resolveAudioFile(root, allowed, clip.path),
        startMs: Math.max(0, Math.round(Number(clip.startMs) || 0)),
      })
    }

    const args = ['-y','-loglevel','error','-f','image2pipe','-vcodec','mjpeg','-framerate',String(fps),'-i','pipe:0']
    for (const item of audioFiles) args.push('-i', item.file)

    if (audioFiles.length > 0) {
      const chains = audioFiles.map((item, idx) =>
        `[${idx + 1}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${item.startMs}:all=1[a${idx}]`)
      if (audioFiles.length === 1) {
        chains.push(`[a0]apad,atrim=0:${totalSeconds}[aout]`)
      } else {
        const labels = audioFiles.map((_, idx) => `[a${idx}]`).join('')
        chains.push(`${labels}amix=inputs=${audioFiles.length}:duration=longest:dropout_transition=0:normalize=0,apad,atrim=0:${totalSeconds}[aout]`)
      }
      args.push('-filter_complex', chains.join(';'), '-map', '0:v:0', '-map', '[aout]')
    } else {
      args.push('-map', '0:v:0', '-an')
    }

    args.push(
      '-vf','scale=out_range=tv,format=yuv420p',
      '-c:v','libx264','-preset','medium','-crf','20','-pix_fmt','yuv420p',
      '-r',String(fps),'-movflags','+faststart',
    )
    if (audioFiles.length > 0) args.push('-c:a','aac','-b:a','192k')
    args.push(stagedFile)

    encoder = spawn(ffmpeg, args, {stdio:['pipe','ignore','pipe']})
    encoder.stderr.on('data', chunk => { ffmpegStderr += chunk.toString() })
    encoder.on('error', rejectDone)
    encoderDone = new Promise((res, rej) => {
      encoder.once('close', code => {
        if (code === 0) res()
        else rej(Error('FFmpeg exited with code ' + code + (ffmpegStderr.trim() ? ': ' + ffmpegStderr.trim() : '')))
      })
    })
  }

  async function writeFrame(buffer, repeat) {
    if (!encoder?.stdin) throw Error('Video encoder not initialized')
    for (let i = 0; i < repeat; i++) {
      if (!encoder.stdin.write(buffer)) await once(encoder.stdin, 'drain')
    }
  }

  const server = createServer(async (req,res)=>{
    const reject = () => res.writeHead(404).end()
    try {
      if (!req.url.startsWith(prefix)) return reject()
      const urlObj = new URL(req.url, 'http://127.0.0.1')
      const path = decodeURIComponent(urlObj.pathname.slice(prefix.length))
      if (req.method === 'POST') {
        if (req.headers.origin !== 'http://127.0.0.1:'+server.address().port) return reject()
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const data = Buffer.concat(chunks)
        if (path === 'error') {
          rejectDone(Error(data.toString()))
        } else if (path === 'video-plan') {
          await startEncoder(JSON.parse(data.toString('utf8')))
        } else if (path === 'video-frame') {
          const repeat = Math.max(1, Math.min(600, Number(urlObj.searchParams.get('repeat')) || 1))
          await writeFrame(data, repeat)
        } else if (path === 'video-done') {
          if (!encoder?.stdin) throw Error('Missing video frames')
          encoder.stdin.end()
          await encoderDone
          resolveDone()
        } else {
          return reject()
        }
        return res.end('ok')
      }
      if (path === 'book.json') return res.writeHead(200,{'Content-Type':'application/json'}).end(book)
      if (['export.html','reader.js','export.js'].includes(path)) {
        const bytes = await readFile(join(templates,path))
        return res.writeHead(200,{'Content-Type':path.endsWith('.js')?'text/javascript':'text/html; charset=utf-8'}).end(bytes)
      }
      const audio = /^audio\/[^/\\:]+\.(mp3|m4a|wav)$/i.test(path)
      if (allowed.has(path) && (audio || /^images\/[^/\\:]+\.(png|jpe?g|webp)$/i.test(path))) {
        const target = await realpath(join(root,path))
        if (dirname(target) === join(root,audio ? 'audio' : 'images')) {
          const bytes = await readFile(target)
          return res.writeHead(200,{'Content-Type':'application/octet-stream'}).end(bytes)
        }
      }
      reject()
    } catch (error) {
      if (error.code !== 'ENOENT' || !req.url.includes('/images/') && !req.url.includes('/audio/')) rejectDone(error)
      reject()
    }
  })

  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const url = 'http://127.0.0.1:'+server.address().port+prefix+'export.html?video&lang='+encodeURIComponent(mode)
    child = spawn(browser,['--headless','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,url],{stdio:'ignore'})
    child.on('error',rejectDone)
    child.once('exit',code=>{ if (!settled) rejectDone(Error('Browser exited: '+code)) })
    timer = setTimeout(()=>rejectDone(Error('Video export timed out')),300000)
    await completed
    const finalPath = join(outDir, outName)
    await rename(stagedFile, finalPath)
    console.log(finalPath)
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (encoder?.pid && encoder.exitCode === null && !encoder.signalCode) {
      try { encoder.stdin.destroy() } catch {}
      encoder.kill()
    }
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const exit = once(child,'exit')
      child.kill()
      await exit
    }
    await rm(stage,{recursive:true,force:true})
    await rm(profile,{recursive:true,force:true,maxRetries:4})
  }
}

exportVideo(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
