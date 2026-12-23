---
name: storybloom
description: Create, illustrate, resume or revise a bilingual children's picture book locally. Use for 绘本创作、逐页配图、补图、重画、继续成书、绘本朗读、制作有声书、绘本视频、翻页视频、导出 MP4 or exporting a printable PDF, offline flipbook and narrated MP4 video from book.json.
---

# StoryBloom

Work in the user's language. Resolve skill paths relative to this file. Keep each book in a separate user workspace folder, outside the installed skill. No StoryBloom account or service is needed.

## Start or resume

1. Inspect the chosen book folder for book.json, characters.md, prompts/, images/ and progress.md first. Resume existing work unless a new book is requested. Never overwrite unrelated files. On edits preserve the prior version of changed source files in history/ outside images/.
2. Inspect your current session’s native speech synthesis, TTS MCP tools, voice skills and configured user providers for Chinese and English, alongside writing and image tools. Node cannot enumerate your native tools. Use tools configured by the user, respect their sharing and cost permissions, and never request credentials in chat. If Node is available, run `node "<skill>/scripts/check-env.mjs"`. Lack of Node only affects automated export.
3. For a new story use [the creative guide](references/story.md). Infer reasonable defaults (ages 4–6, eight story pages (supported range 1–20), warm watercolor) when unspecified. Write natural Chinese and English for each page. Use [the example](examples/book.json) as the data contract, not as content. Store title zh, en and image at root. Use the first page image for the cover as in the StoryBloom workbench unless a separate illustration is requested. Store pages in reading order with unique stable positive integer id, zh, en, image. Use images/ plus unique flat filenames with actual png, jpg, jpeg or webp extensions. The example contains text only.
4. Save the outline and visual rules in characters.md, bilingual book.json, prompts/<id>.md and, only for a separate cover, prompts/cover.md. In progress.md note the current stage, approved choices, missing assets and next action. Update it after each completed illustration and export.

## Preview and illustrate

- By default show the outline, each bilingual page and one character sample before batch illustration. If available use the configured image tool for that sample, saving it separately. Otherwise show the written character description and a ready-to-use sample prompt. Wait for approval, then incorporate feedback. If the user requests immediate generation (直接生成整本), skip this review.
- Reuse the approved reference and per-page prompts. Save actual local files, check consistency against the reference when vision is available, and flag uncertain results. Do not treat placeholders or remote URLs as final art.
- Without image tools or on interruption, list missing filenames and prompt paths, explain where to put the cover and page images and invite “继续成书”. Preserve completed pages. On resume reconcile actual files with book.json, including changed extensions. Ask only about ambiguous matches. Never regenerate supplied art merely because the session restarted.
- For a page edit, change only the requested text or art and corresponding prompt. Keep unaffected files intact. If another page shares that image, use a new filename. Check whether text changes also require art changes. Re-export both formats.

## Read aloud — agent voice first

For every book unless the user opts out of narration, generate recordings before export. Follow this order separately for Chinese and English. Keep user-supplied recordings and respect cost and sharing permissions. Never send private content to a speech service without permission.

1. Run `node "<skill>/scripts/narrate.mjs" "<book folder>"`. This lists the title (id 0) and page jobs, including any old system narration ready for upgrade. It does not call a model. No jobs means existing tracks can be reused.
2. **Call your own speech-generation tools** for each supported language, preferring a user-selected voice, then a native neural voice or configured TTS tool. Use the exact job text. Choose a warm, expressive storyteller, natural breathing and unhurried phrasing for young listeners. Keep the same voice per language across pages. Listen to a short sample when possible. Save actual audio in the requested output path relative to the book. For WAV or M4A change only the extension. A transcript, a remote URL or a playback-only tool is not an audio file.
3. Run `node "<skill>/scripts/narrate.mjs" "<book folder>" --apply` to attach the files. On text edits repeat steps 1–3. Only changed tracks need new synthesis. If a provider fails temporarily, retry once and try other authorized agent voices. Report any unresolved gaps; do not silently switch a few pages to a different voice.
4. **Only for languages with no usable agent tool**, append `--system en`, `--system zh` or `--system zh,en` to --apply. This retains agent recordings. macOS with say and ffmpeg can embed local fallback voices. Otherwise use browser speech for missing languages by leaving those audio keys absent. Explain device voice and offline limitations. Report the actual voice source for each language.
5. Without Node, use the same priority manually. Write `"audio":{"zh":"audio/1-zh.mp3","en":"audio/1-en.mp3"}` on each page and at root for the title, using unique names and real MP3, M4A or WAV files. Omit unavailable tracks. Check the first page and a language transition before claiming offline playback.

## Deliver

Use the bundled StoryBloom renderer for all outputs. Preserve edition settings on edits. Do not substitute a generic slideshow, browser print layout, or a hand-built PDF. When all art exists run `node "<skill>/scripts/export.mjs" "<book folder>"` with absolute paths to create `exports/book.pdf` and `exports/reader.html`. Fix reported page errors before retrying.

To export a 1280×720 3D hardcover flipbook video with blurred artwork backdrop, synchronized reading highlight sweep and narration audio, run `node "<skill>/scripts/video.mjs" "<book folder>"` (supports `--lang zh`, `--lang en`, `--lang zh-en`, `--lang none`, and optional `--out <name>.mp4`, defaulting to `exports/book.mp4`). Requires Chrome/Edge and `ffmpeg` (set `STORYBLOOM_FFMPEG` if needed). When the user explicitly asks for a storybook video (绘本视频 / 翻页视频 / MP4), always run `video.mjs` after narration and verify `exports/book.mp4`.

On unavailable automation, open `templates/export.html` in a compatible browser, select `book.json` in picker 1, all referenced images in picker 2, any referenced audio files in picker 3, choose the narration language in picker 4, then export PDF/reader and/or click Export Video to download into `exports/`. No Node, ffmpeg or local server is needed for this browser route. If no browser is available preserve the project and give these steps.

Check `exports/book.pdf`, `exports/reader.html` (and `exports/book.mp4` when exported), test narration and a page turn, report actual paths, missing files and any unverified results. The reader and MP4 can be shared standalone. Retain the project for edits. See [installation and environment](references/install.md) for setup.
