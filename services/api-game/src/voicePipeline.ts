import WebSocket from "ws";
import fs from "fs";
import path from "path";
import {
  VoiceTurnSession,
  DeepgramStreamingSTT,
  CartesiaStreamingTTS,
  ElevenLabsStreamingTTS,
  type StreamingTTS,
  type VoiceTurnSessionMessages,
  type AudioConfigMessage,
} from "nidalheim-voice-turn-pipeline";
import { chatProviders } from "./chatModels.js";
import { respondWithEmotion, type ExpressiveTTS, type NpcEmotion } from "./emotionTag.js";
import { ChatEngine } from "./providers/chatEngine.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { ConversationStore } from "./conversationStore.js";
import { applyDeterministicMissionActions } from "./missionTool.js";
import { acquireMissionState, releaseMissionState, type MissionState } from "./missionState.js";
import { afterVillageTurn, loadVillageView } from "./villageService.js";
import {
  acquireStage,
  attachVoiceOutlet,
  beginRoutedTurn,
  currentRouting,
  finishRoutedTurn,
  prepareReply,
  replierFor,
  type PreparedReply,
  type RoutedTurn,
  type TurnChannel,
  type VoiceTts,
} from "./villageConversation.js";
import type { VillageMembership } from "./villageTypes.js";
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

  villageMember?: VillageMembership | null;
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

class VoicePool {
  private readonly cartesia = new Map<string, CartesiaStreamingTTS>();

  constructor(private readonly config: VoicePipelineConfig, private readonly fallback: Npc) {}

  get expressive(): boolean {
    if ((this.config.ttsProvider || "cartesia").toLowerCase() === "elevenlabs") return false;
    return typeof (CartesiaStreamingTTS.prototype as ExpressiveTTS).setEmotion === "function";
  }

  ttsFor(npc: Npc): VoiceTts {
    const config = this.config;
    if ((config.ttsProvider || "cartesia").toLowerCase() === "elevenlabs") {
      const voiceId = (npc.voiceId || config.elevenlabsVoiceId || config.voiceId) as string;
      return { tts: new ElevenLabsStreamingTTS(config.elevenlabsKey, { voiceId, languageCode: config.ttsLanguageCode ?? "fr" }), persistent: false };
    }
    const { voiceId, modelId } = this.cartesiaVoice(npc);
    const key = voiceId + "|" + modelId;
    let tts = this.cartesia.get(key);
    if (!tts) {
      tts = this.newCartesia(voiceId, modelId);
      this.cartesia.set(key, tts);
    }
    return { tts, persistent: true };
  }

  spareTtsFor(npc: Npc): VoiceTts {
    if ((this.config.ttsProvider || "cartesia").toLowerCase() === "elevenlabs") return this.ttsFor(npc);
    const { voiceId, modelId } = this.cartesiaVoice(npc);
    return { tts: this.newCartesia(voiceId, modelId), persistent: false };
  }

  private cartesiaVoice(npc: Npc): { voiceId: string; modelId: string } {
    const config = this.config;
    return {
      voiceId: (npc.voiceId || config.cartesiaVoiceId || config.voiceId) as string,
      modelId: (npc.id === this.fallback.id ? config.cartesiaModel : npc.ttsModel || config.cartesiaModel) ?? "sonic-3.6",
    };
  }

  private newCartesia(voiceId: string, modelId: string): CartesiaStreamingTTS {
    return new CartesiaStreamingTTS(this.config.cartesiaKey, { voiceId, language: this.config.ttsLanguageCode ?? "fr", modelId });
  }

  close(): void {
    for (const tts of this.cartesia.values()) tts.close();
    this.cartesia.clear();
  }
}

// Une synthese par replique : elle prend la voix de celui qui parle et attend que la parole soit libre.
class SpeakerTTS implements StreamingTTS {
  onAudio: (pcm: string) => void = () => {};
  onFinal: () => void = () => {};
  onError: (error: Error) => void = () => {};
  private inner: VoiceTts | null = null;
  private release: (() => void) | null = null;
  private began = false;
  private ended = false;
  private closed = false;
  private emotion: NpcEmotion | null = null;

  constructor(private readonly userId: string, private readonly speaker: () => Promise<Npc>, private readonly pool: VoicePool) {}

  async start(): Promise<void> {
    const npc = await this.speaker();
    const release = await acquireStage(this.userId);
    if (this.closed) {
      release();
      return;
    }
    this.release = release;
    const inner = this.pool.ttsFor(npc);
    this.inner = inner;
    // Toujours pose, meme a null : la voix est reutilisee et garderait l'humeur du tour precedent.
    inner.tts.setEmotion?.(this.emotion);
    inner.tts.onAudio = (pcm) => this.onAudio(pcm);
    inner.tts.onFinal = () => {
      this.ended = true;
      this.onFinal();
    };
    inner.tts.onError = (error) => {
      this.ended = true;
      this.onError(error);
    };
    await inner.tts.start?.();
  }

  setEmotion(emotion: NpcEmotion | null): void {
    this.emotion = emotion;
    this.inner?.tts.setEmotion?.(emotion);
  }

  beginUtterance(): void {
    this.began = true;
    this.inner?.tts.beginUtterance?.();
  }

  sendText(text: string): void {
    if (!this.inner) throw new Error("voix indisponible");
    this.inner.tts.sendText(text);
  }

  flush(): unknown {
    return this.inner?.tts.flush();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const inner = this.inner;
    this.inner = null;
    if (inner) {
      inner.tts.onAudio = () => {};
      inner.tts.onFinal = () => {};
      inner.tts.onError = () => {};
      if (!inner.persistent || (this.began && !this.ended)) inner.tts.close();
    }
    this.release?.();
    this.release = null;
  }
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
  private readonly missionKey: string;
  private _debugStream: fs.WriteStream | null = null;
  private _debugStreamPath: string | null = null;
  private _tCommit = 0;
  private _tStt = 0;
  private _tLlm = 0;
  private _turn = 0;
  private readonly pool: VoicePool;
  private readonly detachOutlet: () => void;
  private speaker: Npc;
  private speakerReady: Promise<Npc>;
  private routed: { turn: RoutedTurn; prepared: PreparedReply } | null = null;
  private routedMode = false;
  private voice: SpeakerTTS | null = null;

  constructor(clientWs: WebSocket, user: AuthenticatedUser, npc: Npc, config: VoicePipelineConfig) {
    this.clientWs = clientWs;
    this.user = user;
    this.npc = npc;
    this.config = config;
    // Etat des missions partage avec le canal texte du meme joueur (cf. missionState.ts).
    const member = config.villageMember ?? null;
    this.missionKey = member?.missionKey ?? npc.id;
    this.missionState = acquireMissionState(user.id, this.missionKey);

    const engine = new ChatEngine(chatProviders(npc));
    const conversationStore = new ConversationStore({ maxHistory: 20 });
    this.pool = new VoicePool(config, npc);
    this.speaker = npc;
    this.speakerReady = Promise.resolve(npc);

    const sendRaw = (event: Record<string, unknown>): void => {
      if (this.clientWs.readyState !== WebSocket.OPEN) return;
      this.clientWs.send(JSON.stringify(event));
    };
    this.detachOutlet = attachVoiceOutlet(user.id, { send: sendRaw, ttsFor: (who) => this.pool.ttsFor(who), spareTtsFor: (who) => this.pool.spareTtsFor(who) });
    const channel: TurnChannel = { userId: user.id, missionState: this.missionState, sendEvent: sendRaw, kind: "audio" };

    const send = (event: Record<string, unknown>): void => {
      if (event.type === "audio" && this._tCommit > 0) this._recordLatency();
      if (event.type === "audio_start") {
        sendRaw({ ...event, speaker: this.speaker.id });
        return;
      }
      if (event.type === "text" && this.routedMode) {
        const text = typeof event.data === "string" ? event.data.trim() : "";
        if (text) sendRaw({ type: "npc_say", npc: this.speaker.id, text });
        return;
      }
      sendRaw(event);
    };

    this.session = new VoiceTurnSession({
      label: user.username,
      send,
      close: (code, reason) => { try { this.clientWs.close(code, reason); } catch { /* ignore */ } },
      stt: new DeepgramStreamingSTT(config.deepgramKey),
      ttsRoute: { persistent: false, create: () => (this.voice = new SpeakerTTS(user.id, () => this.speakerReady, this.pool)) },
      messages: FRENCH_MESSAGES,
      onUtterance: async (userText, onDelta) => {
        this._tStt = Date.now();
        const timedDelta = (delta: string): void => {
          if (this._tLlm === 0) this._tLlm = Date.now();
          onDelta(delta);
        };
        const setEmotion = this.pool.expressive
          ? (emotion: NpcEmotion | null): void => {
              this.voice?.setEmotion(emotion);
              console.log(`[voice ${user.username}/${this.speaker.id}] emotion=${emotion ?? "-"}`);
            }
          : null;
        this.routed = null;
        const routing = currentRouting(user.id);
        this.routedMode = routing !== null;
        if (routing) {
          let ready!: (who: Npc) => void;
          this.speakerReady = new Promise<Npc>((resolve) => (ready = resolve));
          this.speaker = npc;
          try {
            const turn = await beginRoutedTurn(user.id, routing, userText);
            const prepared = turn.responder
              ? await prepareReply(user.id, turn.responder, userText, routing.hearers, this.missionState, { applyMissions: true, channel: "audio" })
              : null;
            if (!prepared) return "";
            this.routed = { turn, prepared };
            this.speaker = prepared.npc;
            ready(prepared.npc);
            for (const ev of prepared.events) sendRaw(ev);
            const full = await respondWithEmotion(replierFor(prepared.npc), prepared.messages, timedDelta, setEmotion);
            console.log(`[voice ${user.username}/${prepared.npc.id}] NPC reply: "${full}"`);
            return full;
          } finally {
            ready(this.speaker);
          }
        }
        this.speaker = npc;
        this.speakerReady = Promise.resolve(npc);
        // Recharge l'historique partage a CHAQUE tour serialise (sync live vocal<->texte).
        let history: ChatMessage[] = [];
        const villagePromise = loadVillageView(user.id, member);
        try {
          history = await conversationStore.loadRecent(user.id, npc.id);
        } catch (err) {
          console.error(`[voice ${user.username}/${npc.id}] history load failed:`, (err as Error)?.message ?? err);
        }
        // Apres la lecture de l'historique (sinon la replique y serait en double), avant l'appel au LLM.
        void conversationStore.append(user.id, npc.id, "user", userText, "audio");
        const village = await villagePromise;
        const givesMissions = village ? village.role.givesMissions : member ? member.givesMissions : true;
        const actions = givesMissions ? applyDeterministicMissionActions(this.missionState) : { events: [], notes: [] };
        for (const ev of actions.events) {
          send({ ...ev });
          console.log(`[voice ${user.username}/${npc.id}] ${ev.type} ${ev.missionId ?? "-"} (auto)`);
        }
        const messages = [
          { role: "system" as const, content: buildSystemPrompt(npc, givesMissions ? this.missionState.all() : [], this.missionState.getInventory(), this.missionState.getPlayer(), village) },
          ...history,
          { role: "user" as const, content: userText },
          ...actions.notes.map((n) => ({ role: "system" as const, content: n })),
        ];
        const full = await respondWithEmotion(engine, messages, timedDelta, setEmotion);
        console.log(`[voice ${user.username}/${npc.id}] NPC reply: "${full}"`);
        return full;
      },
      onTurnComplete: async (userText, full) => {
        const routed = this.routed;
        if (this.routedMode) {
          if (routed && full.trim()) finishRoutedTurn(channel, routed.turn, routed.prepared, userText, full);
          return;
        }
        void conversationStore.append(user.id, npc.id, "assistant", full, "audio");
        afterVillageTurn(user.id, member, userText, full);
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
    this.detachOutlet();
    this.pool.close();
    releaseMissionState(this.user.id, this.missionKey);
    if (this._debugStream) {
      this._debugStream.end();
      console.log(`[voice ${this.user?.username ?? "?"}] [debug] closed PCM dump ${this._debugStreamPath}`);
      this._debugStream = null;
    }
  }
}
