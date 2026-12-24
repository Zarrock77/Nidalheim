import { jest } from "@jest/globals";
import { randomBytes } from "node:crypto";
import net from "node:net";
import jwt from "jsonwebtoken";
import WebSocket from "ws";

/**
 * Test d'integration du serveur WebSocket (`src/index.ts`) : de VRAIS clients `ws` se connectent a un VRAI
 * serveur HTTP sur un port libre. C'est la porte d'entree de la voie vocale : authentification du joueur,
 * choix du PNJ, aiguillage `/text` et `/audio`, messages de controle.
 *
 * Remplaces : Postgres (faux pool : table `npcs`), le moteur de chat et le pipeline vocal (aucun appel aux
 * fournisseurs payants), l'historique et le glossaire (testes dans leurs propres suites), la generation
 * de donjon, et dotenv (le `infra/.env` local ne doit pas fuiter dans le test). Tournent pour de vrai :
 * `index.ts`, `npcStore` (dont le repli sur `default`), la verification JWT, `missionState`,
 * `missionTool`, `systemPrompt`, le routeur HTTP.
 */

// Aucune valeur ressemblant a un secret dans le depot : gitleaks scanne l'historique.
const SECRET = randomBytes(32).toString("base64");
process.env.JWT_SECRET = SECRET;

const NPCS: Record<string, { id: string; name: string; system_prompt: string; voice_id: string | null; tts_model: string | null; llm_model: string | null }> = {
  default: { id: "default", name: "Olaf", system_prompt: "Tu es Olaf, forgeron du village.", voice_id: "voix-olaf", tts_model: null, llm_model: null },
  sigrid: { id: "sigrid", name: "Sigrid", system_prompt: "Tu es Sigrid, gardienne du donjon.", voice_id: "voix-sigrid", tts_model: "sonic-3", llm_model: null },
};
let dbDown = false;
const npcQueries: string[] = [];

jest.unstable_mockModule("dotenv", () => ({ config: () => ({ parsed: {} }), default: { config: () => ({ parsed: {} }) } }));
jest.unstable_mockModule("../src/db.js", () => ({
  getPool: () => ({
    query: async (text: string, values: unknown[] = []) => {
      if (dbDown) throw new Error("connect ECONNREFUSED");
      if (/FROM npcs/.test(text)) {
        npcQueries.push(values[0] as string);
        const row = NPCS[values[0] as string];
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      throw new Error(`fake db: requete non prevue par ce test : ${text}`);
    },
  }),
}));

type Msg = { role: string; content: string };
const respond = jest.fn<(messages: Msg[], options: unknown) => Promise<string>>(async () => "Skal, voyageur.");
jest.unstable_mockModule("../src/providers/chatEngine.js", () => ({ ChatEngine: class { respond = respond; } }));

const loadRecent = jest.fn(async () => [] as Msg[]);
const append = jest.fn(async (..._args: unknown[]) => {});
const clearHistory = jest.fn(async (_userId: string) => {});
jest.unstable_mockModule("../src/conversationStore.js", () => ({
  ConversationStore: class { loadRecent = loadRecent; append = append; clearHistory = clearHistory; },
}));

const loadGlossaryEvent = jest.fn(async (_store: unknown, _userId: string) => ({ type: "glossary", entries: [{ npcId: "default" }] }));
jest.unstable_mockModule("../src/glossaryStore.js", () => ({ GlossaryStore: class {}, loadGlossaryEvent }));

const generateDungeonExtension = jest.fn(async (_plan: unknown, _items: unknown) => ({ ok: true, extension: { rooms: 1 } as unknown, error: "" }));
jest.unstable_mockModule("../src/dungeonExpansion.js", () => ({ generateDungeonExtension }));

type PipelineSpy = {
  config: Record<string, unknown>;
  npcId: string;
  start: jest.Mock<() => Promise<void>>;
  onClientCommit: jest.Mock;
  onClientAudioConfig: jest.Mock;
  onClientAudio: jest.Mock;
  shutdown: jest.Mock;
};
const pipelines: PipelineSpy[] = [];
let pipelineStartFails = false;
jest.unstable_mockModule("../src/voicePipeline.js", () => ({
  VoicePipeline: class {
    constructor(_ws: unknown, _user: unknown, npc: { id: string }, config: Record<string, unknown>) {
      const spy: PipelineSpy = {
        config,
        npcId: npc.id,
        start: jest.fn(async () => { if (pipelineStartFails) throw new Error("deepgram injoignable"); }),
        onClientCommit: jest.fn(),
        onClientAudioConfig: jest.fn(async () => {}),
        onClientAudio: jest.fn(),
        shutdown: jest.fn(),
      };
      pipelines.push(spy);
      return spy as unknown as object;
    }
  },
}));

let baseUrl: string;
let wsUrl: string;
let server: import("node:http").Server;
let invalidateAll: () => void;

/** Port libre : `index.ts` lit PORT au chargement (0 y vaut 3002, d'ou ce detour). */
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
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}`;
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  ({ server } = await import("../src/index.js"));
  ({ invalidateAll } = await import("../src/npcStore.js"));
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  jest.restoreAllMocks();
});

const opened: WebSocket[] = [];
beforeEach(() => {
  dbDown = false;
  pipelineStartFails = false;
  npcQueries.length = 0;
  pipelines.length = 0;
  invalidateAll();
  respond.mockReset();
  respond.mockImplementation(async () => "Skal, voyageur.");
  for (const m of [loadRecent, append, clearHistory, loadGlossaryEvent, generateDungeonExtension]) m.mockClear();
});
afterEach(() => {
  for (const ws of opened.splice(0)) ws.terminate();
});

const PLAYER = { sub: "11111111-1111-4111-8111-111111111111", username: "eirik", role: "player" };
const token = (payload: object = PLAYER, secret = SECRET, options: jwt.SignOptions = { expiresIn: "15m" }) =>
  jwt.sign(payload, secret, { algorithm: "HS256", ...options });

// Messages recus par client, mis en file des la creation : le serveur peut parler avant que le test n'ecoute.
const inbox = new WeakMap<WebSocket, { queue: string[]; waiters: ((m: string) => void)[] }>();

/** Ouvre un client ; resout sur `open`, ou sur l'erreur si le serveur refuse la poignee de main. */
function connect(path: string): Promise<{ ws: WebSocket; error?: Error }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${wsUrl}${path}`);
    opened.push(ws);
    const box = { queue: [] as string[], waiters: [] as ((m: string) => void)[] };
    inbox.set(ws, box);
    ws.on("message", (data) => {
      const waiter = box.waiters.shift();
      if (waiter) waiter(data.toString());
      else box.queue.push(data.toString());
    });
    ws.once("open", () => resolve({ ws }));
    ws.once("error", (error) => resolve({ ws, error }));
  });
}

async function connected(path: string): Promise<WebSocket> {
  const { ws, error } = await connect(path);
  if (error) throw error;
  return ws;
}

function nextMessage(ws: WebSocket): Promise<string> {
  const box = inbox.get(ws)!;
  const queued = box.queue.shift();
  return queued !== undefined ? Promise.resolve(queued) : new Promise((resolve) => box.waiters.push(resolve));
}

/** Attend qu'une condition devienne vraie (les effets d'un message arrivent apres son envoi). */
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`delai depasse : ${what}`);
}

/** Envoie un tour de chat et rend la reponse du PNJ, ce qui garantit que les messages precedents sont traites. */
async function chat(ws: WebSocket, text: string): Promise<string> {
  const reply = nextMessage(ws);
  ws.send(text);
  return reply;
}

describe("authentification a la poignee de main", () => {
  it("refuse une connexion sans jeton", async () => {
    const { error } = await connect("/text?npc=default");
    expect(error).toBeDefined();
    expect(npcQueries).toEqual([]);
  });

  it("refuse un jeton signe avec un autre secret", async () => {
    const { error } = await connect(`/text?token=${token(PLAYER, randomBytes(32).toString("base64"))}`);
    expect(error).toBeDefined();
  });

  it("refuse un jeton expire", async () => {
    const expired = token({ ...PLAYER, exp: Math.floor(Date.now() / 1000) - 60 }, SECRET, {});
    const { error } = await connect(`/text?token=${expired}`);
    expect(error).toBeDefined();
  });

  it("refuse un jeton signe avec un autre algorithme que HS256", async () => {
    const hs512 = jwt.sign(PLAYER, SECRET, { algorithm: "HS512" });
    const { error } = await connect(`/text?token=${hs512}`);
    expect(error).toBeDefined();
  });

  it("refuse un chemin inconnu, meme avec un jeton valide", async () => {
    const { error } = await connect(`/admin?token=${token()}`);
    expect(error).toBeDefined();
  });

  it("refuse la connexion si la base des PNJ est injoignable", async () => {
    dbDown = true;
    const { error } = await connect(`/text?token=${token()}&npc=sigrid`);
    expect(error).toBeDefined();
  });

  it("accepte un jeton valide et ouvre le canal texte", async () => {
    const ws = await connected(`/text?token=${token()}&npc=sigrid`);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("choix du PNJ", () => {
  it("parle au PNJ demande", async () => {
    const ws = await connected(`/text?token=${token()}&npc=sigrid`);
    await chat(ws, "Bonjour");
    expect(respond.mock.calls[0][0][0].content).toContain("Tu es Sigrid");
  });

  it("un PNJ inconnu retombe sur le PNJ par defaut", async () => {
    const ws = await connected(`/text?token=${token()}&npc=fantome`);
    await chat(ws, "Bonjour");
    expect(npcQueries).toEqual(["fantome", "default"]);
    expect(respond.mock.calls[0][0][0].content).toContain("Tu es Olaf");
    // Le tour est range sous l'identifiant RESOLU, pas sous celui demande.
    await until(() => append.mock.calls.length === 2, "sauvegarde du tour");
    expect(append.mock.calls[0].slice(0, 2)).toEqual([PLAYER.sub, "default"]);
  });

  it("sans parametre npc, le PNJ par defaut repond", async () => {
    const ws = await connected(`/text?token=${token()}`);
    await chat(ws, "Bonjour");
    expect(npcQueries).toEqual(["default"]);
  });
});

describe("battement de coeur", () => {
  it("le serveur repond au ping du client", async () => {
    const ws = await connected(`/text?token=${token()}`);
    const pong = new Promise<string>((resolve) => ws.once("pong", (data) => resolve(data.toString())));
    ws.ping("ping-1");
    expect(await pong).toBe("ping-1");
  });
});

describe("canal texte", () => {
  it("un tour : historique, prompt du PNJ, reponse, sauvegarde sous le joueur du jeton", async () => {
    loadRecent.mockResolvedValueOnce([{ role: "assistant", content: "Encore toi ?" }]);
    const ws = await connected(`/text?token=${token()}&npc=sigrid`);

    expect(await chat(ws, "  Ou est le donjon ?  ")).toBe("Skal, voyageur.");

    const messages = respond.mock.calls[0][0];
    expect(messages[0].role).toBe("system");
    expect(messages).toContainEqual({ role: "assistant", content: "Encore toi ?" });
    expect(messages).toContainEqual({ role: "user", content: "Ou est le donjon ?" });
    await until(() => append.mock.calls.length === 2, "sauvegarde du tour");
    expect(append.mock.calls).toEqual([
      [PLAYER.sub, "sigrid", "user", "Ou est le donjon ?", "text"],
      [PLAYER.sub, "sigrid", "assistant", "Skal, voyageur.", "text"],
    ]);
    expect(loadRecent.mock.invocationCallOrder[0]).toBeLessThan(append.mock.invocationCallOrder[0]);
    expect(append.mock.invocationCallOrder[0]).toBeLessThan(respond.mock.invocationCallOrder[0]);
  });

  it("une panne de l'historique n'empeche pas de repondre", async () => {
    loadRecent.mockRejectedValueOnce(new Error("base indisponible"));
    const ws = await connected(`/text?token=${token()}`);
    expect(await chat(ws, "Bonjour")).toBe("Skal, voyageur.");
  });

  it("une panne du LLM renvoie un message d'erreur et ne garde que la replique du joueur", async () => {
    respond.mockRejectedValueOnce(new Error("OpenAI et Groq en panne"));
    const ws = await connected(`/text?token=${token()}`);
    expect(await chat(ws, "Bonjour")).toBe("Error generating response.");
    expect(append.mock.calls.map((c) => c[2])).toEqual(["user"]);
  });

  it("les messages de controle ne partent jamais au LLM", async () => {
    const ws = await connected(`/text?token=${token()}`);
    ws.send(JSON.stringify({ type: "mission_sync", missions: [] }));
    ws.send(JSON.stringify({ type: "player_sync", level: 3, maxLevel: 10 }));
    ws.send(JSON.stringify({ type: "inventory_sync", items: [{ id: "Waterskin", quantity: 5 }] }));
    ws.send(JSON.stringify({ type: "commande_inconnue" }));
    ws.send("   ");
    await chat(ws, "Bonjour");

    expect(respond).toHaveBeenCalledTimes(1);
    const prompt = respond.mock.calls[0][0][0].content;
    // Le niveau pousse par player_sync arrive bien jusqu'au prompt du PNJ.
    expect(prompt).toContain("3");
  });

  it("un texte qui commence par une accolade sans etre du JSON reste un message de chat", async () => {
    const ws = await connected(`/text?token=${token()}`);
    await chat(ws, "{pas du json");
    expect(respond.mock.calls[0][0]).toContainEqual({ role: "user", content: "{pas du json" });
  });

  it("clear_history efface l'historique du joueur du jeton", async () => {
    const ws = await connected(`/text?token=${token()}`);
    ws.send(JSON.stringify({ type: "clear_history" }));
    await until(() => clearHistory.mock.calls.length === 1, "effacement de l'historique");
    expect(clearHistory).toHaveBeenCalledWith(PLAYER.sub);
  });

  it("glossary_request renvoie l'evenement du glossaire du joueur", async () => {
    const ws = await connected(`/text?token=${token()}`);
    const reply = nextMessage(ws);
    ws.send(JSON.stringify({ type: "glossary_request" }));
    expect(JSON.parse(await reply)).toEqual({ type: "glossary", entries: [{ npcId: "default" }] });
    expect(loadGlossaryEvent.mock.calls[0][1]).toBe(PLAYER.sub);
  });

  it("dungeon_expand : une seule generation a la fois par joueur, resultat renvoye au client", async () => {
    let finish: (value: { ok: boolean; extension: unknown; error: string }) => void = () => {};
    generateDungeonExtension.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const ws = await connected(`/text?token=${token()}`);

    const expand = { type: "dungeon_expand", plan: { rooms: [] }, items: [{ id: "Torch", name: "Torche" }, { name: "sans id" }] };
    ws.send(JSON.stringify(expand));
    await until(() => generateDungeonExtension.mock.calls.length === 1, "lancement de la generation");
    ws.send(JSON.stringify(expand)); // ignore : la premiere tourne encore
    await chat(ws, "Bonjour"); // le second dungeon_expand est forcement traite apres ce tour
    expect(generateDungeonExtension).toHaveBeenCalledTimes(1);
    // Les objets sans identifiant sont ecartes du catalogue.
    expect(generateDungeonExtension.mock.calls[0][1]).toEqual([{ id: "Torch", name: "Torche" }]);

    const event = nextMessage(ws);
    finish({ ok: true, extension: { rooms: 2 }, error: "" });
    expect(JSON.parse(await event)).toEqual({ type: "dungeon_extension", ok: true, extension: { rooms: 2 }, error: "" });

    // Une fois la premiere terminee, une nouvelle demande est acceptee ; un crash est rendu proprement.
    generateDungeonExtension.mockRejectedValueOnce(new Error("LLM en panne"));
    const failed = nextMessage(ws);
    ws.send(JSON.stringify(expand));
    expect(JSON.parse(await failed)).toEqual({ type: "dungeon_extension", ok: false, extension: null, error: "erreur interne" });
  });
});

describe("canal audio", () => {
  it("demarre le pipeline vocal avec la voix du PNJ et lui aiguille les messages du client", async () => {
    const ws = await connected(`/audio?token=${token()}&npc=sigrid`);
    await until(() => pipelines.length === 1, "creation du pipeline");
    const pipeline = pipelines[0];
    expect(pipeline.npcId).toBe("sigrid");
    expect(pipeline.config).toMatchObject({ cartesiaVoiceId: "voix-sigrid", cartesiaModel: "sonic-3" });
    expect(pipeline.start).toHaveBeenCalled();

    ws.send(JSON.stringify({ type: "audio_config", sample_rate: 16000 }));
    ws.send("COMMIT");
    ws.send("trop court"); // moins de 100 caracteres : ignore
    const pcm = Buffer.alloc(120, 7);
    ws.send(pcm.toString("base64"));
    await until(() => pipeline.onClientAudio.mock.calls.length === 1, "audio transmis");

    expect(pipeline.onClientAudioConfig).toHaveBeenCalledWith({ type: "audio_config", sample_rate: 16000 });
    expect(pipeline.onClientCommit).toHaveBeenCalledTimes(1);
    expect(pipeline.onClientAudio.mock.calls[0][0]).toEqual(pcm);

    ws.close();
    await until(() => pipeline.shutdown.mock.calls.length > 0, "arret du pipeline a la fermeture");
  });

  it("un pipeline qui ne demarre pas previent le client et ferme la connexion", async () => {
    pipelineStartFails = true;
    const { ws } = await connect(`/audio?token=${token()}`);
    // Le serveur ferme la connexion ; le message d'erreur est arrive avant.
    if (ws.readyState !== WebSocket.CLOSED) await new Promise((resolve) => ws.once("close", resolve));
    expect(JSON.parse(await nextMessage(ws))).toEqual({ type: "error", message: "pipeline start: deepgram injoignable" });
  });
});

describe("HTTP", () => {
  it("/health repond", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", service: "nidalheim-game" });
  });

  it("/text et /audio sans upgrade WebSocket : 426", async () => {
    for (const path of ["/text", "/audio"]) {
      const res = await fetch(`${baseUrl}${path}`);
      expect(res.status).toBe(426);
      expect(res.headers.get("upgrade")).toBe("websocket");
    }
  });

  it("route inconnue : 404", async () => {
    const res = await fetch(`${baseUrl}/nulle-part`);
    expect(res.status).toBe(404);
  });
});
