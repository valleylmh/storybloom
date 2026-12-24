# 安装 / Installation

Codex 和 Claude Code 用户请解压后将整个 storybloom 文件夹放到下列位置。若已存在，先比较版本并保留自己的修改。新开会话，试说“用 StoryBloom 为五岁孩子创作一本关于高铁的双语绘本”。

For Codex and Claude Code, extract the whole storybloom directory. Preserve local edits when upgrading. Open a new session and ask “Use StoryBloom to create a bilingual picture book about a train ride.”

- Codex: ~/.agents/skills/storybloom/SKILL.md
- Claude Code: ~/.claude/skills/storybloom/SKILL.md
- WorkBuddy 使用「技能 → 添加技能 → 上传技能」，直接选择下载的 ZIP，无需解压。
- In WorkBuddy, choose Skills → Add skill → Upload skill and select the downloaded ZIP without extracting it.

Use Node.js 18+ and Chrome or Edge for automatic export. Set STORYBLOOM_BROWSER to the absolute browser executable path if needed. Run node scripts/check-env.mjs from the skill directory. No npm install required. For manual export open templates/export.html locally. Use a browser with Chinese fonts. Open reader.html in a browser, as messaging app previews may disable scripts.

自动导出需要 Node.js 18+ 和 Chrome 或 Edge。若检测失败可设置 STORYBLOOM_BROWSER 指向浏览器可执行文件。也可直接打开 templates/export.html，选择故事文件和所有配图。请使用带中文字体的浏览器。聊天软件预览可能无法翻页，请保存后在浏览器打开。

Your agent and image provider may use cloud services or charge for generation. Local export does not upload the book. 模型费用和数据处理取决于你所选的工具。作品请保存在技能目录外。

## 朗读 / Read aloud

制作绘本时，Agent 优先使用自己可用的语音生成工具，分别生成中文和英文配音。只有某种语言没有可用工具时才回退到系统语音。已嵌入的录音随 HTML 保存，未嵌入的部分依赖设备语音。打开 reader.html，点「朗读」从当前页开始。手动导出时在第三栏选择全部引用的录音。

The agent uses its speech tools first for each language. System speech fills unsupported languages only. Embedded tracks work offline. Other tracks depend on the device. Open reader.html and press Listen. For manual export select all referenced recordings in field three.

在技能目录运行 / From the skill folder

- `node scripts/narrate.mjs BOOK` 列出待配音任务 / List agent speech jobs.
- `node scripts/narrate.mjs BOOK --apply` 关联已生成的录音 / Attach generated recordings.
- `node scripts/narrate.mjs BOOK --apply --system en` 仅在英文无可用工具时回退 / Fall back only for unsupported English. Use zh for Chinese or zh,en for both. Local embedding on Mac requires say and ffmpeg.

## 绘本视频 / Flipbook video

本地导出 1280×720 3D 翻页有声视频（`exports/book.mp4`）需要 Chrome/Edge 和 `ffmpeg`（可通过 `STORYBLOOM_FFMPEG` 指定路径）。运行：

- `node scripts/video.mjs BOOK` 按默认配音导出 `exports/book.mp4`
- `node scripts/video.mjs BOOK --lang zh-en` 导出中英双语朗读视频（也支持 `zh`、`en`、`none`）
- `node scripts/video.mjs BOOK --lang en --out book-en.mp4` 指定输出文件名

没有 Node 或 `ffmpeg` 时，也可以直接用浏览器打开 `templates/export.html`，选择故事、插画、音频与视频配音模式后点击「导出翻页视频」，直接在浏览器录制并下载。

Local 1280×720 3D flipbook MP4 export (`exports/book.mp4`) uses Chrome/Edge and `ffmpeg` (set `STORYBLOOM_FFMPEG` if needed). Run `node scripts/video.mjs BOOK [--lang zh|en|zh-en|none] [--out book.mp4]`. Without Node or `ffmpeg`, open `templates/export.html` and click Export Video to record directly in the browser.
