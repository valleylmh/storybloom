import {browser,templates} from './check-env.mjs'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {readFile,realpath,mkdir,mkdtemp,rename,rm,writeFile} from 'node:fs/promises'

async function exportBook(folder) {
  if (!folder) throw Error('Usage: node export.mjs <book-directory>')
  if (!browser) throw Error('Set STORYBLOOM_BROWSER or open '+join(templates,'export.html'))
  const root = await realpath(folder)
  const book = await readFile(join(root,'book.json'))
  const parsed = JSON.parse(book)
  const allowed = new Set([parsed,...(parsed.pages || [])].flatMap(p=>[p?.image,p?.audio?.zh,p?.audio?.en]))
  const prefix = '/'+randomUUID()+'/'
  const outputs = new Map()
  const profile = await mkdtemp(join(tmpdir(),'storybloom-'))
  let child,timer
  let finish,fail
  const completed = new Promise((res,rej)=>{finish=res;fail=rej})
  const server = createServer(async (req,res)=>{
    const reject = () => res.writeHead(404).end()
    try {
      if (!req.url.startsWith(prefix)) return reject()
      const path = decodeURIComponent(req.url.slice(prefix.length).split('?')[0])
      if (req.method === 'POST') {
        if (req.headers.origin !== 'http://127.0.0.1:'+server.address().port) return reject()
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const data = Buffer.concat(chunks)
        if (path === 'error') fail(Error(data.toString()))
        else if (path === 'done' && outputs.size === 2) finish()
        else if (['reader.html','book.pdf'].includes(path)) outputs.set(path,data)
        else return reject()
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
      if (error.code !== 'ENOENT' || !req.url.includes('/images/') && !req.url.includes('/audio/')) fail(error)
      reject()
    }
  })
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const url = 'http://127.0.0.1:'+server.address().port+prefix+'export.html?auto'
    child = spawn(browser,['--headless','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+profile,url],{stdio:'ignore'})
    child.on('error',fail)
    child.once('exit',code=>fail(Error('Browser exited: '+code)))
    timer = setTimeout(()=>fail(Error('Export timed out')),180000)
    await completed
    const out = resolve(root,'exports')
    await mkdir(out,{recursive:true})
    if (await realpath(out) !== out) throw Error('Expected a local exports directory')
    const stage = await mkdtemp(join(out,'.staging-'))
    try {
      for (const [name,bytes] of outputs) await writeFile(join(stage,name),bytes)
      for (const name of outputs.keys()) await rename(join(stage,name),join(out,name))
    } finally { await rm(stage,{recursive:true,force:true}) }
    console.log(out)
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const exit = once(child,'exit')
      child.kill()
      await exit
    }
    await rm(profile,{recursive:true,force:true,maxRetries:4})
  }
}
exportBook(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1})
