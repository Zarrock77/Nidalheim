import { CartesiaStreamingTTS } from "nidalheim-voice-turn-pipeline";
import type { NpcEmotion } from "./emotionTag.js";

// Cartesia n'applique ses emotions qu'en anglais. En francais, l'humeur s'entend par le debit et le volume.
const DELIVERY: Record<NpcEmotion, { speed: number; volume: number }> = {
  neutral: { speed: 1, volume: 1 },
  calm: { speed: 0.92, volume: 0.95 },
  content: { speed: 1.08, volume: 1.05 },
  angry: { speed: 1.15, volume: 1.35 },
  sad: { speed: 0.8, volume: 0.8 },
  scared: { speed: 1.25, volume: 0.9 },
};

const clamp = (value: number, min: number, max: number): string => Number(Math.min(max, Math.max(min, value)).toFixed(2)).toString();

/** Balises Cartesia a mettre devant le premier mot. baseSpeed : debit habituel du PNJ (npcs.voice_speed), 1 = normal. */
export function deliveryTags(baseSpeed: number, emotion: NpcEmotion | null): string {
  const mood = DELIVERY[emotion ?? "neutral"];
  const speed = clamp(baseSpeed * mood.speed, 0.6, 1.5);
  const volume = clamp(mood.volume, 0.5, 2);
  return (speed === "1" ? "" : `<speed ratio="${speed}"/>`) + (volume === "1" ? "" : `<volume ratio="${volume}"/>`);
}

/** Voix Cartesia dont le debit suit le PNJ et son humeur. La balise part dans le meme envoi que le premier mot : coupee, elle serait lue a voix haute. */
export class PacedCartesiaTTS extends CartesiaStreamingTTS {
  private emotion: NpcEmotion | null = null;
  private tagged = false;

  constructor(apiKey: string | undefined, options: ConstructorParameters<typeof CartesiaStreamingTTS>[1], private readonly baseSpeed: number) {
    super(apiKey, options);
  }

  setEmotion(emotion: NpcEmotion | null): void {
    this.emotion = emotion;
  }

  override beginUtterance(): void {
    super.beginUtterance();
    this.tagged = false;
  }

  override sendText(text: string): void {
    if (!text) return;
    super.sendText(this.tagged ? text : deliveryTags(this.baseSpeed, this.emotion) + text);
    this.tagged = true;
  }
}
