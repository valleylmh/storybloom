"use client";

import { useState } from "react";
import { Check, Copy, DownloadSimple } from "@phosphor-icons/react";
import { trackA7sEvent } from "@/lib/a7s";
import styles from "./Skill.module.css";

const version = "1.4.0";
const archive = `/downloads/storybloom-${version}.zip`;

function trackClick(action: "download" | "install_copy" | "example_copy", en: boolean) {
  trackA7sEvent(`skill_${action}_clicked`, { locale: en ? "en" : "zh", version });
}

export default function InstallActions({ en }: { en: boolean }) {
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState("");

  async function copy() {
    trackClick("install_copy", en);
    const url = new URL(archive, window.location.origin).href;
    const instruction = en
      ? `Download StoryBloom Skill from ${url}. Inspect the ZIP and references/install.md. For WorkBuddy, guide me through Skills → Add skill → Upload skill with the ZIP. Otherwise install the storybloom folder in this agent's skills directory, preserving existing edits. Check illustration tools, your Chinese and English speech generation tools and local export prerequisites without generating media. Tell me how to start, including manual alternatives if needed.`
      : `请从 ${url} 下载 StoryBloom 绘本 Skill，检查压缩包和 references/install.md，如果是 WorkBuddy，请引导我通过「技能 → 添加技能 → 上传技能」导入 ZIP。其他 Agent 按说明放置 storybloom 文件夹，保留已有修改。检查可用的生图工具、Agent 自带的中英文语音生成能力和本地导出环境，先不要生成图片或音频。告诉我如何开始创作，必要时说明手动方案。`;
    try {
      await navigator.clipboard.writeText(instruction);
      setFallback("");
      setCopied(true);
      setNotice(en ? "Copied. Paste into your agent." : "已复制，粘贴到你的 Agent 对话中即可。");
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(false);
      setFallback(instruction);
      setNotice(en ? "Select and copy the instructions below." : "请手动复制下方指令。");
    }
  }

  return (
    <div className={styles.actionBlock}>
      <div className={styles.actions}>
        <a className={styles.primaryBtn} href={archive} download onClick={() => trackClick("download", en)}>
          <DownloadSimple size={18} weight="bold" aria-hidden="true" />
          <span>{en ? "Download ZIP" : "下载技能包 ZIP"}</span>
        </a>
        <button type="button" className={styles.secondaryBtn} onClick={copy}>
          {copied ? <Check size={18} weight="bold" aria-hidden="true" /> : <Copy size={18} weight="bold" aria-hidden="true" />}
          <span>{copied ? (en ? "Copied" : "已复制安装指令") : (en ? "Copy install prompt" : "复制安装指令")}</span>
        </button>
      </div>
      {notice && (
        <div className={styles.status} role="status" aria-live="polite">
          {notice}
        </div>
      )}
      {fallback && (
        <textarea
          className={styles.fallback}
          aria-label={en ? "Install prompt" : "安装指令"}
          readOnly
          rows={5}
          value={fallback}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  );
}

export function CopyPromptButton({ text, en }: { text: string; en: boolean }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    trackClick("example_copy", en);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className={styles.copyChip} onClick={copy}>
      {copied ? <Check size={14} weight="bold" aria-hidden="true" /> : <Copy size={14} weight="bold" aria-hidden="true" />}
      <span>{copied ? (en ? "Copied" : "已复制") : (en ? "Copy" : "复制示例")}</span>
    </button>
  );
}
