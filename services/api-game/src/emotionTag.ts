export const NPC_EMOTIONS = ["neutral", "calm", "angry", "content", "sad", "scared"] as const;

export type NpcEmotion = (typeof NPC_EMOTIONS)[number];

export function normaliseEmotion(value: string | null | undefined): NpcEmotion | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return (NPC_EMOTIONS as readonly string[]).includes(v) ? (v as NpcEmotion) : null;
}

const TAG = /^\s*\[([a-zA-Z_ -]{1,24})\]\s*/;
const MAX_PREFIX = 32;

export function parseEmotionTag(text: string): { emotion: NpcEmotion | null; rest: string } {
  const m = TAG.exec(text);
  if (!m) return { emotion: null, rest: text };
  return { emotion: normaliseEmotion(m[1]), rest: text.slice(m[0].length) };
}

export function stripEmotionTag(text: string): string {
  return parseEmotionTag(text).rest;
}

export class EmotionTagStripper {
  private buffer = "";
  private settled = false;
  private emotion: NpcEmotion | null = null;

  constructor(private readonly onEmotion: (emotion: NpcEmotion | null) => void) {}

  push(delta: string): string {
    if (this.settled) return delta;
    this.buffer += delta;
    const trimmed = this.buffer.replace(/^\s+/, "");
    if (trimmed.length === 0) return "";
    if (trimmed[0] !== "[") return this.settle(this.buffer);
    const close = trimmed.indexOf("]");
    if (close === -1) {
      if (this.buffer.length > MAX_PREFIX) return this.settle(this.buffer);
      return "";
    }
    const parsed = parseEmotionTag(this.buffer);
    this.emotion = parsed.emotion;
    return this.settle(parsed.rest, true);
  }

  finish(): string {
    if (this.settled) return "";
    return this.settle(this.buffer);
  }

  getEmotion(): NpcEmotion | null {
    return this.emotion;
  }

  private settle(out: string, hadTag = false): string {
    this.settled = true;
    this.buffer = "";
    this.onEmotion(hadTag ? this.emotion : null);
    return out;
  }
}
