"use client";

import { useSyncExternalStore } from "react";
import { DotsThree } from "@phosphor-icons/react";
import { useLocale } from "@/components/i18n/LocaleProvider";
import {
  getPlaybackSpeed,
  PLAYBACK_SPEEDS,
  setPlaybackSpeed,
  subscribePlaybackSpeed,
} from "@/lib/reader/playback-speed";
import styles from "./PlaybackSpeed.module.css";

function usePlaybackSpeed() {
  return useSyncExternalStore(subscribePlaybackSpeed, getPlaybackSpeed, () => 1);
}

function formatSpeed(speed: number) {
  return (Number.isInteger(speed) ? speed.toFixed(1) : String(speed)) + "×";
}

export function PlaybackSettingsIcon() {
  const speed = usePlaybackSpeed();
  return speed === 1 ? (
    <DotsThree size={18} weight="bold" aria-hidden="true" />
  ) : (
    <span className={styles.badge} aria-hidden="true">{formatSpeed(speed)}</span>
  );
}

export function PlaybackSpeedPicker({ browserVoice = false }: { browserVoice?: boolean }) {
  const speed = usePlaybackSpeed();
  const { t } = useLocale();
  const label = t("播放倍速", "Playback speed");
  return (
    <div className={styles.picker} role="group" aria-label={label}>
      <span className={styles.label}>{label}</span>
      <div className={styles.options}>
        {PLAYBACK_SPEEDS.map(value => (
          <button
            key={value}
            type="button"
            className={styles.option}
            aria-pressed={speed === value}
            onClick={() => setPlaybackSpeed(value)}
          >
            {formatSpeed(value)}
          </button>
        ))}
      </div>
      {browserVoice && (
        <small>{t("本机朗读从下一段开始使用新倍速。", "Device speech changes speed from the next segment.")}</small>
      )}
    </div>
  );
}
