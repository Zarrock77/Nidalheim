import { jest } from "@jest/globals";
import type WebSocket from "ws";
import type { DecisionProvider } from "../src/villageDecision.js";
import type { Assignment, GateDecision, Instruction, JournalNote, VillageFact, VillageMessage, VillageStateRow } from "../src/villageTypes.js";
import { HRAFNBORG, HRAFNBORG_PLACE, HRAFNBORG_SLOTS, PLACES, ROLES, VILLAGE, VILLAGERS, seedAssignments, seedInstructions } from "./villageFixtures.js";

interface PlayerDb {
  state: VillageStateRow;
  assignments: Assignment[];
  instructions: Instruction[];
  messages: VillageMessage[];
  facts: VillageFact[];
  journal: JournalNote[];
  overrides: Map<string, string>;
}

const players = new Map<string, PlayerDb>();
let directoriesFail = false;
let secondVillage = false;
let nextId = 1;

function seeded(revision: number): PlayerDb {
  return { state: { day: 1, gate: null, revision }, assignments: seedAssignments(), instructions: seedInstructions(), messages: [], facts: [], journal: [], overrides: new Map() };
}

/** L'etat de Nidalheim porte le nom du joueur, celui d'un autre village celui des deux. */
function keyOf(userId: string, villageId: string): string {
  return villageId === "nidalheim" ? userId : `${userId}@${villageId}`;
}

function player(userId: string): PlayerDb {
  const p = players.get(userId);
  if (!p) throw new Error(`no state for ${userId}`);
  return p;
}

jest.unstable_mockModule("../src/villageStore.js", () => ({
  loadDirectories: async () => {
    if (directoriesFail) throw new Error("relation \"villages\" does not exist");
    return {
      byVillage: new Map([["nidalheim", { village: VILLAGE, roles: ROLES, villagers: VILLAGERS.map((v) => ({ ...v })) }], ...(secondVillage ? [["hrafnborg", HRAFNBORG] as const] : [])]),
      villageOfNpc: new Map([...VILLAGERS, ...(secondVillage ? HRAFNBORG.villagers : [])].map((v) => [v.id, v.villageId])),
      at: 0,
    };
  },
  invalidateDirectories: () => {},
  loadState: async (userId: string) => players.get(userId)?.state ?? null,
  ensureState: async (userId: string, villageId: string) => {
    const key = keyOf(userId, villageId);
    if (!players.has(key)) players.set(key, villageId === "nidalheim" ? seeded(1) : { ...seeded(1), assignments: HRAFNBORG_SLOTS.map((a) => ({ ...a })), instructions: [] });
    return { ...player(key).state };
  },
  resetForUser: async (userId: string, villageId: string) => {
    const key = keyOf(userId, villageId);
    const revision = (players.get(key)?.state.revision ?? 0) + 1;
    players.set(key, seeded(revision));
    return { ...player(key).state };
  },
  bumpState: async (userId: string, villageId: string, patch: { nextDay?: boolean; gate?: GateDecision | null } = {}) => {
    const state = player(keyOf(userId, villageId)).state;
    state.revision++;
    if (patch.nextDay) state.day++;
    if (patch.gate !== undefined) state.gate = patch.gate;
    return { ...state };
  },
  loadRoleOverrides: async (userId: string) => new Map(players.get(userId)?.overrides ?? []),
  setRoleOverride: async (userId: string, npcId: string, role: string) => { player(userId).overrides.set(npcId, role); },
  listAssignments: async (userId: string, villageId: string) => player(keyOf(userId, villageId)).assignments.map((a) => ({ ...a })),
  replaceAssignment: async (userId: string, villageId: string, input: { npc: string; place: string; from: number; to: number; label: string; issuedBy: string }) => {
    const p = player(keyOf(userId, villageId));
    const before = p.assignments.length;
    p.assignments = p.assignments.filter((a) => !(a.npc === input.npc && a.from < input.to && a.to > input.from));
    const assignment: Assignment = { id: `new-${nextId++}`, npc: input.npc, place: input.place, from: input.from, to: input.to, label: input.label, issuedBy: input.issuedBy, source: "llm" };
    p.assignments.push(assignment);
    return { replaced: before - (p.assignments.length - 1), assignment };
  },
  removeAssignment: async (userId: string, villageId: string, id: string) => {
    const p = player(keyOf(userId, villageId));
    const before = p.assignments.length;
    p.assignments = p.assignments.filter((a) => a.id !== id);
    return before - p.assignments.length;
  },
  listInstructions: async (userId: string, villageId: string) => player(keyOf(userId, villageId)).instructions.map((i) => ({ ...i })),
  insertInstruction: async (userId: string, villageId: string, input: { issuedBy: string; targetNpc: string | null; targetRole: string | null; text: string }) => {
    player(keyOf(userId, villageId)).instructions.push({ id: `new-${nextId++}`, ...input, source: "llm", createdAt: new Date() });
  },
  revokeInstruction: async (userId: string, villageId: string, id: string, issuedBy: string) => {
    const p = player(keyOf(userId, villageId));
    const before = p.instructions.length;
    p.instructions = p.instructions.filter((i) => !(i.id === id && i.issuedBy === issuedBy));
    return before - p.instructions.length;
  },
  listMessages: async (userId: string, villageId: string) => player(keyOf(userId, villageId)).messages.map((m) => ({ ...m })),
  insertMessage: async (userId: string, villageId: string, from: string, to: string, text: string, day: number) => {
    player(keyOf(userId, villageId)).messages.push({ id: `msg-${nextId++}`, from, to, text, day, createdAt: new Date(), handledAt: null });
  },
  markMessagesHandled: async (userId: string, ids: string[]) => {
    let n = 0;
    for (const m of player(userId).messages) {
      if (ids.includes(m.id) && m.handledAt === null) { m.handledAt = new Date(); n++; }
    }
    return n;
  },
  listFacts: async (userId: string, villageId: string) => player(keyOf(userId, villageId)).facts.map((f) => ({ ...f })),
  insertFact: async (userId: string, villageId: string, npc: string, kind: string, payload: Record<string, unknown>, day: number) => {
    player(keyOf(userId, villageId)).facts.push({ id: `fact-${nextId++}`, npc, kind, payload, day, createdAt: new Date() });
  },
  listJournal: async (userId: string, villageId: string, npcId: string, limit: number) => player(keyOf(userId, villageId)).journal.filter((n) => n.npc === npcId).slice(-limit),
  insertJournal: async (userId: string, villageId: string, npcId: string, day: number, text: string) => {
    player(keyOf(userId, villageId)).journal.push({ npc: npcId, day, text, createdAt: new Date() });
  },
}));

jest.unstable_mockModule("../src/npcStore.js", () => ({
  getNpc: async (id: string) => ({ id, name: id, systemPrompt: "", voiceId: null, ttsModel: null, llmModel: null }),
  invalidate: () => {},
  invalidateAll: () => {},
}));

const service = await import("../src/villageService.js");
const conversation = await import("../src/villageConversation.js");
const { resetVillageSockets } = await import("../src/villagePush.js");
const { resetWorlds } = await import("../src/villageWorld.js");
const { MissionState } = await import("../src/missionState.js");
const { villageSituationLines, villageStableLines } = await import("../src/villagePrompt.js");

interface Llm {
  provider: DecisionProvider;
  calls: Array<{ system: string; user: string }>;
  running: { now: number; max: number };
}

function llm(answer: (system: string, user: string) => unknown, delayMs = 0): Llm {
  const calls: Llm["calls"] = [];
  const running = { now: 0, max: 0 };
  const provider: DecisionProvider = {
    label: "fake",
    model: "fake-model",
    client: {
      chat: {
        completions: {
          create: async (args) => {
            const system = args.messages[0].content as string;
            const user = args.messages[1].content as string;
            calls.push({ system, user });
            running.now++;
            running.max = Math.max(running.max, running.now);
            if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
            running.now--;
            return { choices: [{ message: { content: JSON.stringify({ actions: answer(system, user) ?? [] }) } }] };
          },
        },
      },
    },
  };
  return { provider, calls, running };
}

function socket(readyState = 1): { ws: WebSocket; sent: Array<Record<string, any>> } {
  const sent: Array<Record<string, any>> = [];
  return { ws: { readyState, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket, sent };
}

async function settle(userId: string): Promise<void> {
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await service.whenVillageIdle(userId);
  }
}

const speaker = (system: string): string => /Tu es (\w+),/.exec(system)?.[1] ?? "?";
const SYNC = { type: "world_sync", hour: 10, isNight: false, gate: "closed", places: PLACES, npcs: [{ id: "ulf", place: "gate_winch", alive: true }, { id: "olaf", place: "gate_front_right", alive: true }] };

const savedEnv = { ...process.env };
let spies: Array<ReturnType<typeof jest.spyOn>> = [];

beforeEach(() => {
  players.clear();
  directoriesFail = false;
  secondVillage = false;
  nextId = 1;
  service.resetVillageService();
  conversation.resetConversations();
  resetVillageSockets();
  resetWorlds();
  delete process.env.VILLAGE_DECISIONS;
  delete process.env.VILLAGE_DECISIONS_PER_DAY;
  process.env.VILLAGE_SCENE_GATHER_MS = "0";
  process.env.VILLAGE_SPEECH_MS_PER_CHAR = "0";
  spies = [jest.spyOn(console, "log"), jest.spyOn(console, "warn"), jest.spyOn(console, "error")].map((s) => s.mockImplementation(() => {}));
});

afterEach(() => {
  for (const s of spies) s.mockRestore();
  process.env = { ...savedEnv };
});

describe("membership", () => {
  test("every villager of a role that gives missions shares one mission state", async () => {
    const olaf = await service.resolveMembership("u", "olaf");
    const sten = await service.resolveMembership("u", "sten");
    expect(olaf).toEqual({ villageId: "nidalheim", npcId: "olaf", role: "guard", givesMissions: true, missionKey: "village:nidalheim:role:guard" });
    expect(sten?.missionKey).toBe(olaf?.missionKey);
  });

  test("other villagers keep a mission state of their own and do not give missions", async () => {
    expect(await service.resolveMembership("u", "gunnar")).toEqual({ villageId: "nidalheim", npcId: "gunnar", role: "second", givesMissions: false, missionKey: "gunnar" });
  });

  test("a character outside the village has no membership", async () => {
    expect(await service.resolveMembership("u", "default")).toBeNull();
    expect(await service.resolveMembership("u", "sigrid")).toBeNull();
    expect(await service.loadVillageView("u", null)).toBeNull();
  });

  test("the role of a villager is the one this player's village gave him", async () => {
    players.set("u", seeded(1));
    player("u").overrides.set("sten", "second");
    expect((await service.resolveMembership("u", "sten"))?.role).toBe("second");
    expect((await service.resolveMembership("other", "sten"))?.role).toBe("guard");
  });

  test("a database without the village tables behaves as if there were no village", async () => {
    directoriesFail = true;
    expect(await service.resolveMembership("u", "olaf")).toBeNull();
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    expect(sent).toEqual([]);
  });
});

describe("village_state", () => {
  test("is sent at each text connection, whoever the player addresses, from the seed at first", async () => {
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "village_state", revision: 1, day: 1, village: { id: "nidalheim", name: "Nidalheim" }, gate: null });
    expect(sent[0].npcs).toHaveLength(12);
    expect(sent[0].assignments).toHaveLength(14);
    const again = socket();
    await service.onTextConnected("u", again.ws);
    expect(again.sent[0].revision).toBe(1);
    expect(player("u").assignments).toHaveLength(14);
  });

  test("a closed socket no longer receives the changes", async () => {
    const a = socket();
    const b = socket();
    await service.onTextConnected("u", a.ws);
    await service.onTextConnected("u", b.ws);
    service.onTextClosed("u", b.ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect(a.sent.at(-1)).toMatchObject({ type: "village_state", day: 2, revision: 2 });
    expect(b.sent).toHaveLength(1);
  });

  test("the view of a villager joins the stored state and the world the client described", async () => {
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", { ...SYNC, perception: { npc: "olaf", sees: [{ who: "player", distance: 2 }] } });
    const view = await service.loadVillageView("u", await service.resolveMembership("u", "olaf"));
    expect(view?.self.id).toBe("olaf");
    expect(view?.superior?.id).toBe("gunnar");
    expect(view?.world.places).toHaveLength(PLACES.length);
    expect(view?.world.perception?.sees).toEqual([{ who: "player", distance: 2 }]);
    expect(view?.snapshot.assignments).toHaveLength(14);
  });
});

describe("a second village", () => {
  const WORLD = {
    ...SYNC,
    places: [...PLACES, HRAFNBORG_PLACE],
    npcs: [...SYNC.npcs, { id: "asmund", place: "hrafnborg_forge", zone: "exterieur", alive: true }, { id: "orm", place: null, zone: "exterieur", alive: true }],
    player: { place: null, zone: "exterieur" },
  };

  beforeEach(() => {
    secondVillage = true;
  });

  test("its people and their hours reach the client, the day and the gate stay those of Nidalheim", async () => {
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    expect(sent[0]).toMatchObject({ revision: 1, day: 1, village: { id: "nidalheim" } });
    expect(sent[0].npcs).toHaveLength(14);
    expect(sent[0].npcs).toContainEqual({ id: "asmund", displayName: "Asmund", role: "hrafnborg_smith", roleLabel: "forgeron", reportsTo: null, home: "home_asmund" });
    expect(sent[0].assignments).toContainEqual({ id: "s-asmund", npc: "asmund", place: "hrafnborg_forge", from: 6, to: 18, label: "travail a la forge" });
  });

  test("a new day dawns everywhere, and a new game starts everywhere again", async () => {
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect([player("u").state.day, player("u@hrafnborg").state.day]).toEqual([2, 2]);
    service.resetVillage("u");
    await settle("u");
    expect([player("u").state.day, player("u@hrafnborg").state.day]).toEqual([1, 1]);
  });

  test("its people know their own places, and nothing of the great gate nor of the trial", async () => {
    await service.onTextConnected("u", socket().ws, new MissionState());
    service.handleWorldSync("u", "asmund", WORLD);
    const view = (await service.loadVillageView("u", await service.resolveMembership("u", "asmund")))!;
    expect(view.world.places.map((p) => p.id)).toEqual(["hrafnborg_forge"]);
    expect(view.traveller).toBeNull();
    const situation = [...villageStableLines(view), ...villageSituationLines(view)].join("\n");
    expect(situation).toContain("Tu te trouves ici : la forge.");
    expect(situation).not.toMatch(/porte|rempart|exterieur|Nidalheim/);
    const olaf = (await service.loadVillageView("u", await service.resolveMembership("u", "olaf")))!;
    expect(olaf.world.places).toHaveLength(PLACES.length);
    expect(olaf.world.gate).toBe("closed");
    expect(olaf.traveller).not.toBeNull();
  });

  test("what happens to one of them is a fact of his own village", async () => {
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "villager_attacked", npc: "asmund", params: { damage: 5 } });
    await settle("u");
    expect(player("u@hrafnborg").facts.map((f) => f.npc)).toEqual(["asmund"]);
    expect(player("u").facts).toEqual([]);
  });

  test("two of them who meet are asked what they do, as themselves", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "asmund", WORLD);
    service.handleVillageEvent("u", { type: "village_event", kind: "encounter", npc: "asmund", witnesses: [{ id: "orm", distance: 2 }] });
    await settle("u");
    expect(model.calls.length).toBeGreaterThan(0);
    expect(model.calls[0].system).toContain("Hrafnborg");
  });
});

describe("world_sync and village_event", () => {
  test("junk is refused without throwing", () => {
    expect(service.handleWorldSync("u", "olaf", { type: "nope" })).toBe(false);
    expect(service.handleWorldSync("u", "olaf", null)).toBe(false);
    expect(service.handleWorldSync("u", "olaf", { type: "world_sync" })).toBe(true);
    expect(service.handleVillageEvent("u", { type: "village_event", kind: "door_forced" })).toBe(false);
  });

  test("attendance is measured from the syncs and stored as a fact when the slot ends", async () => {
    await service.onTextConnected("u", socket().ws);
    const tick = (hour: number, place: string) => service.handleWorldSync("u", "olaf", { type: "world_sync", hour, npcs: [{ id: "olaf", place, alive: true }] });
    tick(6, "gate_front_right");
    tick(7, "gate_front_right");
    tick(8, "yard");
    tick(12, "yard");
    await settle("u");
    expect(player("u").facts).toEqual([
      expect.objectContaining({
        npc: "olaf",
        kind: "attendance",
        day: 1,
        payload: { assignment: "s-olaf", place: "gate_front_right", from: 6, to: 12, label: "garde devant la grande porte", observedHours: 2, presentHours: 1, share: 0.5 },
      }),
    ]);
  });

  test("an attack or a death on a villager is stored as a fact, strangers are ignored", async () => {
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "villager_attacked", npc: "sten", params: { damage: 25 } });
    service.handleVillageEvent("u", { type: "village_event", kind: "npc_killed", npc: "leif" });
    service.handleVillageEvent("u", { type: "village_event", kind: "npc_killed", npc: "bandit" });
    service.handleVillageEvent("u", { type: "village_event", kind: "villager_attacked" });
    await settle("u");
    expect(player("u").facts.map((f) => [f.npc, f.kind, f.payload, f.day])).toEqual([
      ["sten", "attacked", { damage: 25 }, 1],
      ["leif", "killed", {}, 1],
    ]);
  });
});

describe("decision moments", () => {
  test("day_started moves to the next day, then the chief decides before his second", async () => {
    const model = llm((system) => {
      if (speaker(system) === "Ragnvald") return [{ verb: "say_to", to: "gunnar", text: "Double la garde ce matin." }];
      return [{ verb: "assign", npc: "bjorn", place: "gate_front_right", from: 6, to: 12, label: "renfort devant la grande porte" }];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", SYNC);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");

    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Ragnvald", "Gunnar"]);
    expect(model.calls[0].user).toContain("C'est l'aube du jour 2.");
    expect(model.calls[1].system).toContain("« Double la garde ce matin. »");
    const p = player("u");
    expect(p.state.day).toBe(2);
    expect(p.messages).toEqual([expect.objectContaining({ from: "ragnvald", to: "gunnar", text: "Double la garde ce matin.", day: 2 })]);
    expect(p.messages[0].handledAt).not.toBeNull();
    expect(p.assignments.filter((a) => a.npc === "bjorn")).toEqual([
      expect.objectContaining({ id: "s-bjorn", from: 0, to: 6 }),
      expect.objectContaining({ place: "gate_front_right", from: 6, to: 12, issuedBy: "gunnar", source: "llm" }),
    ]);
    const states = sent.filter((m) => m.type === "village_state");
    expect(states.map((s) => s.revision)).toEqual([1, 2, 3]);
    expect(states[1].day).toBe(2);
    expect(states[2].assignments).toHaveLength(15);
  });

  test("an overlapping slot of the same villager is replaced", async () => {
    const model = llm((system) => (speaker(system) === "Gunnar" ? [{ verb: "assign", npc: "olaf", place: "gate_winch", from: 8, to: 14, label: "service du treuil de la grande porte" }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect(player("u").assignments.filter((a) => a.npc === "olaf")).toEqual([expect.objectContaining({ place: "gate_winch", from: 8, to: 14 })]);
  });

  test("night_started: those who report daily write to their superior, who then decides", async () => {
    const model = llm((system, user) => {
      if (speaker(system) === "Gunnar") return [{ verb: "say_to", to: "ragnvald", text: "La porte a tenu, Sten a quitte son poste une heure." }];
      if (user.includes("comptes rendus")) return [{ verb: "note", text: "Surveiller Sten." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");

    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Gunnar", "Ragnvald", "Gunnar"]);
    expect(model.calls[0].user).toContain("C'est l'heure de rendre compte a Ragnvald.");
    expect(model.calls[0].user).not.toContain(`"verb":"assign"`);
    expect(model.calls[1].system).toContain("Compte rendu [nouveau] du jour 1 : « La porte a tenu, Sten a quitte son poste une heure. »");
    const p = player("u");
    expect(p.state.day).toBe(1);
    expect(p.journal).toEqual([expect.objectContaining({ npc: "ragnvald", day: 1, text: "Surveiller Sten." })]);
    expect(p.messages[0].handledAt).not.toBeNull();
  });

  test("every leader takes stock at nightfall, even without news", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Gunnar", "Ragnvald", "Gunnar"]);
    expect(model.calls[2].user).toContain("tu fais le point seul avant la nuit");
  });

  test("an order given at night goes down the chain the same night", async () => {
    const model = llm((system, user) => {
      if (speaker(system) === "Ragnvald") return [{ verb: "say_to", to: "gunnar", text: "Renforce la veille de nuit." }];
      if (user.includes("rendre compte")) return [{ verb: "say_to", to: "ragnvald", text: "Un inconnu a rode pres de la porte." }];
      return [{ verb: "instruct", target: "guard", text: "Personne n'entre de nuit sans mon accord." }];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Gunnar", "Ragnvald", "Gunnar"]);
    expect(model.calls[2].system).toContain("- [nouveau] Ragnvald, jour 1 : « Renforce la veille de nuit. »");
    expect(player("u").instructions.at(-1)).toMatchObject({ issuedBy: "gunnar", targetRole: "guard", text: "Personne n'entre de nuit sans mon accord." });
    expect(player("u").messages.every((m) => m.handledAt !== null)).toBe(true);
  });

  test("a dead leader does not decide", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", { type: "world_sync", hour: 6, npcs: [{ id: "ragnvald", place: null, alive: false }] });
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Gunnar"]);
  });

  test("VILLAGE_DECISIONS=0 cuts every model call but the day still advances", async () => {
    process.env.VILLAGE_DECISIONS = "0";
    const model = llm(() => [{ verb: "note", text: "x" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    service.afterVillageTurn("u", await service.resolveMembership("u", "ulf"), "Ouvre.", "J'ouvre.");
    await settle("u");
    expect(model.calls).toHaveLength(0);
    expect(player("u").state.day).toBe(2);
    expect(sent.at(-1)).toMatchObject({ type: "village_state", day: 2 });
  });

  test("the cap of calls per game day and per player stops the calls, and a new day reopens them", async () => {
    process.env.VILLAGE_DECISIONS_PER_DAY = "1";
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    await service.onTextConnected("v", socket().ws);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Ragnvald"]);
    service.handleVillageEvent("v", { type: "village_event", kind: "day_started" });
    await settle("v");
    expect(model.calls).toHaveLength(2);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    expect(model.calls).toHaveLength(3);
    expect(player("u").state.day).toBe(3);
  });
});

describe("after a dialogue turn", () => {
  test("what the villager decided aloud is extracted, executed and pushed", async () => {
    const model = llm(() => [{ verb: "set_gate", state: "open" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "ulf", SYNC);
    service.afterVillageTurn("u", await service.resolveMembership("u", "ulf"), "Ouvre la porte, Ulf.", "Bien, j'ouvre.");
    await settle("u");
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].user).toContain("Reponse d'Ulf : « Bien, j'ouvre. »");
    expect(player("u").state.gate).toBe("open");
    expect(sent.at(-1)).toMatchObject({ type: "village_state", gate: "open", revision: 2 });
  });

  test("the gate does not move when nobody stands where it is operated", async () => {
    const model = llm(() => [{ verb: "set_gate", state: "open" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", { ...SYNC, npcs: [{ id: "olaf", place: "gate_front_right", alive: true }] });
    service.afterVillageTurn("u", await service.resolveMembership("u", "olaf"), "Ouvre.", "Ulf ! Ouvre la porte !");
    await settle("u");
    expect(model.calls).toHaveLength(3);
    expect(model.calls[2].user).toContain("Reponse d'Olaf");
    expect(player("u").state.gate).toBeNull();
    expect(sent).toHaveLength(1);
  });

  test("the one a guard calls while both listen to the traveller still gets his turn, and acts", async () => {
    const model = llm((system, user) => {
      if (speaker(system) === "Ulf" && user.includes("Olaf vient de te parler a voix haute.")) return [{ verb: "set_gate", state: "open" }];
      if (user.includes("Reponse d'Olaf")) return [{ verb: "say_to", to: "ulf", text: "Ulf, ouvre au voyageur." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    const beside = (id: string) => [{ id, distance: 6, view: true, voice: true }];
    service.handleWorldSync("u", "olaf", {
      ...SYNC,
      npcs: [
        { id: "ulf", place: "gate_winch", alive: true, around: beside("olaf") },
        { id: "olaf", place: "gate_front_right", alive: true, around: beside("ulf") },
      ],
    });
    conversation.setRouting("u", { to: "olaf", hearers: [{ id: "olaf", distance: 2 }, { id: "ulf", distance: 7 }], at: Date.now() });
    service.afterVillageTurn("u", await service.resolveMembership("u", "olaf"), "Ouvre-moi.", "Je vais appeler Ulf au treuil pour qu'il ouvre.");
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["?", "Ulf"]);
    expect(player("u").state.gate).toBe("open");
  });

  test("a change of role is stored for this player and shown in the next state", async () => {
    const model = llm(() => [{ verb: "set_role", npc: "sten", role: "second" }, { verb: "instruct", target: "olaf", text: "Tu fouilles les sacs." }, { verb: "revoke_instruction", id: "c1" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "gunnar", SYNC);
    service.afterVillageTurn("u", await service.resolveMembership("u", "gunnar"), "Sten merite mieux.", "Sten, tu passes bras droit.");
    await settle("u");
    const p = player("u");
    expect(p.overrides.get("sten")).toBe("second");
    expect(p.instructions.map((i) => i.text)).toEqual(["Tiens la grande porte gardee jour et nuit.", "Seul le garde au treuil ouvre ou ferme la grande porte.", "Tu fouilles les sacs."]);
    expect(sent.at(-1)?.npcs.find((n: { id: string }) => n.id === "sten")).toMatchObject({ role: "second", roleLabel: "bras droit du dirigeant" });
  });

  test("nothing runs for a character outside the village or for an empty reply", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.afterVillageTurn("u", null, "Bonjour", "Bonjour.");
    service.afterVillageTurn("u", await service.resolveMembership("u", "olaf"), "Bonjour", "   ");
    await settle("u");
    expect(model.calls).toHaveLength(0);
  });

  test("one model call at a time per player, the others wait in line", async () => {
    const model = llm(() => [], 15);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    const member = await service.resolveMembership("u", "olaf");
    service.afterVillageTurn("u", member, "Un", "Un.");
    service.afterVillageTurn("u", member, "Deux", "Deux.");
    service.afterVillageTurn("u", member, "Trois", "Trois.");
    await settle("u");
    expect(model.calls.map((c) => /Reponse d'Olaf : « (\w+)/.exec(c.user)?.[1])).toEqual(["Un", "Deux", "Trois"]);
    expect(model.running.max).toBe(1);
  });

  test("a message is treated once its recipient has had a turn with it in mind", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    player("u").messages.push({ id: "m1", from: "gunnar", to: "olaf", text: "Ouvre l'oeil.", day: 1, createdAt: new Date(), handledAt: null });
    service.afterVillageTurn("u", await service.resolveMembership("u", "olaf"), "Quoi de neuf ?", "Gunnar veut que j'ouvre l'oeil.");
    await settle("u");
    expect(player("u").messages[0].handledAt).not.toBeNull();
  });

  test("a leader keeps his pending messages through a dialogue turn, until his next decision moment", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    player("u").messages.push({ id: "m1", from: "olaf", to: "gunnar", text: "Un inconnu rode.", day: 1, createdAt: new Date(), handledAt: null });
    service.afterVillageTurn("u", await service.resolveMembership("u", "gunnar"), "Bonjour", "Bonjour, voyageur.");
    await settle("u");
    expect(player("u").messages[0].handledAt).toBeNull();
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system)).slice(1)).toEqual(["Gunnar", "Ragnvald", "Gunnar"]);
    expect(player("u").messages[0].handledAt).not.toBeNull();
  });

  test("a decision that never got an answer leaves the messages pending", async () => {
    const failing: DecisionProvider = {
      label: "down",
      model: "down-model",
      client: { chat: { completions: { create: async () => { throw new Error("timeout"); } } } },
    };
    service.setVillageDecisionDeps({ providers: [failing] });
    await service.onTextConnected("u", socket().ws);
    player("u").messages.push({ id: "m1", from: "gunnar", to: "olaf", text: "Ouvre l'oeil.", day: 1, createdAt: new Date(), handledAt: null });
    service.afterVillageTurn("u", await service.resolveMembership("u", "olaf"), "Quoi de neuf ?", "Rien.");
    await settle("u");
    expect(player("u").messages[0].handledAt).toBeNull();
  });
});

describe("scenes the villagers witness", () => {
  const HEARD_BY = (...ids: string[]) => ({ ...SYNC, player: { zone: "exterieur", hears: ids.map((id) => ({ id, distance: 3 })) } });
  const gateEvent = (kind: string, npc: string, side: string, witnesses: Array<[string, number]>) => ({
    type: "village_event",
    kind,
    npc,
    params: { side },
    witnesses: witnesses.map(([id, distance]) => ({ id, distance })),
  });

  test("someone against the closed gate: the witnesses decide in turn from the closest, each seeing what the others did", async () => {
    const model = llm((system) =>
      speaker(system) === "Olaf" ? [{ verb: "say_aloud", to: "voyageur", text: "Halte ! Qui es-tu ?" }, { verb: "seize", who: "voyageur" }] : [],
    );
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf", "ulf"));
    service.handleVillageEvent("u", gateEvent("gate_contact", "player", "exterieur", [["ulf", 9], ["olaf", 2]]));
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Olaf", "Ulf"]);
    expect(model.calls[0].user).toContain("EN CE MOMENT : Le voyageur se tient contre la grande porte fermee, du cote de l'exterieur.");
    expect(`${model.calls[0].system}
${model.calls[0].user}`).toContain("- Tu vois : le voyageur (a 2 m) ; Ulf, qui se tient ici : le treuil de la grande porte.");
    expect(sent).toContainEqual({ type: "npc_say", npc: "olaf", text: "Halte ! Qui es-tu ?" });
    expect(sent).toContainEqual({ type: "village_act", act: "seize", npc: "olaf", who: "player" });
    expect(model.calls[1].user).toContain("- Olaf, au voyageur : « Halte ! Qui es-tu ? »");
    expect(model.calls[1].user).toContain("- Olaf (geste) : saisit le voyageur et l'eloigne de la grande porte.");
  });

  test("against a gate that is opening, the witnesses are told it is ajar", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf"));
    service.handleVillageEvent("u", { ...gateEvent("gate_contact", "player", "exterieur", [["olaf", 2]]), params: { side: "exterieur", state: "opening" } });
    await settle("u");
    expect(model.calls[0].user).toContain("EN CE MOMENT : Le voyageur se tient contre la grande porte entrouverte, qui s'ouvre, du cote de l'exterieur.");
  });

  test("what the traveller does is decided before what the villagers do among themselves", async () => {
    const model = llm(() => [], 20);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf", "ulf"));
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["ulf", 8]]));
    service.handleVillageEvent("u", gateEvent("gate_crossed", "olaf", "village", [["ulf", 6]]));
    service.handleVillageEvent("u", gateEvent("gate_approach", "player", "exterieur", [["olaf", 12]]));
    await settle("u");
    const facts = model.calls.map((c) => /EN CE MOMENT : ([^.]*)/.exec(c.user)?.[1] ?? "");
    expect(facts.findIndex((f) => f.startsWith("Le voyageur"))).toBeLessThan(facts.findIndex((f) => f.startsWith("Olaf")));
  });

  test("seeing the traveller somewhere new tells where he was last seen", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf"));
    service.handleVillageEvent("u", { ...gateEvent("sighted", "player", "village", [["olaf", 12]]), params: { side: "village", from: "exterieur" } });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Olaf"]);
    expect(model.calls[0].user).toContain("EN CE MOMENT : tu apercois le voyageur, dans le village. Aux dernieres nouvelles, il etait a l'exterieur du village.");
  });

  test("the one waiting speaks first, the others decide after him, each once, knowing what was said", async () => {
    const model = llm((system, user) => {
      if (speaker(system) === "Sten") return [{ verb: "say_aloud", to: "ulf", text: "Ulf, ouvre-moi, je prends mon poste." }];
      if (speaker(system) === "Ulf" && user.includes("« Ulf, ouvre-moi, je prends mon poste. »")) return [{ verb: "set_gate", state: "open" }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["olaf", 3], ["ulf", 8]]));
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Sten", "Olaf", "Ulf"]);
    expect(sent).toContainEqual({ type: "village_act", act: "gate", npc: "ulf", state: "open" });
    expect(model.calls[0].user).toContain("EN CE MOMENT : Tu te tiens contre la grande porte fermee, du cote du village. Ton planning t'appelle en ce moment a ce travail : garde devant la grande porte (le poste de gauche devant la grande porte). Ce lieu est dehors, de l'autre cote de la grande porte, qui est fermee : tu n'y es pas, et tu ne pourras l'atteindre qu'une fois la porte ouverte.");
    expect(model.calls[1].user).toContain("EN CE MOMENT : Sten se tient contre la grande porte fermee, du cote du village. Le planning de Sten l'appelle en ce moment a ce travail : garde devant la grande porte (le poste de gauche devant la grande porte). Ce lieu est dehors, de l'autre cote de la grande porte, qui est fermee : Sten n'y est pas, et ne pourra l'atteindre qu'une fois la porte ouverte.");
    expect(model.calls[1].user).not.toContain("voyageur se trouve");
    expect(player("u").state.gate).toBe("open");
  });

  test("those present who must cross the gate are known to all, the off-duty going home included", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", {
      ...SYNC,
      hour: 12.5,
      gate: "open",
      npcs: [
        { id: "ulf", place: "gate_winch", zone: "village", alive: true },
        { id: "olaf", place: "gate_front_right", zone: "exterieur", alive: true },
        { id: "leif", place: null, zone: "exterieur", alive: true },
      ],
      player: { zone: "exterieur", hears: [] },
    });
    service.handleVillageEvent("u", gateEvent("gate_crossed", "leif", "exterieur", [["olaf", 2], ["ulf", 7]]));
    await settle("u");
    const ulf = model.calls.find((c) => speaker(c.system) === "Ulf")!;
    expect(ulf.user).toContain("EN CE MOMENT : Leif vient de franchir la grande porte, du village vers l'exterieur. Le planning de Leif l'appelle en ce moment a ce travail : garde devant la grande porte (le poste de droite devant la grande porte). Olaf a fini son service, et sa maison est dans le village, de l'autre cote de la grande porte.");
    const olaf = model.calls.find((c) => speaker(c.system) === "Olaf")!;
    expect(olaf.user).toContain("Tu as fini ton service, et ta maison est dans le village, de l'autre cote de la grande porte.");
  });

  test("the traveller turning the winch is seen by those present, who decide what to make of it", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("ulf"));
    service.handleVillageEvent("u", {
      type: "village_event",
      kind: "gate_operated",
      npc: "player",
      params: { side: "remparts", state: "open" },
      witnesses: [{ id: "ulf", distance: 1 }],
    });
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Ulf"]);
    expect(model.calls[0].user).toContain("EN CE MOMENT : Le voyageur tourne le treuil de la grande porte, et elle s'ouvre.");
  });

  test("a villager too far to make out is still heard, without subtitles", async () => {
    const model = llm((system) => (speaker(system) === "Olaf" ? [{ verb: "say_aloud", to: "ulf", text: "Ulf, ouvre." }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    const audio: Array<Record<string, unknown>> = [];
    conversation.attachVoiceOutlet("u", {
      send: (event) => audio.push(event),
      ttsFor: () => {
        const tts = {
          onAudio: (_: string) => {},
          onFinal: () => {},
          onError: (_: Error) => {},
          sendText: () => tts.onAudio("AAAA"),
          flush: () => setImmediate(() => tts.onFinal()),
          close: () => {},
        };
        return { tts, persistent: true };
      },
    });
    service.handleWorldSync("u", "olaf", { ...SYNC, player: { zone: "village", hears: [], audible: [{ id: "olaf", distance: 35 }] } });
    service.handleVillageEvent("u", gateEvent("gate_contact", "olaf", "exterieur", [["ulf", 9]]));
    await settle("u");
    expect(audio[0]).toMatchObject({ type: "audio_start", speaker: "olaf" });
    expect(sent.filter((m) => m.type === "npc_say")).toEqual([]);
  });

  test("scenes stop when the game closes", async () => {
    const model = llm((system) => (speaker(system) === "Sten" ? [{ verb: "say_aloud", to: "ulf", text: "Ulf, ouvre-moi." }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["olaf", 2], ["ulf", 9]]));
    service.onTextClosed("u", ws);
    await settle("u");
    expect(model.calls).toHaveLength(0);
  });

  test("someone spoken to by several people answers once, having heard them all", async () => {
    const model = llm((system) => {
      if (speaker(system) === "Sten") return [{ verb: "say_aloud", to: "ulf", text: "Ulf, ouvre-moi." }];
      if (speaker(system) === "Olaf") return [{ verb: "say_aloud", to: "ulf", text: "Ulf, ouvre-lui." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["olaf", 2], ["ulf", 9]]));
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Sten", "Olaf", "Ulf"]);
    expect(model.calls[1].user).toContain("Ulf n'a pas encore repondu a Sten.");
    expect(model.calls[2].user).toContain("Sten et Olaf viennent de te parler a voix haute.");
    expect(model.calls[2].user).toContain("« Ulf, ouvre-moi. »");
    expect(model.calls[2].user).toContain("« Ulf, ouvre-lui. »");
  });

  test("people waiting together make one scene, not one per person", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["olaf", 1], ["ulf", 8]]));
    service.handleVillageEvent("u", gateEvent("gate_contact", "olaf", "village", [["sten", 1], ["ulf", 7]]));
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Sten", "Olaf", "Ulf"]);
    expect(model.calls[0].user).toContain("EN CE MOMENT : Olaf et toi, vous vous tenez contre la grande porte fermee, du cote du village.");
    expect(model.calls[2].user).toContain("EN CE MOMENT : Sten et Olaf se tiennent contre la grande porte fermee, du cote du village.");
    expect(model.calls[2].user).toContain("Le planning d");
  });

  test("a villager spoken to aloud after his turn may answer", async () => {
    const model = llm((system, user) => {
      if (speaker(system) === "Ulf" && user.includes("Olaf vient de te parler a voix haute.")) return [{ verb: "set_gate", state: "open" }];
      if (speaker(system) === "Olaf") return [{ verb: "say_aloud", to: "ulf", text: "Ulf ! Ouvre a Sten." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["ulf", 2], ["olaf", 3]]));
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Sten", "Ulf", "Olaf", "Ulf"]);
    expect(player("u").state.gate).toBe("open");
  });

  test("strangers to the village and unknown witnesses start nothing", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    service.handleVillageEvent("u", gateEvent("gate_approach", "bandit", "exterieur", [["olaf", 3]]));
    service.handleVillageEvent("u", gateEvent("gate_crossed", "player", "village", [["bandit", 3]]));
    service.handleVillageEvent("u", gateEvent("gate_contact", "player", "exterieur", []));
    await settle("u");
    expect(model.calls).toHaveLength(0);
  });

  test("villagers side by side may talk; it is voiced only for a player within earshot", async () => {
    const other = (system: string): string => (speaker(system) === "Olaf" ? "sten" : "olaf");
    const model = llm((system, user) => {
      if (user.includes("Je le savais deja.")) return [];
      if (user.includes("Personne ne dit rien pour l'instant.")) return [{ verb: "say_aloud", to: other(system), text: "Le voyageur s'appelle Melvyn." }];
      if (user.includes("vient de te parler a voix haute.")) return [{ verb: "say_aloud", to: other(system), text: "Je le savais deja." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    service.handleVillageEvent("u", { type: "village_event", kind: "encounter", npc: "olaf", witnesses: [{ id: "sten", distance: 4 }] });
    await settle("u");
    expect(model.calls).toHaveLength(3);
    expect(model.calls[0].user).toMatch(/tu es pres de (Sten|Olaf) \(a 4 m\)\. Personne ne dit rien pour l'instant\./);
    expect(sent.filter((m) => m.type === "npc_say")).toEqual([]);
    expect(model.calls[2].user).toContain("« Je le savais deja. »");
  });

  const RELIEF = { type: "village_event", kind: "relief", npc: "leif", params: { place: "gate_front_right" }, witnesses: [{ id: "olaf", distance: 3 }] };

  test("at a relief each of the two is told who relieves whom, whatever the hour", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", { ...HEARD_BY(), hour: 14.5 });
    service.handleVillageEvent("u", RELIEF);
    await settle("u");
    const told = (name: string): string => model.calls.find((c) => speaker(c.system) === name)?.user ?? "";
    expect(told("Leif")).toContain("tu es pres de Olaf (a 3 m). Personne ne dit rien pour l'instant. Tu viens relever Olaf a ce poste (le poste de droite devant la grande porte) : son service ici se termine, le tien commence.");
    expect(told("Olaf")).toContain("Leif vient te relever a ce poste (le poste de droite devant la grande porte) : ton service ici se termine, le sien commence.");
    expect(sent.filter((m) => m.type === "village_act" && m.act === "relieved")).toEqual([{ type: "village_act", act: "relieved", npc: "olaf" }]);
  });

  test("the one relieved is released only once the words of the relief are said", async () => {
    const other = (system: string): string => (speaker(system) === "Olaf" ? "leif" : "olaf");
    const model = llm((system, user) => {
      if (user.includes("Bonne garde.")) return [];
      if (user.includes("vient de te parler a voix haute.")) return [{ verb: "say_aloud", to: other(system), text: "Rien a signaler. Bonne garde." }];
      if (user.includes("Personne ne dit rien pour l'instant.")) return [{ verb: "say_aloud", to: other(system), text: "Je prends la releve." }];
      return [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", { ...HEARD_BY(), hour: 12 });
    service.handleVillageEvent("u", RELIEF);
    await settle("u");
    const acts = sent.filter((m) => m.type === "village_act").map((m) => `${m.act} ${m.npc}`);
    expect(acts.filter((a) => a.startsWith("speak"))).toEqual(expect.arrayContaining(["speak leif", "speak olaf"]));
    expect(acts[acts.length - 1]).toBe("relieved olaf");
  });

  test("a relief is said even while one of the two is talking with the player", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY());
    conversation.setRouting("u", { to: "olaf", hearers: [{ id: "olaf", distance: 2 }], at: Date.now() });
    service.handleVillageEvent("u", RELIEF);
    await settle("u");
    expect(model.calls.length).toBeGreaterThan(0);
    expect(sent.filter((m) => m.act === "relieved")).toHaveLength(1);
  });

  test("an encounter says nothing of a relief", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", { ...HEARD_BY(), hour: 12.2 });
    service.handleVillageEvent("u", { type: "village_event", kind: "encounter", npc: "leif", witnesses: [{ id: "olaf", distance: 3 }] });
    await settle("u");
    expect(model.calls.length).toBeGreaterThan(0);
    expect(model.calls.some((c) => c.user.includes("relever"))).toBe(false);
  });

  test("an encounter waits while one of them is talking with the player", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    conversation.setRouting("u", { to: "olaf", hearers: [{ id: "olaf", distance: 2 }], at: Date.now() });
    service.handleVillageEvent("u", { type: "village_event", kind: "encounter", npc: "sten", witnesses: [{ id: "olaf", distance: 4 }] });
    await settle("u");
    expect(model.calls).toHaveLength(0);
  });

  test("what was heard is remembered by each villager present, in his own notes, once", async () => {
    const model = llm((_system, user) => (user.includes("Ecris avec note") ? [{ verb: "note", text: "Le voyageur s'appelle Melvyn." }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Je m'appelle Melvyn.", hearers: ["olaf", "ulf"], storedFor: "olaf" });
    conversation.flushMemories("u");
    await settle("u");
    const byWho = new Map(model.calls.map((c) => [speaker(c.system), c.user]));
    expect([...byWho.keys()].sort()).toEqual(["Olaf", "Ulf"]);
    expect(byWho.get("Olaf")).toContain("- Le voyageur, a toi : « Je m'appelle Melvyn. »");
    expect(byWho.get("Olaf")).toContain("si quelqu'un t'a dit son nom");
    expect(byWho.get("Olaf")).toContain("« Le voyageur s'appelle ... »");
    expect(byWho.get("Ulf")).toContain("- Le voyageur, a Olaf : « Je m'appelle Melvyn. »");
    expect(player("u").journal.map((n) => [n.npc, n.text]).sort()).toEqual([
      ["olaf", "Le voyageur s'appelle Melvyn."],
      ["ulf", "Le voyageur s'appelle Melvyn."],
    ]);
    conversation.flushMemories("u");
    await settle("u");
    expect(model.calls).toHaveLength(2);
  });

  test("a long talk without a pause is written down before its first lines are dropped", async () => {
    const model = llm((_system, user) => (user.includes("Je m'appelle Melvyn.") ? [{ verb: "note", text: "Le voyageur s'appelle Melvyn." }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    const start = Date.now() - 60_000;
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Je m'appelle Melvyn.", hearers: ["olaf"], storedFor: "olaf" }, start);
    for (let i = 1; i <= 47; i++) conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: `Parole ${i}.`, hearers: ["olaf"], storedFor: "olaf" }, start + i * 1_000);
    await settle("u");
    expect(player("u").journal.map((n) => [n.npc, n.text])).toEqual([["olaf", "Le voyageur s'appelle Melvyn."]]);
    expect(model.calls).toHaveLength(1);
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Parole 48.", hearers: ["olaf"], storedFor: "olaf" }, start + 48_000);
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Parole 49.", hearers: ["olaf"], storedFor: "olaf" }, start + 49_000);
    await settle("u");
    expect(model.calls).toHaveLength(2);
    expect(model.calls[1].user).toContain("Parole 25.");
    conversation.resetConversations();
  });

  test("writing memories down never holds up what is happening now", async () => {
    const model = llm((_system, user) => (user.includes("Ecris avec note") ? [{ verb: "note", text: "Le voyageur s'appelle Melvyn." }] : []), 40);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf", "ulf"));
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Je m'appelle Melvyn.", hearers: ["olaf", "ulf"], storedFor: "olaf" });
    conversation.flushMemories("u");
    service.handleVillageEvent("u", gateEvent("gate_contact", "sten", "village", [["olaf", 2], ["ulf", 9]]));
    await settle("u");
    expect(model.running.max).toBe(2);
    expect(player("u").journal).toHaveLength(2);
  });

  test("the next villager prepares his answer while a line is being said, and nothing is seen before it ends", async () => {
    process.env.VILLAGE_SPEECH_MS_PER_CHAR = "10";
    const line = "Ulf, ouvre la grande porte, que je rentre chez moi.";
    const asked: Record<string, number> = {};
    const model = llm((system) => {
      asked[speaker(system)] ??= Date.now();
      if (speaker(system) === "Olaf") return [{ verb: "say_aloud", to: "ulf", text: line }];
      return speaker(system) === "Ulf" ? [{ verb: "set_gate", state: "open" }] : [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const seen: Array<{ type: string; act?: string; at: number }> = [];
    const ws = { readyState: 1, send: (s: string) => seen.push({ type: JSON.parse(s).type, act: JSON.parse(s).act, at: Date.now() }) } as unknown as WebSocket;
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", HEARD_BY("olaf", "ulf"));
    service.handleVillageEvent("u", gateEvent("gate_contact", "olaf", "exterieur", [["ulf", 9]]));
    await settle("u");
    const said = seen.find((m) => m.type === "npc_say")!.at;
    const opened = seen.find((m) => m.type === "village_act" && m.act === "gate")!.at;
    expect(asked.Ulf - said).toBeLessThan(line.length * 10 - 200);
    expect(opened - said).toBeGreaterThanOrEqual(line.length * 10 - 20);
  });
});

describe("speech reaches only those within earshot", () => {
  type Near = [string, number, boolean, boolean];
  const npc = (id: string, place: string, around: Near[]) => ({
    id,
    place,
    alive: true,
    around: around.map(([who, distance, view, voice]) => ({ id: who, distance, view, voice })),
  });
  const world = (...npcs: Array<ReturnType<typeof npc>>) => ({ ...SYNC, npcs });
  const reached = (who: string, params: Record<string, unknown>) => ({ type: "village_event", kind: "reached", npc: who, params });
  const reporting = (answer: unknown[]) => (system: string, user: string) => (speaker(system) === "Gunnar" && user.includes("rendre compte") ? answer : []);

  test("a report for someone out of earshot is told when they meet, not before", async () => {
    const model = llm(reporting([{ verb: "say_to", to: "ragnvald", text: "La porte a tenu." }]));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "yard", []), npc("ragnvald", "hall", [])));
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(player("u").messages).toEqual([]);
    expect(sent.some((m) => m.act === "speak")).toBe(false);

    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "hall", [["ragnvald", 3, true, true]]), npc("ragnvald", "hall", [["gunnar", 3, true, true]])));
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "hall", [["ragnvald", 3, true, true]]), npc("ragnvald", "hall", [["gunnar", 3, true, true]])));
    await settle("u");
    expect(player("u").messages).toMatchObject([{ from: "gunnar", to: "ragnvald", text: "La porte a tenu." }]);
    expect(sent.filter((m) => m.act === "speak")).toEqual([expect.objectContaining({ npc: "gunnar", who: "ragnvald", loud: false })]);
    expect(model.calls.some((c) => speaker(c.system) === "Ragnvald" && c.user.includes("Gunnar vient de te parler a voix haute."))).toBe(true);
  });

  test("a line is heard by those within earshot, never by an absent addressee", async () => {
    const model = llm((system) => (speaker(system) === "Ulf" ? [{ verb: "say_aloud", to: null, text: "Qui va la ?" }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "ulf", world(npc("ulf", "gate_winch", [["olaf", 6, true, true], ["sten", 25, true, false]]), npc("olaf", "gate_front_right", [["ulf", 6, true, true]]), npc("sten", "gate_front_left", [])));
    service.handleVillageEvent("u", { type: "village_event", kind: "gate_contact", npc: "olaf", params: { side: "exterieur" }, witnesses: [{ id: "ulf", distance: 6 }] });
    await settle("u");
    expect(conversation.sceneFor("u", "olaf").map((l) => l.text)).toEqual(["Qui va la ?"]);
    expect(conversation.sceneFor("u", "sten")).toEqual([]);
  });

  test("one goes up to someone and says it once on arrival", async () => {
    const model = llm(reporting([{ verb: "approach", who: "ragnvald", text: "La porte a tenu." }]));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "yard", [["ragnvald", 25, true, false]]), npc("ragnvald", "hall", [["gunnar", 25, false, false]])));
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(sent).toContainEqual({ type: "village_act", act: "approach", npc: "gunnar", who: "ragnvald" });

    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "hall", [["ragnvald", 2, true, true]]), npc("ragnvald", "hall", [["gunnar", 2, true, true]])));
    service.handleVillageEvent("u", reached("gunnar", { who: "ragnvald" }));
    await settle("u");
    expect(player("u").messages).toMatchObject([{ from: "gunnar", to: "ragnvald", text: "La porte a tenu." }]);
  });

  test("a missed errand is explained, and two in a row are given up without another decision", async () => {
    const model = llm((system, user) => {
      if (speaker(system) !== "Gunnar") return [];
      if (user.includes("rendre compte")) return [{ verb: "go_to", place: "hall", who: "ragnvald", text: "La porte a tenu." }];
      return user.includes("tu n'as pas pu aller a la grande salle") ? [{ verb: "go_to", place: "hall", who: "ragnvald", text: "La porte a tenu." }] : [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "yard", []), npc("ragnvald", "hall", [])));
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    service.handleVillageEvent("u", reached("gunnar", { place: "hall", failed: true, reason: "gate_closed" }));
    await settle("u");
    const missed = model.calls.filter((c) => c.user.includes("tu n'as pas pu aller a la grande salle"));
    expect(missed).toHaveLength(1);
    expect(missed[0].user).toContain("tu n'as pas pu aller a la grande salle : la grande porte est fermee entre toi et ce but.");

    service.handleVillageEvent("u", reached("gunnar", { place: "hall", failed: true, reason: "no_path" }));
    await settle("u");
    expect(model.calls.filter((c) => c.user.includes("tu n'as pas pu aller a la grande salle"))).toHaveLength(1);
  });

  test("a seize that failed is told to the one who tried, twice at most", async () => {
    const model = llm(() => []);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", world(npc("olaf", "gate_front_right", [])));
    const ended = (result: string) => ({ type: "village_event", kind: "seize_ended", npc: "olaf", params: { who: "player", result } });
    service.handleVillageEvent("u", ended("done"));
    await settle("u");
    expect(model.calls).toHaveLength(0);
    service.handleVillageEvent("u", ended("escaped"));
    await settle("u");
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].user).toContain("EN CE MOMENT : tu n'as pas pu rattraper le voyageur pour le saisir.");
    service.handleVillageEvent("u", ended("gate_closed"));
    await settle("u");
    expect(model.calls).toHaveLength(1);
  });

  test("the village knows whether the traveller has passed its trial", async () => {
    await service.onTextConnected("u", socket().ws);
    const member = await service.resolveMembership("u", "gunnar");
    expect((await service.loadVillageView("u", member))?.traveller).toBeNull();
    const state = new MissionState();
    await service.onTextConnected("u", socket().ws, state);
    expect((await service.loadVillageView("u", member))?.traveller).toEqual({ recognized: false, trials: [] });
    const mission = { id: "m1", name: "Epreuve", objectiveItemId: "x", objectiveQuantity: 1, objectiveDescription: " rapporter le lingot ", missionPrompt: "", hasObjectiveItem: false, started: true, completed: false };
    const trials = [{ name: "Epreuve", objective: "rapporter le lingot" }];
    state.replaceAll([mission]);
    expect((await service.loadVillageView("u", member))?.traveller).toEqual({ recognized: false, trials });
    state.replaceAll([{ ...mission, completed: true }]);
    expect((await service.loadVillageView("u", member))?.traveller).toEqual({ recognized: true, trials });
    const hers = { ...mission, id: "m2", name: "Pour un malade", giver: "sigrid", started: false };
    state.replaceAll([mission, hers]);
    expect((await service.loadVillageView("u", member))?.traveller).toEqual({ recognized: false, trials, errands: [{ giver: "sigrid", name: "Pour un malade" }] });
    state.replaceAll([mission, { ...hers, started: true }]);
    expect((await service.loadVillageView("u", member))?.traveller).toEqual({ recognized: false, trials });
    const old = { ...hers, started: true, completed: true, patient: "olaf", objectiveDescription: "vieux mal" };
    state.replaceAll([mission, old, { ...old, id: "m3", completed: false, objectiveDescription: " Olaf brule de fievre " }]);
    expect((await service.loadVillageView("u", member))?.traveller?.patients).toEqual([{ npc: "olaf", illness: "Olaf brule de fievre", healed: false }]);
  });

  test("telling someone while already on the way to him keeps the way and carries the words", async () => {
    const model = llm((system, user) =>
      speaker(system) === "Gunnar" && user.includes("rendre compte")
        ? [
            { verb: "go_to", place: "hall", who: "ragnvald" },
            { verb: "say_to", to: "ragnvald", text: "La porte a tenu." },
          ]
        : [],
    );
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "yard", []), npc("ragnvald", "hall", [])));
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    const view = await service.loadVillageView("u", await service.resolveMembership("u", "gunnar"));
    expect(view?.errand).toMatchObject({ to: "ragnvald", place: "hall", mode: "search", text: "La porte a tenu." });
  });

  test("going to look for someone ends with a decision on arrival", async () => {
    const model = llm((system, user) => {
      if (speaker(system) !== "Gunnar") return [];
      if (user.includes("rendre compte")) return [{ verb: "go_to", place: "hall", who: "ragnvald", text: "La porte a tenu." }];
      return user.includes("tu viens d'arriver ici : la grande salle") ? [{ verb: "say_aloud", to: "ragnvald", text: "La porte a tenu." }] : [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "yard", []), npc("ragnvald", "hall", [])));
    service.handleVillageEvent("u", { type: "village_event", kind: "night_started" });
    await settle("u");
    expect(sent).toContainEqual({ type: "village_act", act: "go", npc: "gunnar", place: "hall" });

    service.handleWorldSync("u", "gunnar", world(npc("gunnar", "hall", [["ragnvald", 3, true, true]]), npc("ragnvald", "hall", [["gunnar", 3, true, true]])));
    service.handleVillageEvent("u", reached("gunnar", { place: "hall" }));
    await settle("u");
    const arrived = model.calls.find((c) => c.user.includes("tu viens d'arriver ici : la grande salle"));
    expect(arrived?.system).toContain("- Tu es venu ici (la grande salle) chercher Ragnvald : « La porte a tenu. ».");
    expect(sent).toContainEqual(expect.objectContaining({ type: "village_act", act: "speak", npc: "gunnar", who: "ragnvald" }));
  });
});

describe("journal", () => {
  test("a villager still knows his 40 most recent notes, oldest first", async () => {
    await service.onTextConnected("u", socket().ws);
    for (let i = 1; i <= 45; i++) player("u").journal.push({ npc: "olaf", day: i, text: `note ${i}`, createdAt: new Date() });
    const view = await service.loadVillageView("u", await service.resolveMembership("u", "olaf"));
    expect(view?.journal).toHaveLength(40);
    expect(view?.journal[0].text).toBe("note 6");
    expect(view?.journal.at(-1)?.text).toBe("note 45");
  });
});

describe("clear_history", () => {
  test("puts the village of this player back to the seed and pushes it", async () => {
    const model = llm(() => [{ verb: "set_gate", state: "closed" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "ulf", SYNC);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    await settle("u");
    player("u").journal.push({ npc: "olaf", day: 2, text: "x", createdAt: new Date() });
    expect(player("u").state).toMatchObject({ day: 2, gate: "closed" });
    const before = player("u").state.revision;

    service.resetVillage("u");
    await settle("u");
    const p = player("u");
    expect(p.state).toEqual({ day: 1, gate: null, revision: before + 1 });
    expect(p.assignments).toHaveLength(14);
    expect(p.journal).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ type: "village_state", day: 1, gate: null, revision: before + 1 });
    expect(sent.at(-1)?.assignments).toHaveLength(14);
  });

  test("drops the scenes still waiting to be played", async () => {
    const model = llm(() => [{ verb: "say_aloud", to: null, text: "Ouvrez !" }]);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", SYNC);
    service.handleVillageEvent("u", { type: "village_event", kind: "gate_contact", npc: "sten", params: { side: "village" }, witnesses: [{ id: "olaf", distance: 2 }] });
    service.resetVillage("u");
    await settle("u");
    expect(model.calls).toEqual([]);
    expect(sent.filter((m) => m.type === "npc_say")).toEqual([]);
  });

  test("a decision still being thought when the reset comes leaves nothing behind", async () => {
    const model = llm(() => [{ verb: "set_gate", state: "closed" }], 30);
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "ulf", SYNC);
    service.handleVillageEvent("u", { type: "village_event", kind: "day_started" });
    for (let i = 0; i < 200 && model.calls.length === 0; i++) await new Promise((r) => setImmediate(r));
    expect(model.calls.length).toBeGreaterThan(0);
    const thinking = model.calls.length;

    service.resetVillage("u");
    await settle("u");
    const p = player("u");
    expect(p.state).toMatchObject({ day: 1, gate: null });
    expect(p.journal).toEqual([]);
    expect(sent.filter((m) => m.type === "npc_say" || m.type === "village_act")).toEqual([]);
    expect(model.calls.length).toBe(thinking);
  });

  test("drops the memories still waiting to be written", async () => {
    const model = llm((_system, user) => (user.includes("Ecris avec note") ? [{ verb: "note", text: "Le voyageur s'appelle Melvyn." }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", SYNC);
    conversation.addLine("u", { speaker: "voyageur", to: "olaf", text: "Je m'appelle Melvyn.", hearers: ["olaf", "ulf"], storedFor: "olaf" });
    conversation.flushMemories("u");
    service.resetVillage("u");
    await settle("u");
    expect(model.calls).toEqual([]);
    expect(player("u").journal).toEqual([]);
  });
});

describe("reflexes prepared ahead of what may happen", () => {
  type Near = [string, number, boolean, boolean];
  const guard = (id: string, place: string, around: Near[]) => ({
    id,
    place,
    zone: "exterieur",
    alive: true,
    around: around.map(([who, distance, view, voice]) => ({ id: who, distance, view, voice })),
  });
  const coming = (distance = 20) => ({
    ...SYNC,
    npcs: [
      guard("olaf", "gate_front_right", [["player", distance, true, false], ["sten", 4, true, true]]),
      guard("sten", "gate_front_left", [["player", distance + 1, true, false], ["olaf", 4, true, true]]),
    ],
    player: {
      zone: "exterieur",
      hears: distance <= 10 ? [{ id: "olaf", distance }, { id: "sten", distance: distance + 1 }] : [],
      audible: [{ id: "olaf", distance }, { id: "sten", distance: distance + 1 }],
    },
  });
  const reflex = (text: string, alone = false) => ({
    verb: "reflex",
    on: "gate_contact",
    who: "voyageur",
    side: "exterieur",
    alone,
    then: [{ verb: "say_aloud", to: "lui", text }, { verb: "seize", who: "lui" }],
  });
  const preparing = (user: string): boolean => user.includes("prepare-toi dans ta tete");
  const guards = () =>
    llm((system, user) => {
      if (!preparing(user)) return [];
      if (speaker(system) === "Olaf") return [reflex("Halte !")];
      return user.includes("- Olaf : si le voyageur se colle a la grande porte") ? [reflex("Recule !", true)] : [];
    });
  const contact = (fired: Array<{ npc: string; id: string }>, kind = "gate_contact") => ({
    type: "village_event",
    kind,
    npc: "player",
    params: { side: "exterieur", state: "closed" },
    witnesses: [{ id: "olaf", distance: 2 }, { id: "sten", distance: 3 }],
    reflexes: fired,
  });
  const voices = (audio: Array<Record<string, unknown>>, spoken: string[]) => {
    const make = () => {
      const tts = {
        onAudio: (_: string) => {},
        onFinal: () => {},
        onError: (_: Error) => {},
        sendText: (text: string) => {
          spoken.push(text);
          tts.onAudio("AAAA");
        },
        flush: () => setImmediate(() => tts.onFinal()),
        close: () => {},
      };
      return tts;
    };
    return {
      send: (event: Record<string, unknown>) => audio.push(event),
      ttsFor: () => ({ tts: make(), persistent: true }),
      spareTtsFor: () => ({ tts: make(), persistent: false }),
    };
  };
  const armed = (sent: Array<Record<string, any>>, npc: string) => sent.filter((m) => m.type === "village_reflexes" && m.npc === npc).pop()?.reflexes ?? [];

  beforeEach(() => {
    process.env.VILLAGE_ANTICIPATION_MIN_MS = "0";
  });

  test("seeing the traveller come, the guards prepare in turn, each knowing what the others prepared", async () => {
    const model = guards();
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    expect(model.calls.map((c) => speaker(c.system))).toEqual(["Olaf", "Sten"]);
    expect(model.calls[0].user).toContain("EN CE MOMENT : le voyageur est en vue. Il ne se passe rien d'autre pour l'instant.");
    expect(model.calls[0].user).not.toContain("CE QUE LES AUTRES ONT PREVU");
    expect(model.calls[1].user).toContain(
      "- Olaf : si le voyageur se colle a la grande porte alors qu'elle n'est pas ouverte (cote exterieur) : dire « Halte ! » (pour le voyageur) ; saisir le voyageur et l'ecarter de la grande porte",
    );
    expect(armed(sent, "olaf")).toEqual([
      { id: expect.any(String), on: "gate_contact", who: "player", side: "exterieur", alone: false, acts: [{ act: "speak", who: "@subject", ms: 0, loud: false }, { act: "seize", who: "@subject" }] },
    ]);
    expect(armed(sent, "sten")).toMatchObject([{ on: "gate_contact", alone: true }]);
    expect(sent.filter((m) => m.type === "village_act" || m.type === "npc_say")).toEqual([]);

    service.handleWorldSync("u", "olaf", coming(12));
    await settle("u");
    expect(model.calls).toHaveLength(2);
  });

  test("nothing is prepared when nobody sees the traveller, when the game is old, or when it is switched off", async () => {
    const model = guards();
    service.setVillageDecisionDeps({ providers: [model.provider] });
    await service.onTextConnected("u", socket().ws);
    service.handleWorldSync("u", "olaf", { ...SYNC, npcs: [guard("olaf", "gate_front_right", [["sten", 4, true, true]])] });
    service.handleWorldSync("u", "olaf", SYNC);
    await settle("u");
    process.env.VILLAGE_REFLEXES = "0";
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    expect(model.calls).toEqual([]);
  });

  test("what he prepares anew replaces what he had, and he is told what he had", async () => {
    let round = 0;
    const model = llm((system, user) => {
      if (!preparing(user) || speaker(system) !== "Olaf") return [];
      round++;
      return round === 1 ? [reflex("Halte !")] : [];
    });
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    expect(armed(sent, "olaf")).toHaveLength(1);
    service.handleWorldSync("u", "olaf", { ...coming(), gate: "open" });
    await settle("u");
    const again = model.calls.filter((c) => speaker(c.system) === "Olaf")[1];
    expect(again.user).toContain("TES REFLEXES ACTUELS :");
    expect(again.user).toContain("- si le voyageur se colle a la grande porte");
    expect(armed(sent, "olaf")).toEqual([]);
  });

  test("a reflex that fires is voiced from what was prepared, and the one who reacted decides last", async () => {
    const model = guards();
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    const audio: Array<Record<string, unknown>> = [];
    const spoken: string[] = [];
    conversation.attachVoiceOutlet("u", voices(audio, spoken));
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    expect(spoken.sort()).toEqual(["Halte !", "Recule !"]);
    expect(audio).toEqual([]);
    const before = model.calls.length;
    const fired = armed(sent, "olaf")[0].id as string;
    sent.length = 0;

    service.handleWorldSync("u", "olaf", coming(2));
    service.handleVillageEvent("u", contact([{ npc: "olaf", id: fired }]));
    await settle("u");
    expect(spoken).toHaveLength(2);
    expect(audio.map((e) => e.type)).toEqual(["audio_start", "audio", "audio_end"]);
    expect(audio[0]).toMatchObject({ speaker: "olaf" });
    expect(new Set(audio.map((e) => e.request_id)).size).toBe(1);
    expect(sent.filter((m) => m.type === "npc_say")).toEqual([{ type: "npc_say", npc: "olaf", text: "Halte !" }]);
    expect(sent.filter((m) => m.type === "village_act" && m.npc === "olaf")).toEqual([]);

    const scene = model.calls.slice(before).filter((c) => !preparing(c.user));
    expect(scene.map((c) => speaker(c.system))).toEqual(["Sten", "Olaf"]);
    expect(scene[0].user).toContain("- Olaf (geste) : saisit le voyageur et l'eloigne de la grande porte.");
    expect(scene[0].user).toContain("- Olaf, au voyageur : « Halte ! »");
    expect(scene[0].user).not.toContain("Tu viens d'y reagir par reflexe");
    expect(scene[1].user).toContain("Tu viens d'y reagir par reflexe, comme tu l'avais prevu : regarde ce qui se passe vraiment et decide de la suite, ou ne fais rien de plus.");

    service.handleVillageEvent("u", contact([{ npc: "olaf", id: fired }]));
    await settle("u");
    expect(sent.filter((m) => m.type === "npc_say")).toHaveLength(1);
  });

  test("once his reflex is spent, he prepares again", async () => {
    const model = guards();
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    const fired = armed(sent, "olaf")[0].id as string;
    service.handleVillageEvent("u", contact([{ npc: "olaf", id: fired }]));
    await settle("u");
    const before = model.calls.filter((c) => preparing(c.user)).length;
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    const after = model.calls.filter((c) => preparing(c.user));
    expect(after.length).toBe(before + 1);
    expect(speaker(after[after.length - 1].system)).toBe("Olaf");
  });

  test("a fact that calls for no decision of its own only plays the reflexes", async () => {
    const model = llm((system, user) => (preparing(user) && speaker(system) === "Olaf" ? [{ ...reflex("Pas un pas de plus."), on: "near", side: null }] : []));
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    const calls = model.calls.length;
    const fired = armed(sent, "olaf")[0].id as string;
    service.handleWorldSync("u", "olaf", { ...coming(2), player: { zone: "exterieur", hears: [{ id: "olaf", distance: 2 }], audible: [{ id: "olaf", distance: 2 }] } });
    service.handleVillageEvent("u", { ...contact([{ npc: "olaf", id: fired }], "near"), witnesses: [{ id: "olaf", distance: 2 }] });
    await settle("u");
    expect(sent).toContainEqual({ type: "npc_say", npc: "olaf", text: "Pas un pas de plus." });
    expect(model.calls.slice(calls).filter((c) => !preparing(c.user))).toEqual([]);
    service.handleVillageEvent("u", { ...contact([]), quiet: true });
    await settle("u");
    expect(model.calls.slice(calls).filter((c) => !preparing(c.user))).toEqual([]);
  });

  test("leaving the game forgets what was prepared", async () => {
    const model = guards();
    service.setVillageDecisionDeps({ providers: [model.provider] });
    const { ws, sent } = socket();
    await service.onTextConnected("u", ws);
    service.handleWorldSync("u", "olaf", coming());
    await settle("u");
    const fired = armed(sent, "olaf")[0].id as string;
    service.onTextClosed("u", ws);
    const back = socket();
    await service.onTextConnected("u", back.ws);
    service.handleVillageEvent("u", contact([{ npc: "olaf", id: fired }]));
    await settle("u");
    expect(back.sent.filter((m) => m.type === "npc_say")).toEqual([]);
  });
});
