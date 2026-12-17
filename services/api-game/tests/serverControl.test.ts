import { jest } from "@jest/globals";
import { randomBytes } from "node:crypto";
import net from "node:net";
import jwt from "jsonwebtoken";
import WebSocket from "ws";
import { HEARTBEAT_INTERVAL_MS } from "../src/heartbeat.js";

/**
 * Complement de server.test.ts : ce que `src/index.ts` fait des messages de controle du village,
 * des erreurs de socket, de l'arret du serveur, et le cablage du battement de coeur (`startHeartbeat`).
 * Memes vrais sockets et meme pool simule ; ici le village (`villageService`, `villageConversation`) est
 * remplace par des espions pour verifier l'aiguillage, la logique des missions tourne pour de vrai.
 */

const SECRET = randomBytes(32).toString("base64");
process.env.JWT_SECRET = SECRET;

jest.unstable_mockModule("dotenv", () => ({ config: () => ({ parsed: {} }), default: { config: () => ({ parsed: {} }) } }));
jest.unstable_mockModule("../src/db.js", () => ({
  getPool: () => ({
    query: async (text: string) => {
      if (/FROM npcs/.test(text)) {
        return { rows: [{ id: "default", name: "Olaf", system_prompt: "Tu es Olaf.", voice_id: "v", tts_model: null, llm_model: null }], rowCount: 1 };
      }
      throw new Error(`fake db: requete non prevue par ce test : ${text}`);
    },
  }),
}));

type Msg = { role: string; content: string };
const respond = jest.fn<(messages: Msg[], options: unknown) => Promise<string>>(async () => "Skal, voyageur.");
jest.unstable_mockModule("../src/providers/chatEngine.js", () => ({ ChatEngine: class { respond = respond; } }));

const appendTurn = jest.fn<(...args: unknown[]) => Promise<void>>(async () => {});
const clearHistory = jest.fn<(userId: string) => Promise<void>>(async () => {});
jest.unstable_mockModule("../src/conversationStore.js", () => ({
  ConversationStore: class { loadRecent = async () => [] as Msg[]; appendTurn = appendTurn; clearHistory = clearHistory; },
}));

const handleWorldSync = jest.fn((..._args: unknown[]) => true);
const handleVillageEvent = jest.fn((..._args: unknown[]) => true);
const resetVillage = jest.fn((..._args: unknown[]) => {});
jest.unstable_mockModule("../src/villageService.js", () => ({
  afterVillageTurn: () => {},
  handleVillageEvent,
  handleWorldSync,
  loadVillageView: async () => null,
  onTextClosed: () => {},
  onTextConnected: async () => {},
  resetVillage,
  resolveMembership: async () => null,
}));

const handleSay = jest.fn<(channel: { userId: string; kind: string; sendEvent: (e: Record<string, unknown>) => void }, raw: unknown) => Promise<boolean>>(async () => true);
const setRouting = jest.fn((..._args: unknown[]) => {});
const clearConversation = jest.fn((..._args: unknown[]) => {});
jest.unstable_mockModule("../src/villageConversation.js", () => ({
  clearConversation,
  handleSay,
  parseRouting: (raw: { to?: unknown }) => (typeof raw.to === "string" ? { to: raw.to, hearers: [], at: 0 } : null),
  setRouting,
}));

const pipelines: { shutdown: jest.Mock }[] = [];
const pipelineConfigs: { sessionId?: string }[] = [];
jest.unstable_mockModule("../src/voicePipeline.js", () => ({
  VoicePipeline: class {
    start = async () => {};
    onClientCommit = () => {};
    onClientAudioConfig = async () => {};
    onClientAudio = () => {};
    shutdown = jest.fn();
    constructor(_ws?: unknown, _user?: unknown, _npc?: unknown, config?: { sessionId?: string }) {
      pipelines.push(this);
      pipelineConfigs.push(config ?? {});
    }
  },
}));

let wsUrl: string;
let server: import("node:http").Server;
let baseUrl: string;
const realSetInterval = globalThis.setInterval;

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

beforeAll(async () => {
  const port = await freePort();
  process.env.PORT = String(port);
  wsUrl = `ws://127.0.0.1:${port}`;
  baseUrl = `http://127.0.0.1:${port}`;
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  // Le battement de coeur reel est de 30 s : on raccourcit CE delai-la, le code de heartbeat.ts reste le vrai.
  jest.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) =>
    realSetInterval(fn, ms === HEARTBEAT_INTERVAL_MS ? 100 : ms, ...rest)) as typeof setInterval);
  ({ server } = await import("../src/index.js"));
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  jest.restoreAllMocks();
});

const opened: WebSocket[] = [];
beforeEach(() => {
  pipelines.length = 0;
  pipelineConfigs.length = 0;
  respond.mockClear();
  for (const m of [appendTurn, clearHistory, handleWorldSync, handleVillageEvent, resetVillage, handleSay, setRouting, clearConversation]) m.mockClear();
});
afterEach(() => {
  for (const ws of opened.splice(0)) ws.terminate();
});

const PLAYER = { sub: "11111111-1111-4111-8111-111111111111", username: "eirik", role: "player" };
const token = () => jwt.sign(PLAYER, SECRET, { algorithm: "HS256", expiresIn: "15m" });

const inbox = new WeakMap<WebSocket, string[]>();
async function connected(path: string, options: WebSocket.ClientOptions = {}): Promise<WebSocket> {
  const ws = new WebSocket(`${wsUrl}${path}`, options);
  opened.push(ws);
  const queue: string[] = [];
  inbox.set(ws, queue);
  ws.on("message", (data) => queue.push(data.toString()));
  await new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); });
  return ws;
}

async function until(condition: () => boolean, what: string, tries = 100): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`delai depasse : ${what}`);
}

const closed = (ws: WebSocket) => new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
const send = (ws: WebSocket, obj: object) => ws.send(JSON.stringify(obj));

/** Trame invalide (bit RSV1 sans extension negociee) : le recepteur du serveur emet "error" sur sa socket. */
function sendProtocolViolation(ws: WebSocket): void {
  (ws as unknown as { _socket: net.Socket })._socket.write(Buffer.from([0xc1, 0x80, 0, 0, 0, 0]));
}

describe("battement de coeur cable dans index.ts", () => {
  it.each(["/text", "/audio"])("%s : un client qui ne repond jamais au ping est coupe par le serveur", async (path) => {
    const ws = await connected(`${path}?token=${token()}`, { autoPong: false });
    const pings: number[] = [];
    ws.on("ping", () => pings.push(Date.now()));
    await Promise.race([closed(ws), new Promise((_, reject) => setTimeout(() => reject(new Error("client jamais coupe")), 3000))]);
    expect(pings.length).toBeGreaterThanOrEqual(1);
  });

  it("un client qui repond aux pings reste connecte bien au-dela de deux intervalles", async () => {
    const ws = await connected(`/text?token=${token()}`);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("messages de controle du canal texte", () => {
  it("world_sync : transmis au village avec le joueur du jeton et le PNJ de la connexion", async () => {
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "world_sync", places: [] });
    await until(() => handleWorldSync.mock.calls.length === 1, "world_sync");
    expect(handleWorldSync.mock.calls[0].slice(0, 2)).toEqual([PLAYER.sub, "default"]);
    expect(handleWorldSync.mock.calls[0][2]).toMatchObject({ type: "world_sync" });
    expect(respond).not.toHaveBeenCalled();
  });

  it("say : evenements renvoyes au client, une forme inconnue est ignoree sans planter, jamais envoye au LLM", async () => {
    handleSay.mockImplementationOnce(async (channel) => { channel.sendEvent({ type: "npc_line", text: "Skal" }); return true; });
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "say", to: "sigrid", text: "Bonjour" });
    await until(() => (inbox.get(ws) ?? []).length === 1, "evenement du say");
    expect(JSON.parse(inbox.get(ws)![0])).toEqual({ type: "npc_line", text: "Skal" });
    expect(handleSay.mock.calls[0][0]).toMatchObject({ userId: PLAYER.sub, kind: "text" });

    handleSay.mockResolvedValueOnce(false);
    send(ws, { type: "say" });
    handleSay.mockRejectedValueOnce(new Error("village en panne"));
    send(ws, { type: "say", to: "sigrid", text: "Encore" });
    await until(() => handleSay.mock.calls.length === 3, "say suivants");
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(respond).not.toHaveBeenCalled();
  });

  it("speech_target : le routage valide est memorise, un routage invalide est ignore", async () => {
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "speech_target", to: "sigrid" });
    send(ws, { type: "speech_target" });
    send(ws, { type: "village_event", kind: "x" }); // barriere : traite apres les deux precedents
    await until(() => handleVillageEvent.mock.calls.length === 1, "barriere");
    expect(setRouting).toHaveBeenCalledTimes(1);
    expect(setRouting.mock.calls[0][0]).toBe(PLAYER.sub);
    expect(setRouting.mock.calls[0][1]).toMatchObject({ to: "sigrid" });
  });

  it("village_event : transmis au village avec le joueur du jeton, jamais au LLM, meme refuse", async () => {
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "village_event", kind: "festival" });
    handleVillageEvent.mockReturnValueOnce(false);
    send(ws, { type: "village_event", kind: "forme-inconnue" });
    await until(() => handleVillageEvent.mock.calls.length === 2, "village_event");
    expect(handleVillageEvent.mock.calls[0][0]).toBe(PLAYER.sub);
    expect(handleVillageEvent.mock.calls[0][1]).toMatchObject({ kind: "festival" });
    expect(respond).not.toHaveBeenCalled();
  });

  it("clear_history : le village et la conversation sont aussi remis a zero, meme si la base echoue", async () => {
    clearHistory.mockRejectedValueOnce(new Error("base indisponible"));
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "clear_history" });
    await until(() => resetVillage.mock.calls.length === 1, "reset du village");
    expect(resetVillage.mock.calls[0][0]).toBe(PLAYER.sub);
    expect(clearConversation).toHaveBeenCalledWith(PLAYER.sub);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("tour de chat : regles deterministes des missions", () => {
  it("une epreuve en attente est confiee par le code : evenement au client puis note systeme dans le prompt", async () => {
    const ws = await connected(`/text?token=${token()}`);
    send(ws, { type: "mission_sync", missions: [{ id: "m1", name: "Epreuve du feu", objectiveItemId: "Torch", objectiveDescription: "Rapporte une torche" }] });
    ws.send("Bonjour");
    await until(() => (inbox.get(ws) ?? []).length === 2, "evenement puis reponse");
    expect(JSON.parse(inbox.get(ws)![0])).toEqual({ type: "mission_started", missionId: "m1" });
    expect(inbox.get(ws)![1]).toBe("Skal, voyageur.");
    const messages = respond.mock.calls[0][0];
    expect(messages[messages.length - 1]).toMatchObject({ role: "system" });
    expect(messages[messages.length - 1].content).toContain("Epreuve du feu");
    // La note suit le message du joueur dans le prompt.
    expect(messages[messages.length - 2]).toEqual({ role: "user", content: "Bonjour" });
  });

  it("une sauvegarde d'historique qui echoue n'empeche pas la reponse ni les tours suivants", async () => {
    appendTurn.mockRejectedValueOnce(new Error("ecriture impossible"));
    const ws = await connected(`/text?token=${token()}`);
    ws.send("Un");
    await until(() => (inbox.get(ws) ?? []).length === 1, "premiere reponse");
    await until(() => appendTurn.mock.calls.length === 1, "tentative de sauvegarde");
    ws.send("Deux");
    await until(() => (inbox.get(ws) ?? []).length === 2, "seconde reponse");
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("erreurs de socket", () => {
  it("canal texte : une trame invalide coupe la connexion sans faire tomber le serveur", async () => {
    const ws = await connected(`/text?token=${token()}`);
    const done = closed(ws);
    sendProtocolViolation(ws);
    await done;
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
  });

  it("canal audio : une trame invalide arrete le pipeline vocal", async () => {
    const ws = await connected(`/audio?token=${token()}`);
    await until(() => pipelines.length === 1, "creation du pipeline");
    sendProtocolViolation(ws);
    await until(() => pipelines[0].shutdown.mock.calls.length >= 1, "arret du pipeline");
  });
});

// Dernier : l'arret ferme le serveur pour de bon.
describe("journalisation : identifiant de session", () => {
  const SID = /\b[0-9a-f]{8}\b/;
  const logged = () => jest.mocked(console.log).mock.calls.map((c) => c.join(" "));
  const sidOf = (line: string | undefined) => line?.match(SID)?.[0];

  it("/text : la meme session figure sur la ligne d'upgrade, d'authentification, de connexion et de chaque tour", async () => {
    jest.mocked(console.log).mockClear();
    const ws = await connected(`/text?token=${token()}`);
    ws.send("bonjour");
    await until(() => logged().some((l) => /^\[text [0-9a-f]{8} eirik\/default\] npc: /.test(l)), "la reponse du PNJ est journalisee");

    const upgrade = logged().find((l) => l.startsWith("[upgrade"));
    const auth = logged().find((l) => l.startsWith("[auth") && l.includes(" OK "));
    const connectedLine = logged().find((l) => l.startsWith("Client connected to text endpoint"));
    const turn = logged().find((l) => /^\[text [0-9a-f]{8} eirik\/default\] user: bonjour/.test(l));

    const sid = /session: ([0-9a-f]{8})/.exec(connectedLine ?? "")?.[1];
    expect(sid).toBeDefined();
    expect(upgrade).toContain(sid);
    expect(auth).toContain(sid);
    expect(turn).toContain(`[text ${sid} `);
    expect(logged().filter((l) => l.startsWith("[text ") && !l.includes(`[text ${sid} `))).toEqual([]);
  });

  it("deux connexions n'ont jamais la meme session", async () => {
    jest.mocked(console.log).mockClear();
    await connected(`/text?token=${token()}`);
    await connected(`/text?token=${token()}`);
    const sids = logged().filter((l) => l.startsWith("Client connected to text endpoint")).map((l) => /session: (\w+)/.exec(l)?.[1]);
    expect(sids).toHaveLength(2);
    expect(new Set(sids).size).toBe(2);
  });

  it("une connexion refusee a quand meme une session sur sa ligne de rejet", async () => {
    jest.mocked(console.log).mockClear();
    const ws = new WebSocket(`${wsUrl}/text?token=pas-un-jeton`);
    opened.push(ws);
    await new Promise((resolve) => ws.once("error", resolve));
    const rejected = logged().find((l) => l.startsWith("[auth") && l.includes("REJECTED"));
    expect(sidOf(rejected)).toBeDefined();
    expect(logged().find((l) => l.startsWith("[upgrade"))).toBeDefined();
  });

  it("/audio : le pipeline vocal recoit la session de la connexion, qu'il reprend dans ses journaux", async () => {
    jest.mocked(console.log).mockClear();
    await connected(`/audio?token=${token()}`);
    await until(() => pipelineConfigs.length === 1, "le pipeline est cree");
    const line = logged().find((l) => l.startsWith("Client connected to audio endpoint"));
    const sid = /session: ([0-9a-f]{8})/.exec(line ?? "")?.[1];
    expect(sid).toBeDefined();
    expect(pipelineConfigs[0].sessionId).toBe(sid);
  });
});

describe("arret du serveur", () => {
  it("SIGTERM : ferme les clients avec le code 1001 puis quitte avec le code 0", async () => {
    const exit = jest.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const ws = await connected(`/text?token=${token()}`);
    const code = closed(ws);
    process.emit("SIGTERM");
    expect(await code).toBe(1001);
    await until(() => exit.mock.calls.length === 1, "process.exit");
    expect(exit).toHaveBeenCalledWith(0);
  });
});
