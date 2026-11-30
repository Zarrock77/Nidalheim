import WebSocket, { WebSocketServer } from "ws";
import http from "http";
import { config } from "dotenv";
import type { IncomingMessage } from "http";
import type { Duplex } from "stream";
import { VoicePipeline } from "./voicePipeline.js";
import { assertJwtSecretConfigured, userFromJwtPayload, verifyToken } from "./auth.js";
import { ConversationStore } from "./conversationStore.js";
import { GlossaryStore, loadGlossaryEvent } from "./glossaryStore.js";
import { HttpRouter, sendJson } from "./httpRouter.js";
import { getNpc } from "./npcStore.js";
import { ChatEngine } from "./providers/chatEngine.js";
import { resolveChatModels } from "./chatModels.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { applyDeterministicMissionActions } from "./missionTool.js";
import { acquireMissionState, releaseMissionState, parseMissionSync, parseInventorySync, parsePlayerSync, type MissionState } from "./missionState.js";
import { generateDungeonExtension, type CatalogItem } from "./dungeonExpansion.js";
import { QuestGenerator } from "./questGenerator.js";
import { registerQuestRoutes } from "./questRoutes.js";
import { QuestStore } from "./questStore.js";
import {
  afterVillageTurn,
  handleVillageEvent,
  handleWorldSync,
  loadVillageView,
  onTextClosed,
  onTextConnected,
  resetVillage,
  resolveMembership,
} from "./villageService.js";
import { DEFAULT_VILLAGE_ID, type VillageMembership } from "./villageTypes.js";
import { clearConversation, handleSay, parseRouting, setRouting } from "./villageConversation.js";
import type { AuthenticatedUser, ChatMessage, Npc } from "./types.js";

config({ path: "../../infra/.env" });

assertJwtSecretConfigured();

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

// Generation d'extension en cours par joueur (une seule a la fois, l'appel LLM prend plusieurs secondes).
const expansionInFlight = new Set<string>();
// Sans etat : une seule instance pour tous les joueurs (le glossaire se lit en base a chaque demande).
const glossaryStore = new GlossaryStore();

function startHeartbeat(ws: WebSocket): void {
  let interval: NodeJS.Timeout;
  ws.on("close", () => clearInterval(interval));

  interval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    } else {
      clearInterval(interval);
    }
  }, 30000);
}

// Moteur de chat unifie texte + vocal : OpenAI en primaire, Groq en secours (ordre fixe dans
// ChatEngine.respond(), pas ici). Les deux canaux resolvent leurs modeles par resolveChatModels(npc),
// seul endroit ou npcs.llm_model est consomme.
function makeChatEngine(npc: Npc): ChatEngine {
  const models = resolveChatModels(npc);
  return new ChatEngine({
    groqApiKey: process.env.LLM_API_KEY,
    groqBaseUrl: process.env.LLM_BASE_URL,
    groqModel: models.groqModel,
    openaiApiKey: OPENAI_API_KEY,
    openaiModel: models.openaiModel,
  });
}

async function handleTextConnection(
  websocket: WebSocket,
  user: AuthenticatedUser,
  npc: Npc,
  member: VillageMembership | null,
): Promise<void> {
  console.log(`Client connected to text endpoint (user: ${user.username}, npc: ${npc.id})`);
  startHeartbeat(websocket);

  const store = new ConversationStore({ maxHistory: 20 });
  const chatEngine = makeChatEngine(npc);
  // Etat des missions partage avec le canal vocal du meme joueur (cf. missionState.ts).
  const missionKey = member?.missionKey ?? npc.id;
  const villageId = member?.villageId ?? DEFAULT_VILLAGE_ID;
  const missionState = acquireMissionState(user.id, missionKey);

  websocket.on("message", async (message) => {
    const userText = message.toString().trim();
    if (!userText) return;

    // Messages de controle JSON du client (ex: mission_sync, clear_history) — ne passent jamais par le LLM.
    if (userText.startsWith("{") && handleTextControlMessage(websocket, user, npc, missionState, store, userText, villageId)) {
      return;
    }
    console.log(`[text ${user.username}/${npc.id}] user: ${userText}`);

    // Recharge l'historique partage a CHAQUE tour -> sync live vocal<->texte.
    let history: ChatMessage[] = [];
    const villagePromise = loadVillageView(user.id, member);
    try {
      history = await store.loadRecent(user.id, npc.id);
    } catch (err) {
      console.error(`[text ${user.username}/${npc.id}] history load failed:`, (err as Error)?.message ?? err);
    }
    const village = await villagePromise;
    const givesMissions = village ? village.role.givesMissions : member ? member.givesMissions : true;

    // Regles DETERMINISTES : le CODE confie/valide les epreuves (garanties demo), le LLM annonce.
    const actions = givesMissions ? applyDeterministicMissionActions(missionState) : { events: [], notes: [] };
    for (const ev of actions.events) {
      if (websocket.readyState === WebSocket.OPEN) { websocket.send(JSON.stringify(ev)); }
      console.log(`[text ${user.username}/${npc.id}] ${ev.type} ${ev.missionId ?? "-"} (auto)`);
    }

    const messages = [
      { role: "system" as const, content: buildSystemPrompt(npc, givesMissions ? missionState.all() : [], missionState.getInventory(), missionState.getPlayer(), village) },
      ...history,
      { role: "user" as const, content: userText },
      ...actions.notes.map((n) => ({ role: "system" as const, content: n })),
    ];

    let reply: string;
    try {
      reply = await chatEngine.respond(messages, {});
    } catch (err) {
      console.error(`[text ${user.username}/${npc.id}] LLM error:`, (err as Error)?.message ?? err);
      websocket.send("Error generating response.");
      return;
    }

    console.log(`[text ${user.username}/${npc.id}] npc: ${reply}`);
    websocket.send(reply);

    store
      .appendTurn(user.id, npc.id, userText, reply, "text")
      .catch((err) => console.error(`[text ${user.username}/${npc.id}] save failed:`, (err as Error)?.message ?? err));

    afterVillageTurn(user.id, member, userText, reply);
  });

  websocket.on("close", () => {
    releaseMissionState(user.id, missionKey);
    onTextClosed(user.id, websocket);
    console.log(`Client disconnected from text endpoint (user: ${user.username}, npc: ${npc.id})`);
  });

  websocket.on("error", (error) => {
    console.log(`Text WebSocket error: ${error}`);
  });

  void onTextConnected(user.id, websocket, villageId, missionState);
}

/**
 * Traite un message de controle JSON envoye par le client sur le canal texte.
 * `mission_sync` : le client (IR du donjon) pousse la liste des missions + leur etat
 * (objectif possede, terminee). Retourne true si le message a ete consomme — il ne doit
 * alors pas partir au LLM.
 */
function handleTextControlMessage(
  websocket: WebSocket,
  user: AuthenticatedUser,
  npc: Npc,
  missionState: MissionState,
  store: ConversationStore,
  raw: string,
  villageId: string,
): boolean {
  let ctrl: { type?: unknown; missions?: unknown };
  try {
    ctrl = JSON.parse(raw) as { type?: unknown; missions?: unknown };
  } catch {
    return false; // pas du JSON valide -> message de chat normal
  }
  if (typeof ctrl.type !== "string") return false;

  if (ctrl.type === "mission_sync") {
    const missions = parseMissionSync(ctrl as { missions?: unknown });
    missionState.replaceAll(missions);
    console.log(`[text ${user.username}/${npc.id}] mission_sync -> ${missions.length} mission(s)`);
    return true;
  }

  if (ctrl.type === "world_sync") {
    handleWorldSync(user.id, npc.id, ctrl);
    return true;
  }

  if (ctrl.type === "say") {
    const channel = {
      userId: user.id,
      missionState,
      kind: "text" as const,
      sendEvent: (event: Record<string, unknown>) => {
        if (websocket.readyState === WebSocket.OPEN) websocket.send(JSON.stringify(event));
      },
    };
    void handleSay(channel, ctrl)
      .then((handled) => {
        if (!handled) console.warn(`[text ${user.username}/${npc.id}] say ignore (forme inconnue)`);
      })
      .catch((err) => console.error(`[text ${user.username}/${npc.id}] say failed:`, (err as Error)?.message ?? err));
    return true;
  }

  if (ctrl.type === "speech_target") {
    const routing = parseRouting(ctrl);
    if (routing) setRouting(user.id, routing);
    return true;
  }

  if (ctrl.type === "village_event") {
    if (!handleVillageEvent(user.id, ctrl, villageId)) {
      console.warn(`[text ${user.username}/${npc.id}] village_event ignore (forme inconnue)`);
    }
    return true;
  }

  if (ctrl.type === "player_sync") {
    // Progression : le client pousse le niveau du joueur (connexion + chaque montee de niveau).
    const player = parsePlayerSync(ctrl as { level?: unknown; maxLevel?: unknown });
    missionState.replacePlayer(player);
    console.log(`[text ${user.username}/${npc.id}] player_sync -> niveau ${player.level}/${player.maxLevel}`);
    return true;
  }

  if (ctrl.type === "inventory_sync") {
    // Fouille : le client pousse l'inventaire ENTIER du joueur (butin donjon + equipement).
    const items = parseInventorySync(ctrl as { items?: unknown });
    missionState.replaceInventory(items);
    console.log(`[text ${user.username}/${npc.id}] inventory_sync -> ${items.length} item(s)`);
    return true;
  }

  if (ctrl.type === "dungeon_expand") {
    // Expansion LLM : le client envoie son plan complet + le catalogue d'items posables ; on genere
    // l'extension en arriere-plan (plusieurs secondes) et on repond par un event dungeon_extension.
    const payload = ctrl as { plan?: unknown; items?: unknown };
    const items: CatalogItem[] = Array.isArray(payload.items)
      ? payload.items
          .filter((x): x is { id: string; name?: unknown } => !!x && typeof (x as { id?: unknown }).id === "string")
          .map((x) => ({ id: x.id, name: typeof x.name === "string" ? x.name : x.id }))
      : [];
    if (expansionInFlight.has(user.id)) {
      console.log(`[text ${user.username}/${npc.id}] dungeon_expand ignore (generation deja en cours)`);
      return true;
    }
    expansionInFlight.add(user.id);
    console.log(`[text ${user.username}/${npc.id}] dungeon_expand recu (${items.length} items au catalogue)`);
    void (async () => {
      try {
        const result = await generateDungeonExtension(payload.plan, items);
        if (websocket.readyState === WebSocket.OPEN) {
          websocket.send(JSON.stringify({
            type: "dungeon_extension",
            ok: result.ok,
            extension: result.extension ?? null,
            error: result.error ?? "",
          }));
        }
        console.log(`[text ${user.username}/${npc.id}] dungeon_extension -> ok=${result.ok}${result.error ? ` (${result.error})` : ""}`);
      } catch (err) {
        console.error(`[text ${user.username}/${npc.id}] dungeon_expand crash:`, (err as Error)?.message ?? err);
        if (websocket.readyState === WebSocket.OPEN) {
          websocket.send(JSON.stringify({ type: "dungeon_extension", ok: false, extension: null, error: "erreur interne" }));
        }
      } finally {
        expansionInFlight.delete(user.id);
      }
    })();
    return true;
  }

  if (ctrl.type === "glossary_request") {
    // Glossaire : le client demande la liste des PNJ rencontres avec leur fiche et leur derniere replique ;
    // on repond par un event `glossary` (liste vide + error si la base echoue, jamais d'exception).
    void loadGlossaryEvent(glossaryStore, user.id).then((event) => {
      if (websocket.readyState === WebSocket.OPEN) {
        websocket.send(JSON.stringify(event));
      }
      console.log(`[text ${user.username}/${npc.id}] glossary -> ${event.entries.length} entree(s)${event.error ? ` (${event.error})` : ""}`);
    });
    return true;
  }

  if (ctrl.type === "clear_history") {
    // Reset du jeu : le client demande l'effacement de tout l'historique de chat du joueur.
    store
      .clearHistory(user.id)
      .then(() => console.log(`[text ${user.username}/${npc.id}] clear_history -> historique efface`))
      .catch((err) => console.error(`[text ${user.username}/${npc.id}] clear_history failed:`, (err as Error)?.message ?? err));
    resetVillage(user.id, villageId);
    clearConversation(user.id);
    return true;
  }

  // JSON avec un champ type inconnu : controle mal forme, on ne le donne jamais au LLM.
  console.warn(`[text ${user.username}/${npc.id}] message de controle inconnu ignore: ${ctrl.type}`);
  return true;
}

function handleAudioConnection(clientWs: WebSocket, user: AuthenticatedUser, npc: Npc, member: VillageMembership | null): void {
  console.log(`Client connected to audio endpoint (user: ${user.username}, npc: ${npc.id})`);
  startHeartbeat(clientWs);

  const pipeline = new VoicePipeline(clientWs, user, npc, {
    deepgramKey: process.env.DEEPGRAM_API_KEY,
    debugAudioDump: process.env.DEBUG_AUDIO_DUMP === "1",

    ttsProvider: process.env.TTS_PROVIDER || "cartesia",
    elevenlabsKey: process.env.ELEVENLABS_API_KEY,
    elevenlabsVoiceId: npc.voiceId || process.env.ELEVENLABS_VOICE_ID,
    cartesiaKey: process.env.CARTESIA_API_KEY,
    cartesiaVoiceId: npc.voiceId || process.env.CARTESIA_VOICE_ID,
    cartesiaModel: npc.ttsModel || process.env.CARTESIA_MODEL || "sonic-3.6",
    ttsLanguageCode: process.env.TTS_LANGUAGE_CODE || "fr",

    openaiKey: OPENAI_API_KEY,
    llmApiKey: process.env.LLM_API_KEY || process.env.GROQ_API_KEY,
    llmModel: resolveChatModels(npc).groqModel,
    openaiModel: resolveChatModels(npc).openaiModel,
    llmBaseUrl: process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1",

    villageMember: member,
  });

  pipeline.start().catch((err) => {
    console.error(`[pipeline ${user.username}] failed to start:`, err);
    try {
      clientWs.send(JSON.stringify({ type: "error", message: `pipeline start: ${(err as Error)?.message ?? err}` }));
    } catch { /* ignore */ }
    try { clientWs.close(); } catch { /* ignore */ }
  });

  clientWs.on("message", (message) => {
    const str = message.toString();
    if (str === "COMMIT" || str.includes("COMMIT")) {
      pipeline.onClientCommit();
      return;
    }
    if (str.startsWith("{")) {
      try {
        const ctrl = JSON.parse(str) as { type?: string };
        if (ctrl && typeof ctrl.type === "string") {
          if (ctrl.type === "audio_config") {
            void pipeline.onClientAudioConfig(ctrl as { sample_rate?: number; device?: string; bluetooth_hfp?: boolean });
            return;
          }
        }
      } catch { /* fall through — treat as audio */ }
    }
    if (str.length < 100) return;
    try {
      const pcm = Buffer.from(str, "base64");
      if (pcm.length > 0) pipeline.onClientAudio(pcm);
    } catch (err) {
      console.warn(`[pipeline ${user.username}] audio decode error:`, (err as Error)?.message ?? err);
    }
  });

  clientWs.on("close", () => {
    console.log(`Client disconnected from audio endpoint (user: ${user.username}, npc: ${npc.id})`);
    pipeline.shutdown();
  });

  clientWs.on("error", (err) => {
    console.log(`Audio client WebSocket error: ${(err as Error)?.message ?? err}`);
    pipeline.shutdown();
  });
}

function main(): void {
  const questGenerator = new QuestGenerator();
  const questStore = new QuestStore();
  const router = new HttpRouter();

  router.get("/health", (context) => {
    sendJson(context.response, 200, { status: "ok", service: "nidalheim-game" });
  });
  registerQuestRoutes(router, { questGenerator, questStore });

  const server = http.createServer((req, res) => {
    const ip = req.socket.remoteAddress;
    void router.handle(req, res).then((handled) => {
      if (handled) return;

      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      if (url.pathname === "/text" || url.pathname === "/audio") {
        console.log(`[http ${ip}] ${req.method} ${req.url} - not a WebSocket upgrade, rejecting`);
        res.writeHead(426, { "Content-Type": "text/plain", "Upgrade": "websocket" });
        res.end("Upgrade Required");
        return;
      }

      sendJson(res, 404, { error: "Not Found" });
    }).catch((err) => {
      console.error("[http] request failed:", err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal Server Error" });
      }
    });
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const ip = request.socket.remoteAddress;
    const fwd = request.headers["x-forwarded-for"];
    const clientIp = typeof fwd === "string" && fwd.length > 0 ? fwd.split(",")[0].trim() : ip;
    const url = new URL(request.url ?? "", `http://${request.headers.host}`);
    const path = url.pathname;
    const token = url.searchParams.get("token");
    const npcIdParam = url.searchParams.get("npc");

    console.log(`[upgrade ${clientIp}] ${request.method} ${request.url} (host=${request.headers.host})`);

    if (!token) {
      console.log(`[auth ${clientIp}] REJECTED ${path}: missing token`);
      socket.destroy();
      return;
    }

    const tokenPreview = `${token.slice(0, 12)}…${token.slice(-6)}`;
    let payload: ReturnType<typeof verifyToken>;
    try {
      payload = verifyToken(token);
    } catch (err) {
      console.log(`[auth ${clientIp}] REJECTED ${path}: invalid token (${tokenPreview}) — ${(err as Error).message}`);
      socket.destroy();
      return;
    }

    const user = userFromJwtPayload(payload);

    let npc: Npc;
    try {
      npc = await getNpc(npcIdParam);
    } catch (err) {
      console.log(`[auth ${clientIp}] REJECTED ${path}: npc lookup failed — ${(err as Error).message}`);
      socket.destroy();
      return;
    }

    console.log(`[auth ${clientIp}] OK ${path} user=${user.username} npc=${npc.id} token=${tokenPreview}`);

    const member = path === "/text" || path === "/audio" ? await resolveMembership(user.id, npc.id) : null;

    if (path === "/text") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        void handleTextConnection(ws, user, npc, member);
      });
    } else if (path === "/audio") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        handleAudioConnection(ws, user, npc, member);
      });
    } else {
      console.log(`[auth ${clientIp}] REJECTED ${path}: unknown endpoint (user=${user.username})`);
      socket.destroy();
    }
  });

  const port = Number(process.env.PORT) || 3002;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Internal binding: ws://localhost:${port}`);

    console.log(`Available endpoints:`);
    console.log(`/text`);
    console.log(`/audio`);
  });

  process.on("SIGINT", () => {
    console.log("Stopping WebSocket server.");
    server.close(() => {
      console.log("Server stopped.");
      process.exit(0);
    });
  });
}

main();
