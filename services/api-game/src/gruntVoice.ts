import { readdirSync, readFileSync } from "node:fs";
import type { StreamingTTS } from "nidalheim-voice-turn-pipeline";

// Voix d'un habitant secondaire (#630) : un grognement enregistre a la place de la synthese, puis le silence qu'il faut
// pour lire la replique. Le client le joue comme une voix ordinaire, et le PNJ suivant attend la fin de la lecture.

export const SAMPLE_RATE = 24000;
// Memes valeurs que NidalheimSubtitles::PageSeconds cote client.
const CHARS_PER_SECOND = 15;
const MIN_SECONDS = 1.6;
const CHUNK_SAMPLES = SAMPLE_RATE / 10;
const SOUNDS = new URL("../sounds/grunts/", import.meta.url);

type Mood = "calm" | "ask" | "loud";
/** voix -> humeur -> prises */
type GruntSet = Map<string, Record<Mood, Int16Array[]>>;

const sets = new Map<string, GruntSet | null>();

/** Les WAV `<humeur><prise>_<voix>.wav` du dossier, en 24 kHz mono 16 bits. null si le jeu de sons n'existe pas. */
function loadSet(name: string): GruntSet | null {
  const known = sets.get(name);
  if (known !== undefined) return known;
  let set: GruntSet | null = new Map();
  try {
    const folder = new URL(`${encodeURIComponent(name)}/`, SOUNDS);
    for (const file of readdirSync(folder).sort()) {
      const match = /^(calm|ask|loud)\d+_(\w+)\.wav$/.exec(file);
      if (!match) continue;
      const wav = readFileSync(new URL(file, folder)).subarray(44);
      const takes = set.get(match[2]) ?? { calm: [], ask: [], loud: [] };
      takes[match[1] as Mood].push(Int16Array.from({ length: wav.length >> 1 }, (_, i) => wav.readInt16LE(i * 2)));
      set.set(match[2], takes);
    }
  } catch (err) {
    console.error(`[grunt] sons "${name}" illisibles, vraie voix a la place :`, (err as Error)?.message ?? err);
    set = null;
  }
  if (!set?.size) set = null;
  sets.set(name, set);
  return set;
}

export function moodOf(text: string): Mood {
  if (text.includes("!")) return "loud";
  return text.trimEnd().endsWith("?") ? "ask" : "calm";
}

export function readingSeconds(text: string): number {
  return Math.max(MIN_SECONDS, text.trim().length / CHARS_PER_SECOND);
}

/** Toujours le meme timbre et la meme hauteur (0,84 a 1,12) pour un meme PNJ, tires de son identifiant. */
export function timbreOf(npcId: string, voices: number): { voice: number; pitch: number } {
  // Graine choisie pour que les grognons d'un meme village sonnent tous differemment ; un nouveau prenom s'ajoute au test.
  let hash = 3842070;
  for (const char of npcId) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return { voice: hash % voices, pitch: 0.84 + ((hash >>> 8) % 1000) * 0.00028 };
}

function repitch(samples: Int16Array, pitch: number): Int16Array {
  return Int16Array.from({ length: Math.floor((samples.length - 1) / pitch) }, (_, i) => {
    const at = Math.floor(i * pitch);
    return samples[at] + (samples[at + 1] - samples[at]) * (i * pitch - at);
  });
}

class GruntTTS implements StreamingTTS {
  onAudio: (pcm: string) => void = () => {};
  onFinal: () => void = () => {};
  onError: (error: Error) => void = () => {};
  private text = "";

  constructor(private readonly takes: Record<Mood, Int16Array[]>, private readonly pitch: number) {}

  async start(): Promise<void> {}

  sendText(text: string): void {
    this.text += text;
  }

  flush(): void {
    const mood = this.takes[moodOf(this.text)];
    const grunt = repitch(mood[Math.floor(Math.random() * mood.length)], this.pitch);
    const line = new Int16Array(Math.max(grunt.length, Math.round(readingSeconds(this.text) * SAMPLE_RATE)));
    line.set(grunt);
    for (let at = 0; at < line.length; at += CHUNK_SAMPLES) {
      const chunk = line.subarray(at, at + CHUNK_SAMPLES);
      this.onAudio(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString("base64"));
    }
    this.onFinal();
  }

  close(): void {
    this.text = "";
  }
}

/** null si ce PNJ a une vraie voix, ou si ses sons manquent. */
export function gruntFor(npc: { id: string; grunt?: string | null }): StreamingTTS | null {
  const set = npc.grunt ? loadSet(npc.grunt) : null;
  if (!set) return null;
  const voices = [...set.values()];
  const { voice, pitch } = timbreOf(npc.id, voices.length);
  return new GruntTTS(voices[voice], pitch);
}
