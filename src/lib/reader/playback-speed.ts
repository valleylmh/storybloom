export const PLAYBACK_SPEEDS = [0.75, 0.9, 1, 1.25, 1.5, 1.8, 2] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

const key = "storybloom:library:playback-speed";
const listeners = new Set<() => void>();
let speed: PlaybackSpeed | undefined;

export function getPlaybackSpeed(): PlaybackSpeed {
  if (typeof window === "undefined") return 1;
  if (speed === undefined) {
    try {
      const saved = Number(window.localStorage.getItem(key));
      speed = PLAYBACK_SPEEDS.find(value => value === saved) ?? 1;
    } catch {
      speed = 1;
    }
  }
  return speed;
}

export function setPlaybackSpeed(value: PlaybackSpeed) {
  if (!PLAYBACK_SPEEDS.includes(value) || getPlaybackSpeed() === value) return;
  speed = value;
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Keep the setting for this session when storage is blocked.
  }
  listeners.forEach(notify => notify());
}

export function subscribePlaybackSpeed(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function applyPlaybackSpeed(audio: HTMLAudioElement) {
  const rate = getPlaybackSpeed();
  // load() resets playbackRate to defaultPlaybackRate when switching sources.
  if (audio.defaultPlaybackRate !== rate) audio.defaultPlaybackRate = rate;
  if ("preservesPitch" in audio) audio.preservesPitch = true;
  if (audio.playbackRate !== rate) audio.playbackRate = rate;
}
