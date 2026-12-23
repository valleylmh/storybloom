const $ = id => document.getElementById(id)
const statusText = message => $('status').textContent = message
const search = location.search || ''
const isLoopback = location.protocol === 'http:' && location.hostname === '127.0.0.1'
const auto = isLoopback && search === '?auto'
const autoVideo = isLoopback && /^\?video(&|$)/.test(search)
const videoLangParam = (search.match(/[?&]lang=([^&]+)/) || [])[1] || ''

function validate(book) {
  if (!Array.isArray(book?.pages) || !book.pages.length) throw Error('缺少内页 / Missing pages')
  const ids = new Set()
  const issues = []
  ;[book, ...book.pages].forEach((page,i) => {
    if (!page || (i && (!Number.isSafeInteger(page.id) || page.id < 1 || ids.has(page.id)))) {
      issues.push('#'+i+' 页码无效或重复 / Invalid or duplicate id')
      return
    }
    ids.add(page.id)
    for (const key of ['zh','en']) {
      const path = page.audio?.[key]
      if (path !== undefined && (typeof path !== 'string' || !/^audio\/[^/\\:]+\.(mp3|m4a|wav)$/i.test(path))) {
        issues.push('#'+i+' 音频路径无效 / Invalid audio path')
      }
    }
    if (![page.zh,page.en].every(t => typeof t === 'string' && t.trim())) issues.push('#'+i+' 缺少双语文字 / Missing text')
    if (typeof page.image !== 'string' || !/^images\/[^/\\:]+\.(png|webp|jpe?g)$/i.test(page.image)) issues.push('#'+i+' 图片路径无效 / Invalid image path')
  })
  if (issues.length) throw Error(issues.join('\n'))
}
async function illustration(blob) {
  // Keep original pixels. Only local raster files may enter the portable book.
  const bytes = new Uint8Array(await blob.slice(0,12).arrayBuffer())
  const signature = String.fromCharCode(...bytes)
  const type = signature.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : signature.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : signature.startsWith('RIFF') && signature.slice(8) === 'WEBP' ? 'image/webp' : null
  if (!type) throw Error('图片损坏 / Invalid image')
  const image = new Image()
  image.src = await new Promise((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob.slice(0,blob.size,type))
  })
  await image.decode()
  return image.src
}
async function loadAudio(path,getFile) {
  const file = await getFile(path)
  if (!file?.size) throw Error('缺少朗读文件 / Missing '+path)
  const type = {mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav'}[path.split('.').pop().toLowerCase()]
  const typedBlob = file.slice(0,file.size,type)
  const url = await new Promise((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(typedBlob)
  })
  const duration = await new Promise((resolve,reject) => {
    const check = new Audio()
    check.preload = 'metadata'
    check.onloadedmetadata = () => resolve(Number.isFinite(check.duration) && check.duration > 0 ? check.duration : 0)
    check.onerror = () => reject(Error('无法播放 / Invalid audio '+path))
    check.src = url
  })
  return {url, duration, blob: typedBlob}
}
async function prepareBook(book,getFile) {
  validate(book)
  const issues = [], pages = [], art = new Map(), trackDurations = [], trackPaths = [], trackBlobs = []
  for (const [i,page] of [book,...book.pages].entries()) {
    statusText('检查插图 / Checking '+i+' / '+book.pages.length)
    try {
      if (!art.has(page.image)) {
        const blob = await getFile(page.image)
        if (!blob) throw Error('缺图 / Missing '+page.image)
        art.set(page.image,await illustration(blob))
      }
      const audio = {}, durations = {}, paths = {}, blobs = {}
      for (const lang of ['zh','en']) {
        if (page.audio?.[lang]) {
          const loaded = await loadAudio(page.audio[lang],getFile)
          audio[lang] = loaded.url
          durations[lang] = loaded.duration
          paths[lang] = page.audio[lang]
          blobs[lang] = loaded.blob
        }
      }
      pages.push({...page,image:art.get(page.image),audio})
      trackDurations.push(durations)
      trackPaths.push(paths)
      trackBlobs.push(blobs)
    } catch (e) {issues.push('#'+i+' '+e.message)}
  }
  if (issues.length) throw Error(issues.join('\n'))
  const cover = pages.shift()
  const album = StoryBloom.toAlbum({...cover,pages})
  const faces = new Set(album.edition.fonts)
  for (const pair of album.edition.captions) {
    faces.add(pair.zh.font)
    faces.add(pair.en.font)
  }
  const fonts = [...faces].map(key=>assets.fonts[StoryBloom.fontOptions[key]?.web]).filter(Boolean)
  const style = document.createElement('style')
  style.textContent = fonts.map(f=>f.css).join('\n')
  document.head.append(style)
  if (document.fonts?.ready) await document.fonts.ready
  return {album, trackDurations, trackPaths, trackBlobs, fonts, style}
}
async function build(book,getFile) {
  const {album, fonts, style} = await prepareBook(book,getFile)
  try {
    const pdf = await StoryBloom.renderAlbumPdf(album,false,n=>statusText('排版 / Rendering '+n))
    const notices = [assets.license,...fonts.map(f=>f.license)].join('\n').replaceAll('*/','* /')
    const html = StoryBloom.makeReader(album,assets.css+style.textContent,'/* '+notices+' */\n'+assets.script)
    return {'reader.html':new Blob([html],{type:'text/html;charset=utf-8'}),'book.pdf':pdf}
  } finally {style.remove()}
}
async function request(path,body) {
  const response = await fetch(path,body === undefined ? {} : {method:'POST',body})
  if (!response.ok) throw Error('Export failed '+response.status)
  return response
}
function setBusy(busy) {
  $('go').disabled = busy
  if ($('go-video')) $('go-video').disabled = busy
}
function clearLinks() {
  for (const a of $('links').children) URL.revokeObjectURL(a.href)
  $('links').replaceChildren()
}
function addDownload(name, blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = a.textContent = name
  $('links').append(a)
}
async function loadManualSource() {
  const file = $('story').files[0]
  if (!file) throw Error('请选择 book.json / Select book.json')
  const files = new Map(['images','audio'].flatMap(folder=>Array.from($(folder).files,f=>[folder+'/'+f.name,f])))
  return {book: JSON.parse(await file.text()), getFile: name => files.get(name)}
}
async function loadAutoSource() {
  const book = await (await request('book.json')).json()
  return {
    book,
    getFile: async name => {
      const response = await fetch(name.split('/').map(encodeURIComponent).join('/'))
      return response.ok ? response.blob() : null
    },
  }
}
async function streamCliVideo(book, getFile, narrationMode) {
  const {album, trackDurations, trackPaths, style} = await prepareBook(book, getFile)
  try {
    const renderer = await StoryBloom.createSkillVideoRenderer({
      album,
      narrationMode,
      trackDurations,
      en: narrationMode === 'en',
      onProgress: statusText,
    })
    const {timeline, canvas} = renderer
    const clips = timeline.audioClips
      .map(clip => ({path: trackPaths[clip.page]?.[clip.lang], startMs: clip.startMs}))
      .filter(clip => clip.path)
    await request('video-plan', JSON.stringify({
      fps: timeline.fps,
      width: timeline.width,
      height: timeline.height,
      totalFrames: timeline.totalFrames,
      clips,
    }))
    let frame = 0
    while (frame < timeline.totalFrames) {
      const key = renderer.frameKey(frame)
      let repeat = 1
      while (frame + repeat < timeline.totalFrames && repeat < 300 && renderer.frameKey(frame + repeat) === key) {
        repeat++
      }
      renderer.drawFrame(frame)
      const blob = await new Promise((resolve, reject) =>
        canvas.toBlob(b => b ? resolve(b) : reject(Error('帧编码失败 / Failed to encode video frame')), 'image/jpeg', 0.92))
      await request('video-frame?repeat='+repeat, blob)
      frame += repeat
      if (frame % 24 === 0 || frame >= timeline.totalFrames) {
        statusText('渲染视频帧 / Rendering video '+Math.min(100, Math.round(frame / timeline.totalFrames * 100))+'%')
      }
    }
    await request('video-done', 'ok')
  } finally { style.remove() }
}
async function recordBrowserVideo(book, getFile, narrationMode) {
  if (typeof MediaRecorder === 'undefined') throw Error('当前浏览器不支持视频录制，请用 Chrome/Edge 或 CLI 脚本 video.mjs。')
  const {album, trackDurations, trackBlobs, style} = await prepareBook(book, getFile)
  let audioCtx
  try {
    const renderer = await StoryBloom.createSkillVideoRenderer({
      album,
      narrationMode,
      trackDurations,
      en: narrationMode === 'en',
      onProgress: statusText,
    })
    const {timeline, canvas} = renderer
    const mimeCandidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || ''
    const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm'
    const stream = canvas.captureStream(timeline.fps)
    const audioClips = timeline.audioClips
      .map(clip => ({blob: trackBlobs[clip.page]?.[clip.lang], startSec: clip.startMs / 1000}))
      .filter(clip => clip.blob)
    if (audioClips.length) {
      audioCtx = new AudioContext()
      if (audioCtx.state === 'suspended') await audioCtx.resume()
      const dest = audioCtx.createMediaStreamDestination()
      const decoded = []
      for (const clip of audioClips) {
        const buf = await audioCtx.decodeAudioData(await clip.blob.arrayBuffer())
        decoded.push({buf, startSec: clip.startSec})
      }
      for (const track of dest.stream.getAudioTracks()) stream.addTrack(track)
      const baseTime = audioCtx.currentTime + 0.12
      for (const {buf, startSec} of decoded) {
        const src = audioCtx.createBufferSource()
        src.buffer = buf
        src.connect(dest)
        src.start(baseTime + startSec)
      }
    }
    const chunks = []
    const recorder = new MediaRecorder(stream, mimeType ? {mimeType, videoBitsPerSecond: 4500000} : {videoBitsPerSecond: 4500000})
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data) }
    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, {type: mimeType || 'video/webm'}))
      recorder.onerror = e => reject(e.error || Error('视频录制失败 / Video recording failed'))
    })
    renderer.drawFrame(0)
    recorder.start(250)
    const startAt = performance.now()
    const totalMs = timeline.durationSeconds * 1000
    await new Promise(resolve => {
      function tick() {
        const elapsed = performance.now() - startAt
        const f = Math.min(timeline.totalFrames - 1, Math.floor((elapsed / 1000) * timeline.fps))
        renderer.drawFrame(f)
        statusText('录制翻页视频 / Recording video '+Math.min(100, Math.round(elapsed / Math.max(1, totalMs) * 100))+'%')
        if (elapsed >= totalMs) { resolve(); return }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    recorder.stop()
    const blob = await stopped
    return {name: 'book.'+ext, blob}
  } finally {
    if (audioCtx) await audioCtx.close().catch(() => {})
    style.remove()
  }
}
async function run() {
  setBusy(true)
  clearLinks()
  try {
    let result
    if (auto) {
      const {book, getFile} = await loadAutoSource()
      result = await build(book, getFile)
      for (const [name,blob] of Object.entries(result)) await request(name,blob)
      await request('done','ok')
    } else {
      const {book, getFile} = await loadManualSource()
      result = await build(book, getFile)
      for (const [name,blob] of Object.entries(result)) addDownload(name, blob)
    }
    statusText('已完成 / Ready')
  } catch (e) {
    statusText(e.message)
    if (auto) await request('error',e.message)
  } finally { setBusy(false) }
}
async function runVideo() {
  setBusy(true)
  clearLinks()
  try {
    if (autoVideo) {
      const {book, getFile} = await loadAutoSource()
      const mode = decodeURIComponent(videoLangParam || 'zh')
      await streamCliVideo(book, getFile, mode)
    } else {
      const {book, getFile} = await loadManualSource()
      const mode = $('video-lang')?.value || 'zh'
      const {name, blob} = await recordBrowserVideo(book, getFile, mode)
      addDownload(name, blob)
    }
    statusText('视频已完成 / Video ready')
  } catch (e) {
    statusText(e.message)
    if (autoVideo) await request('error', e.message)
  } finally { setBusy(false) }
}
$('go').onclick = run
if ($('go-video')) $('go-video').onclick = runVideo
if (auto) run()
if (autoVideo) runVideo()
