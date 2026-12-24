import type { StreamingTTS } from "nidalheim-voice-turn-pipeline";
import type { ChatPromptMessage } from "./providers/chatEngine.js";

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

// setEmotion n'existe que dans les versions du paquet vocal posterieures a la 0.1.0 : sans lui, on ne
// demande aucune balise au LLM.
export type ExpressiveTTS = StreamingTTS & { setEmotion?: (emotion: string | null) => unknown };

const EMOTION_RULE = `Commence CHAQUE reponse par ton humeur entre crochets, choisie parmi ${NPC_EMOTIONS.join(", ")}, puis un espace, puis ta replique. Exemple : [calm] Entre, voyageur. C'est la SEULE balise autorisee : elle donne le ton de ta voix, le joueur ne la voit pas et elle ne compte pas dans ta limite de phrases.`;

/** La consigne et le retrait de la balise vont ensemble : aucun chemin ne peut demander l'humeur et la laisser fuiter. */
export async function respondWithEmotion(
  replier: { respond: (messages: ChatPromptMessage[], opts: { stream?: boolean; onDelta?: (delta: string) => void }) => Promise<string> },
  messages: ChatPromptMessage[],
  onDelta: (delta: string) => void,
  setEmotion: ((emotion: NpcEmotion | null) => void) | null,
): Promise<string> {
  if (!setEmotion) return replier.respond(messages, { stream: true, onDelta });
  const stripper = new EmotionTagStripper(setEmotion);
  const [system, ...rest] = messages;
  const full = await replier.respond([{ ...system, content: `${system.content}\n\n${EMOTION_RULE}` }, ...rest], {
    stream: true,
    onDelta: (delta) => {
      const out = stripper.push(delta);
      if (out) onDelta(out);
    },
  });
  const tail = stripper.finish();
  if (tail) onDelta(tail);
  return stripEmotionTag(full);
}
