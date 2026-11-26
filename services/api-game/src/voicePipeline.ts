import WebSocket from "ws";
import { EmotionTagStripper, stripEmotionTag, type NpcEmotion } from "./emotionTag.js";
import fs from "fs";
import path from "path";
import {
  VoiceTurnSession,
  DeepgramStreamingSTT,
  CartesiaStreamingTTS,
  ElevenLabsStreamingTTS,
  type TTSRoute,
  type VoiceTurnSessionMessages,
  type AudioConfigMessage,
} from "nidalheim-voice-turn-pipeline";
import { ChatEngine } from "./providers/chatEngine.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { ConversationStore } from "./conversationStore.js";
import { applyDeterministicMissionActions } from "./missionTool.js";
import { acquireMissionState, releaseMissionState, type MissionState } from "./missionState.js";
import type { AuthenticatedUser, ChatMessage, Npc } from "./types.js";

export interface VoicePipelineConfig {
  deepgramKey?: string;
  debugAudioDump?: boolean;

  ttsProvider?: string;
  elevenlabsKey?: string;
  elevenlabsVoiceId?: string;
  cartesiaKey?: string;
  cartesiaVoiceId?: string;
  cartesiaModel?: string;
  ttsLanguageCode?: string;
  voiceId?: string;

  openaiKey?: string;
  llmApiKey?: string;
  llmModel?: string;
  openaiModel?: string;
  llmBaseUrl?: string;
}

// Textes conserves a l'identique de l'ancien audioPipeline.ts : le plugin nidalheim-voice-turn-pipeline
// est generique (messages par defaut en anglais), on restaure ici l'UX francaise existante.
const FRENCH_MESSAGES: VoiceTurnSessionMessages = {
  queuedAudioOverflow: "Trop de paroles en attente. Reessayez dans un instant.",
  transcriptionTimeout: "La transcription n'a pas pu se terminer. Reessayez votre phrase.",
  sttDisconnected: "La reconnaissance vocale est deconnectee. Reessayez.",
  microphoneFormatChanged: "Le format du microphone a change. Reessayez.",
  noSpeechRecognized: "Aucune parole reconnue. Reessayez votre phrase.",
  tooManyQueuedUtterances: "Trop de demandes vocales en attente. Attendez la reponse du PNJ.",
  voiceTurnInterrupted: "Le dialogue vocal a ete interrompu.",
  ttsInterrupted: "La generation vocale a ete interrompue. Vous pouvez reessayer.",
  sttInputErrorPrefix: "speech-to-text",
  sttSetupErrorPrefix: "stt",
};

function makeTTSRoute(config: VoicePipelineConfig): TTSRoute {
  const provider = (config.ttsProvider || "cartesia").toLowerCase();
  if (provider === "elevenlabs") {
    return {
      persistent: false,
      create: () => new ElevenLabsStreamingTTS(config.elevenlabsKey, {
        voiceId: (config.elevenlabsVoiceId ?? config.voiceId) as string,
        languageCode: config.ttsLanguageCode ?? "fr",
      }),
    };
  }
  return {
    persistent: true,
    instance: new CartesiaStreamingTTS(config.cartesiaKey, {
      voiceId: (config.cartesiaVoiceId ?? config.voiceId) as string,
      language: config.ttsLanguageCode ?? "fr",
      modelId: config.cartesiaModel ?? "sonic-3.6",
    }),
  };
}

/**
 * Cable nidalheim-voice-turn-pipeline (generique) avec tout ce qui est specifique a Nidalheim :
 * ChatEngine, historique Postgres, systeme de quetes. Seul point de contact avec le
 * plugin : le callback `onUtterance`, appele une fois par tour de parole finalise.
 */
export class VoicePipeline {
  private readonly clientWs: WebSocket;
  private readonly user: AuthenticatedUser;
  private readonly npc: Npc;
  private readonly config: VoicePipelineConfig;
  private readonly session: VoiceTurnSession;
  private readonly missionState: MissionState;
  private _debugStream: fs.WriteStream | null = null;
  private _debugStreamPath: string | null = null;
  private _tCommit = 0;
  private _tStt = 0;
  private _tLlm = 0;
  private _turn = 0;

  constructor(clientWs: WebSocket, user: AuthenticatedUser, npc: Npc, config: VoicePipelineConfig) {
    this.clientWs = clientWs;
    this.user = user;
    this.npc = npc;
    this.config = config;
    // Etat des missions partage avec le canal texte du meme joueur (cf. missionState.ts).
    this.missionState = acquireMissionState(user.id, npc.id);

    const engine = new ChatEngine({
      groqApiKey: config.llmApiKey,
      groqBaseUrl: config.llmBaseUrl,
      groqModel: config.llmModel,
      openaiApiKey: config.openaiKey,
      openaiModel: config.openaiModel,
    });
    const conversationStore = new ConversationStore({ maxHistory: 20 });

    const send = (event: Record<string, unknown>): void => {
      if (event.type === "audio" && this._tCommit > 0) this._recordLatency();
      if (this.clientWs.readyState !== WebSocket.OPEN) return;
      this.clientWs.send(JSON.stringify(event));
    };

    const ttsRoute = makeTTSRoute(config);
    const applyEmotion = (emotion: NpcEmotion | null): void => {
      if (!ttsRoute.persistent) return;
      const tts = ttsRoute.instance as { setEmotion?: (v: string | null) => unknown };
      if (typeof tts.setEmotion !== "function") return;
      tts.setEmotion(emotion);
      if (emotion) console.log(`[voice ${user.username}/${npc.id}] emotion=${emotion}`);
    };
    
    this.session = new VoiceTurnSession({
      label: user.username,
      send,
      close: (code, reason) => { try { this.clientWs.close(code, reason); } catch { /* ignore */ } },
      stt: new DeepgramStreamingSTT(config.deepgramKey),
      ttsRoute: ttsRoute,
      messages: FRENCH_MESSAGES,
      onUtterance: async (userText, onDelta) => {
        this._tStt = Date.now();
        const stripper = new EmotionTagStripper(applyEmotion);
        const timedDelta = (delta: string): void => {
          if (this._tLlm === 0) this._tLlm = Date.now();
          const out = stripper.push(delta);
          if (out) onDelta(out);
        };
        // Recharge l'historique partage a CHAQUE tour serialise (sync live vocal<->texte).
        let history: ChatMessage[] = [];
        try {
          history = await conversationStore.loadRecent(user.id, npc.id);
        } catch (err) {
          console.error(`[voice ${user.username}/${npc.id}] history load failed:`, (err as Error)?.message ?? err);
        }
        const actions = applyDeterministicMissionActions(this.missionState);
        for (const ev of actions.events) {
          send({ ...ev });
          console.log(`[voice ${user.username}/${npc.id}] ${ev.type} ${ev.missionId ?? "-"} (auto)`);
        }
        const messages = [
          { role: "system" as const, content: buildSystemPrompt(npc, this.missionState.all(), this.missionState.getInventory(), this.missionState.getPlayer()) },
          ...history,
          { role: "user" as const, content: userText },
          ...actions.notes.map((n) => ({ role: "system" as const, content: n })),
        ];
        const full = await engine.respond(messages, { stream: true, onDelta: timedDelta });
        const tail = stripper.finish();
        if (tail) onDelta(tail);
        const spoken = stripEmotionTag(full);
        console.log(`[voice ${user.username}/${npc.id}] NPC reply: "${spoken}"`);
        return spoken;
      },
      onTurnComplete: async (userText, full) => {
        await conversationStore.appendTurn(user.id, npc.id, userText, full, "audio");
      },
    });
  }

  async start(): Promise<void> {
    return this.session.start();
  }

  onClientAudio(pcm16Buffer: Buffer): void {
    if (this.config.debugAudioDump) {
      if (!this._debugStream) {
        const dir = "/tmp";
        const file = path.join(dir, `nidalheim-audio-${this.user.username}-${Date.now()}.raw`);
        this._debugStream = fs.createWriteStream(file);
        this._debugStreamPath = file;
        console.log(`[voice ${this.user.username}] [debug] dumping PCM16LE @ 16kHz mono to ${file}`);
      }
      this._debugStream.write(pcm16Buffer);
    }
    this.session.onClientAudio(pcm16Buffer);
  }

  onClientCommit(): void {
    this._tCommit = Date.now();
    this._tStt = 0;
    this._tLlm = 0;
    this.session.onClientCommit();
  }

  private _recordLatency(): void {
    const t3 = Date.now();
    const stt = this._tStt > 0 ? this._tStt - this._tCommit : -1;
    const llm = this._tLlm > 0 && this._tStt > 0 ? this._tLlm - this._tStt : -1;
    const tts = this._tLlm > 0 ? t3 - this._tLlm : -1;
    const total = t3 - this._tCommit;
    this._turn += 1;
    console.log(
      `[latency] npc=${this.npc.id} turn=${this._turn} stt=${stt} llm=${llm} tts=${tts} total=${total}`,
    );
    this._tCommit = 0;
  }

  async onClientAudioConfig(msg: AudioConfigMessage): Promise<void> {
    return this.session.onClientAudioConfig(msg);
  }

  shutdown(): void {
    this.session.shutdown();
    releaseMissionState(this.user.id, this.npc.id);
    if (this._debugStream) {
      this._debugStream.end();
      console.log(`[voice ${this.user?.username ?? "?"}] [debug] closed PCM dump ${this._debugStreamPath}`);
      this._debugStream = null;
    }
  }
}
