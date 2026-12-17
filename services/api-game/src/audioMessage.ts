import type { AudioConfigMessage } from "nidalheim-voice-turn-pipeline";

export type AudioClientMessage =
  | { kind: "commit" }
  | { kind: "audio_config"; config: AudioConfigMessage }
  | { kind: "audio"; pcm: Buffer }
  | { kind: "ignored" };

// En dessous de cette taille, un message n'est jamais une trame audio.
const MIN_AUDIO_FRAME_CHARS = 100;

/** Classe un message recu sur /audio : ordre COMMIT, audio_config, trame PCM en base64, ou rien. */
export function parseAudioClientMessage(str: string): AudioClientMessage {
  // Un ordre est un message court : "COMMIT" est aussi du base64 valide, une trame audio peut le
  // porter par hasard et couperait la phrase du joueur en plein milieu.
  if (str.length < MIN_AUDIO_FRAME_CHARS && str.includes("COMMIT")) {
    return { kind: "commit" };
  }
  if (str.startsWith("{")) {
    try {
      const ctrl = JSON.parse(str) as { type?: string };
      if (ctrl && ctrl.type === "audio_config") {
        return { kind: "audio_config", config: ctrl as AudioConfigMessage };
      }
    } catch { /* pas du JSON : traite comme de l'audio */ }
  }
  if (str.length < MIN_AUDIO_FRAME_CHARS) return { kind: "ignored" };
  const pcm = Buffer.from(str, "base64");
  return pcm.length > 0 ? { kind: "audio", pcm } : { kind: "ignored" };
}
