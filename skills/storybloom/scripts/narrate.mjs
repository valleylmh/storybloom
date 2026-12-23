// Native speech tools belong to the host agent. Plan their calls before
// allowing an explicit per-language fallback to macOS speech.
import {execFileSync} from 'node:child_process'
import {readFile, writeFile, rename, mkdir, mkdtemp, rm, realpath, lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

const digest = (...values) => createHash('sha256').update(values.join('|')).digest('hex').slice(0,16)
const voices = {zh:process.env.STORYBLOOM_ZH_VOICE || 'Tingting', en:process.env.STORYBLOOM_EN_VOICE || 'Samantha'}
const languages = ['zh','en']

async function available(path) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat && (!stat.isFile() || !stat.size)) throw Error('Invalid recording: '+path)
  return !!stat
}

async function systemTrack(job, root, tmp) {
  const {id,lang,text} = job
  const rate = lang === 'zh' ? '158' : '143'
  const name = 'audio/local-'+id+'-'+lang+'-'+digest(voices[lang],rate,text)+'.mp3'
  const target = join(root,name)
  if (await available(target)) return name
  if (process.platform !== 'darwin') return null
  if (text.includes('[[')) throw Error('Unsupported speech markup on page '+id)
  const wav = join(tmp,'speech.aiff')
  const mp3 = join(tmp,'speech.mp3')
  await writeFile(join(tmp,'text.txt'),text)
  try {
    execFileSync('say',['-v',voices[lang],'-r',rate,'-o',wav,'-f',join(tmp,'text.txt')])
    execFileSync('ffmpeg',['-y','-loglevel','error','-i',wav,'-af','apad=pad_dur=0.35','-ac','1','-b:a','96k',mp3])
    if (!await available(mp3)) throw Error('Missing system recording')
  } catch (error) {
    console.warn('System synthesis unavailable for '+lang+'; using device speech:',error.message)
    return null
  }
  await rename(mp3,target)
  return name
}

async function narrate(folder, action, flag, fallback) {
  const system = fallback?.split(',') ?? []
  if (!folder || (action && action !== '--apply') || (flag && (flag !== '--system' || !fallback)) ||
      system.some(lang=>!languages.includes(lang))) {
    throw Error('Usage: node narrate.mjs <book folder> [--apply [--system zh,en]]')
  }
  const root = await realpath(folder)
  const bookFile = join(root,'book.json')
  const original = await readFile(bookFile,'utf8')
  const book = JSON.parse(original)
  const dir = join(root,'audio')
  await mkdir(dir,{recursive:true})
  if (await realpath(dir) !== dir) throw Error('Expected a local audio folder')
  const jobs = [], pending = [], ids = new Set()
  for (const [i,page] of [book,...book.pages].entries()) {
    const id = i ? page.id : 0
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id)) throw Error('Invalid page id')
    ids.add(id)
    for (const lang of languages) {
      const existing = page.audio?.[lang]
      // Keep supplied recordings. Only manage names created by this script.
      if (existing && !/^audio\/(local|agent)-\d+-(zh|en)-[a-f0-9]{16}\.(mp3|wav|m4a)$/.test(existing)) continue
      const text = page[lang].trim().replace(/\n+/g,' ')
      if (!text) throw Error('Missing text on page '+id)
      const stem = 'audio/agent-'+id+'-'+lang+'-'+digest(text)
      const job = {id,lang,text,output:stem+'.mp3'}
      let track
      for (const ext of ['mp3','wav','m4a']) {
        if (await available(join(root,stem+'.'+ext))) {
          track = stem+'.'+ext
          break
        }
      }
      if (!track) jobs.push(job)
      pending.push({page,job,track})
    }
  }
  if (!action) {
    console.log(JSON.stringify({instruction:'Use the agent speech tool for these jobs, then run --apply. Use --system only for unsupported languages.',jobs},null,2))
    return
  }

  const tmp = await mkdtemp(join(root,'.voice-'))
  try {
    const report = {agent:0,system:0,device:0}
    for (const {page,job,track} of pending) {
      const {lang} = job
      if (track) {
        page.audio ??= {}
        page.audio[lang] = track
        report.agent++
      } else if (system.includes(lang)) {
        const local = await systemTrack(job,root,tmp)
        if (local) {
          page.audio ??= {}
          page.audio[lang] = local
          report.system++
        } else {
          if (page.audio) delete page.audio[lang]
          report.device++
        }
      } else {
        throw Error('Missing agent audio: '+job.output+' — finish the speech jobs before applying.')
      }
    }
    if (await readFile(bookFile,'utf8') !== original) throw Error('book.json changed. Run again.')
    await writeFile(join(tmp,'book.json'),JSON.stringify(book,null,2)+'\n')
    await rename(join(tmp,'book.json'),bookFile)
    console.log(JSON.stringify(report))
  } finally { await rm(tmp,{recursive:true,force:true}) }
}
narrate(...process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
