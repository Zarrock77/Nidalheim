import { jest } from "@jest/globals";
import type WebSocket from "ws";
import type { DecisionProvider } from "../src/villageDecision.js";
import type { MissionState } from "../src/missionState.js";
import type { Npc } from "../src/types.js";
import type { JournalNote, VillageStateRow } from "../src/villageTypes.js";
import { PLACES, ROLES, VILLAGE, VILLAGERS, seedAssignments, seedInstructions } from "./villageFixtures.js";

const states = new Map<string, VillageStateRow>();
const journal: JournalNote[] = [];

jest.unstable_mockModule("../src/villageStore.js", () => ({
  loadDirectories: async () => ({
    byVillage: new Map([["nidalheim", { village: VILLAGE, roles: ROLES, villagers: VILLAGERS.map((v) => ({ ...v })) }]]),
    villageOfNpc: new Map(VILLAGERS.map((v) => [v.id, "nidalheim"])),
    at: 0,
  }),
  invalidateDirectories: () => {},
  ensureState: async (userId: string) => {
    if (!states.has(userId)) states.set(userId, { day: 1, gate: null, revision: 1 });
    return { ...states.get(userId)! };
  },
  bumpState: async (userId: string) => ({ ...states.get(userId)! }),
  loadRoleOverrides: async () => new Map(),
  listAssignments: async () => seedAssignments(),
  listInstructions: async () => seedInstructions(),
  listMessages: async () => [],
  listFacts: async () => [],
  listJournal: async (_userId: string, _villageId: string, npcId: string) => journal.filter((n) => n.npc === npcId),
  markMessagesHandled: async () => 0,
  insertJournal: async () => {},
  insertMessage: async () => {},
  insertFact: async () => {},
  insertInstruction: async () => {},
  removeAssignment: async () => 0,
  replaceAssignment: async () => ({ replaced: 0 }),
  resetForUser: async (userId: string) => ({ ...states.get(userId)! }),
  revokeInstruction: async () => 0,
  setRoleOverride: async () => {},
}));

const appended: Array<[string, string, string, string, string]> = [];
jest.unstable_mockModule("../src/conversationStore.js", () => ({
  ConversationStore: class {
    loadRecent = async () => [];
    append = async (userId: string, npcId: string, role: string, content: string, channel: string) => {
      appended.push([userId, npcId, role, content, channel]);
    };
  },
}));
jest.unstable_mockModule("../src/npcStore.js", () => ({
  getNpc: async (id: string): Promise<Npc> => {
    const known = VILLAGERS.find((v) => v.id === id);
    const npcId = known ? id : "default";
    return { id: npcId, name: known?.name ?? "Olaf", systemPrompt: "", voiceId: `voix-${npcId}`, ttsModel: null, llmModel: null };
  },
}));
jest.unstable_mockModule("../src/missionTool.js", () => ({ applyDeterministicMissionActions: () => ({ events: [], notes: [] }) }));

const conversation = await import("../src/villageConversation.js");
const service = await import("../src/villageService.js");
const { registerVillageSocket, resetVillageSockets } = await import("../src/villagePush.js");
const { applyWorldSync, resetWorlds } = await import("../src/villageWorld.js");
const { parseWorldSync } = await import("../src/villageTypes.js");

const MISSIONS = { all: () => [], getInventory: () => [], getPlayer: () => ({ level: 1, maxLevel: 10 }) } as unknown as MissionState;

function floor(answer: (user: string) => unknown): { provider: DecisionProvider; calls: string[] } {
  const calls: string[] = [];
  const provider: DecisionProvider = {
    label: "fake",
    model: "fake",
    client: {
      chat: {
        completions: {
          create: async (args) => {
            const user = args.messages[1].content as string;
            calls.push(user);
            return { choices: [{ message: { content: JSON.stringify(answer(user)) } }] };
          },
        },
      },
    },
  };
  return { provider, calls };
}

const quietTurns: DecisionProvider = {
  label: "quiet",
  model: "quiet",
  client: { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ actions: [] }) } }] }) } } },
};

const replies: Record<string, string> = {};
const prompts: Record<string, string[]> = {};

function setup(answer: (user: string) => unknown) {
  const f = floor(answer);
  conversation.setConversationDeps({
    providers: [f.provider],
    replier: (npc) => ({
      respond: async (messages, opts) => {
        prompts[npc.id] = messages.map((m) => m.content);
        const text = replies[npc.id] ?? `Reponse de ${npc.name}.`;
        opts.onDelta?.(text);
        return text;
      },
    }),
  });
  service.setVillageDecisionDeps({ providers: [quietTurns] });
  const sent: Array<Record<string, any>> = [];
  registerVillageSocket("u", { readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket);
  return { calls: f.calls, sent };
}

function channel() {
  return { userId: "u", missionState: MISSIONS, sendEvent: () => {}, kind: "text" as const };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await conversation.whenConversationIdle("u");
    await service.whenVillageIdle("u");
  }
}

const said = (sent: Array<Record<string, any>>) => sent.filter((e) => e.type === "npc_say").map((e) => `${e.npc}: ${e.text}`);

let spies: Array<ReturnType<typeof jest.spyOn>> = [];

beforeEach(() => {
  states.clear();
  journal.length = 0;
  appended.length = 0;
  for (const k of Object.keys(replies)) delete replies[k];
  for (const k of Object.keys(prompts)) delete prompts[k];
  conversation.resetConversations();
  service.resetVillageService();
  resetVillageSockets();
  resetWorlds();
  delete process.env.VILLAGE_DECISIONS;
  const sync = parseWorldSync({
    type: "world_sync",
    hour: 10,
    isNight: false,
    places: PLACES,
    npcs: [
      { id: "olaf", place: "gate_front_right", alive: true },
      { id: "sten", place: "gate_front_left", alive: true },
      { id: "bjorn", place: "home_bjorn", alive: true, activity: "sleep" },
    ],
  });
  if (sync) applyWorldSync("u", sync);
  spies = [jest.spyOn(console, "log"), jest.spyOn(console, "warn"), jest.spyOn(console, "error")].map((s) => s.mockImplementation(() => {}));
});

afterEach(() => {
  for (const s of spies) s.mockRestore();
});

test("routing keeps the addressee among those who hear and ignores duplicates and the traveller", () => {
  const routing = conversation.parseRouting({ to: "olaf", hearers: [{ id: "sten", distance: 4 }, { id: "sten", distance: 5 }, { id: "voyageur" }, { id: "" }] }, 0);
  expect(routing).toEqual({ to: "olaf", hearers: [{ id: "olaf", distance: null }, { id: "sten", distance: 4 }], at: 0 });
  expect(conversation.parseSay({ to: "olaf", hearers: [], text: "  " })).toBeNull();
  expect(conversation.parseSay({ to: null, text: "Bonjour" })?.routing).toEqual(expect.objectContaining({ to: null, hearers: [] }));
});

test("the addressed villager answers, and by default nobody else speaks", async () => {
  const { calls, sent } = setup(() => ({ speaker: null }));
  await conversation.handleSay(channel(), { type: "say", to: "olaf", text: "Je peux entrer ?", hearers: [{ id: "olaf", distance: 2 }, { id: "sten", distance: 4 }] });
  await settle();
  expect(said(sent)).toEqual(["olaf: Reponse de Olaf."]);
  expect(appended).toEqual([
    ["u", "olaf", "user", "Je peux entrer ?", "text"],
    ["u", "olaf", "assistant", "Reponse de Olaf.", "text"],
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("CEUX QUI ENTENDENT ET POURRAIENT PRENDRE LA PAROLE :");
  expect(calls[0]).toContain("- sten : Sten, garde, sous les ordres de Gunnar, a 4 m du voyageur");
  expect(calls[0]).toContain("Ses consignes : « Observe qui approche de la porte. »");
  expect(calls[0]).toContain("On laisse parler celui a qui l'on s'adresse.");
  expect(calls[0]).not.toContain("- olaf :");
  expect(prompts.olaf.join("\n")).toContain("Entendent aussi ce qui se dit ici : Sten (a 4 m du voyageur).");
});

test("a hearer with a reason speaks after the reply, knowing what he heard, and the moment passes", async () => {
  const { calls, sent } = setup((user) => (user.includes("Olaf, au voyageur") && !user.includes("Sten, au voyageur") ? { speaker: "sten", to: "voyageur", reason: "il connait ce voyageur" } : { speaker: null }));
  replies.sten = "Je le connais, laisse-le passer.";
  await conversation.handleSay(channel(), { type: "say", to: "olaf", text: "Je peux entrer ?", hearers: [{ id: "olaf", distance: 2 }, { id: "sten", distance: 4 }] });
  await settle();
  expect(said(sent)).toEqual(["olaf: Reponse de Olaf.", "sten: Je le connais, laisse-le passer."]);
  const sten = prompts.sten.join("\n");
  expect(sten).toContain("- Le voyageur, a Olaf : « Je peux entrer ? »");
  expect(sten).toContain("- Olaf, au voyageur : « Reponse de Olaf. »");
  expect(sten).toContain("parce que : il connait ce voyageur. Tu t'adresses au voyageur.");
  expect(calls).toHaveLength(2);
  expect(calls[1]).not.toContain("- sten :");
  expect(appended.map((a) => a[1])).toEqual(["olaf", "olaf"]);
});

test("speaking to nobody in particular lets the group decide who answers", async () => {
  const { calls, sent } = setup((user) => (user.includes("CEUX QUI ENTENDENT ET POURRAIENT REPONDRE") ? { speaker: "Sten", to: "voyageur", reason: "il est le plus proche" } : { speaker: null }));
  await conversation.handleSay(channel(), { type: "say", to: null, text: "Quelqu'un peut m'aider ?", hearers: [{ id: "olaf", distance: 6 }, { id: "sten", distance: 3 }] });
  await settle();
  expect(calls[0]).toContain("il s'adresse a tous ceux qui l'entendent");
  expect(said(sent)[0]).toBe("sten: Reponse de Sten.");
  expect(appended).toEqual([
    ["u", "sten", "user", "Quelqu'un peut m'aider ?", "text"],
    ["u", "sten", "assistant", "Reponse de Sten.", "text"],
  ]);
});

test("in a group, the mood goes to the voice: never shown, never stored, forgotten by the next line", async () => {
  const { sent } = setup(() => ({ speaker: null }));
  replies.olaf = "[angry] Dehors !";
  const moods: unknown[] = [];
  const spoken: string[] = [];
  const tts = {
    onAudio: () => {}, onFinal: () => {}, onError: () => {},
    sendText: (text: string) => { spoken.push(text); },
    flush() { this.onFinal(); },
    close: () => {},
    setEmotion: (mood: unknown) => { moods.push(mood); },
  };
  const detach = conversation.attachVoiceOutlet("u", { send: () => {}, ttsFor: () => ({ tts, persistent: true }) });
  await conversation.handleSay(channel(), { type: "say", to: "olaf", text: "Je peux entrer ?", hearers: [{ id: "olaf", distance: 2 }] });
  await settle();
  detach();
  expect(moods).toEqual([null, "angry"]);
  expect(spoken).toEqual(["Dehors !"]);
  expect(said(sent)).toEqual(["olaf: Dehors !"]);
  expect(JSON.stringify(appended)).not.toContain("angry");
  expect(prompts.olaf[0]).toContain("[calm]");
});

test("a sleeping villager neither answers nor interjects, and a lone addressee never triggers the arbiter", async () => {
  const { calls, sent } = setup(() => ({ speaker: "bjorn", to: "voyageur", reason: "x" }));
  await conversation.handleSay(channel(), { type: "say", to: "olaf", text: "Bonjour", hearers: [{ id: "olaf", distance: 2 }, { id: "bjorn", distance: 5 }] });
  await settle();
  expect(said(sent)).toEqual(["olaf: Reponse de Olaf."]);
  expect(calls).toHaveLength(0);
  await conversation.handleSay(channel(), { type: "say", to: "olaf", text: "Bonjour", hearers: [{ id: "olaf", distance: 2 }] });
  await settle();
  expect(calls).toHaveLength(0);
});

test("a reply is spoken with the voice of the one who speaks", async () => {
  const { sent } = setup(() => ({ speaker: null }));
  const audio: Array<Record<string, unknown>> = [];
  const voices: string[] = [];
  conversation.attachVoiceOutlet("u", {
    send: (event) => audio.push(event),
    ttsFor: (npc) => {
      voices.push(npc.voiceId ?? "");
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
  await conversation.handleSay(channel(), { type: "say", to: "sten", text: "Salut", hearers: [{ id: "sten", distance: 2 }] });
  await settle();
  expect(voices).toEqual(["voix-sten"]);
  expect(audio[0]).toMatchObject({ type: "audio_start", speaker: "sten" });
  expect(audio.map((e) => e.type)).toEqual(["audio_start", "audio", "audio_end"]);
  expect(said(sent)).toEqual(["sten: Reponse de Sten."]);
});

test("the arbiter decision only accepts those who can actually speak", () => {
  const views = VILLAGERS.filter((v) => v.id === "sten").map((v) => ({ self: v, snapshot: { villagers: VILLAGERS } }) as any);
  expect(conversation.parseFloorDecision({ speaker: "olaf" }, views, ["olaf", "sten"])).toBeNull();
  expect(conversation.parseFloorDecision({ speaker: null }, views, ["sten"])).toEqual({ speaker: null, to: null, reason: "" });
  expect(conversation.parseFloorDecision({ speaker: "STEN", to: "Olaf", reason: " r " }, views, ["olaf", "sten"])).toEqual({ speaker: "sten", to: "olaf", reason: "r" });
  expect(conversation.parseFloorDecision({ speaker: "sten", to: "ragnvald" }, views, ["olaf", "sten"])).toEqual({ speaker: "sten", to: null, reason: "" });
  expect(conversation.parseFloorDecision({}, views, ["sten"])).toBeNull();
});

test("speaking to a sleeping villager lets another hearer answer, if one has a reason to", async () => {
  const { calls, sent } = setup((user) => (user.includes("POURRAIENT REPONDRE") ? { speaker: "olaf", to: "voyageur", reason: "Bjorn dort" } : { speaker: null }));
  await conversation.handleSay(channel(), { type: "say", to: "bjorn", text: "Debout !", hearers: [{ id: "bjorn", distance: 2 }, { id: "olaf", distance: 5 }] });
  await settle();
  expect(calls[0]).toContain("Le voyageur vient de s'adresser a Bjorn, qui ne peut pas lui repondre en ce moment.");
  expect(calls[0]).not.toContain("- bjorn :");
  expect(said(sent)[0]).toBe("olaf: Reponse de Olaf.");
});

test("spoken to nobody in particular and heard by one villager only: he answers, without any arbiter", async () => {
  const { calls, sent } = setup(() => ({ speaker: null }));
  await conversation.handleSay(channel(), { type: "say", to: null, text: "Il y a quelqu'un ?", hearers: [{ id: "olaf", distance: 18 }] });
  await settle();
  expect(calls).toHaveLength(0);
  expect(said(sent)[0]).toBe("olaf: Reponse de Olaf.");
});

test("what was said elsewhere, out of earshot, is neither shown to the arbiter nor to those who did not hear it", async () => {
  const { calls } = setup(() => ({ speaker: null }));
  await conversation.handleSay(channel(), { type: "say", to: "ragnvald", text: "Knut dort pendant sa garde.", hearers: [{ id: "ragnvald", distance: 3 }] });
  await settle();
  await conversation.handleSay(channel(), { type: "say", to: "sten", text: "Je peux entrer ?", hearers: [{ id: "sten", distance: 2 }, { id: "olaf", distance: 4 }] });
  await settle();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("Je peux entrer ?");
  expect(calls[0]).not.toContain("Knut dort");
  expect(prompts.sten.join(" ")).not.toContain("Knut dort");
});
