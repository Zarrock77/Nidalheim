import { jest } from "@jest/globals";
import type WebSocket from "ws";
import type { AuthenticatedUser, Npc } from "../src/types.js";
import type { VillageMembership } from "../src/villageTypes.js";

let capturedConfig: any;
class FakeSession {
  constructor(config: any) { capturedConfig = config; }
  start = jest.fn(async () => {});
  onClientAudio = jest.fn();
  onClientCommit = jest.fn();
  onClientAudioConfig = jest.fn(async () => {});
  shutdown = jest.fn();
}
jest.unstable_mockModule("nidalheim-voice-turn-pipeline", () => ({
  VoiceTurnSession: FakeSession,
  DeepgramStreamingSTT: class { constructor() {} },
  CartesiaStreamingTTS: class { constructor() {} },
  ElevenLabsStreamingTTS: class { constructor() {} },
}));

const respond = jest.fn(async (_messages: unknown, options: { onDelta: (d: string) => void }) => {
  options.onDelta("Bonjour."); return "Bonjour.";
});
const appendTurn = jest.fn(async () => {});
const loadRecent = jest.fn(async () => [] as unknown[]);
jest.unstable_mockModule("../src/providers/chatEngine.js", () => ({ ChatEngine: class { respond = respond; } }));
jest.unstable_mockModule("../src/conversationStore.js", () => ({ ConversationStore: class {
  loadRecent = loadRecent; appendTurn = appendTurn;
} }));
const releaseMissionState = jest.fn();
const acquireMissionState = jest.fn((_userId: string, _key: string) => ({ all: () => [], getInventory: () => [], getPlayer: () => ({ level: 1, maxLevel: 1 }) }));
jest.unstable_mockModule("../src/missionState.js", () => ({
  acquireMissionState,
  releaseMissionState,
}));
const applyDeterministicMissionActions = jest.fn(() => ({ events: [{ type: "mission_started", missionId: "m1" }], notes: ["note"] }));
jest.unstable_mockModule("../src/missionTool.js", () => ({ applyDeterministicMissionActions }));
const buildSystemPrompt = jest.fn((..._args: unknown[]) => "NPC test prompt");
jest.unstable_mockModule("../src/systemPrompt.js", () => ({ buildSystemPrompt }));
const loadVillageView = jest.fn(async (_userId: string, _member: unknown): Promise<unknown> => null);
const afterVillageTurn = jest.fn();
jest.unstable_mockModule("../src/villageService.js", () => ({ loadVillageView, afterVillageTurn }));

const { VoicePipeline } = await import("../src/voicePipeline.js");

beforeEach(() => {
  respond.mockClear(); appendTurn.mockClear(); loadRecent.mockClear(); releaseMissionState.mockClear(); capturedConfig = undefined;
  acquireMissionState.mockClear(); applyDeterministicMissionActions.mockClear(); buildSystemPrompt.mockClear();
  loadVillageView.mockReset(); loadVillageView.mockResolvedValue(null); afterVillageTurn.mockClear();
});

function makePipeline(villageMember: VillageMembership | null = null) {
  const events: Record<string, unknown>[] = [];
  const ws = { readyState: 1, send: (s: string) => events.push(JSON.parse(s)), close: jest.fn() } as unknown as WebSocket;
  const pipeline = new VoicePipeline(ws, { id: "u", username: "test" } as AuthenticatedUser, { id: "olaf" } as Npc, { villageMember });
  return { pipeline, events, ws };
}

const GUARD: VillageMembership = { villageId: "nidalheim", npcId: "olaf", role: "guard", givesMissions: true, missionKey: "village:nidalheim:role:guard" };
const SECOND: VillageMembership = { villageId: "nidalheim", npcId: "olaf", role: "second", givesMissions: false, missionKey: "olaf" };

test("onUtterance loads history, applies mission actions, and calls the chat engine", async () => {
  const { events } = makePipeline();
  const full = await capturedConfig.onUtterance("Bonjour PNJ", () => {});
  expect(full).toBe("Bonjour.");
  expect(loadRecent).toHaveBeenCalledWith("u", "olaf");
  expect(respond).toHaveBeenCalledTimes(1);
  const messages = respond.mock.calls[0][0] as Array<{ role: string; content: string }>;
  expect(messages[0]).toMatchObject({ role: "system", content: "NPC test prompt" });
  expect(messages.some((m) => m.role === "user" && m.content === "Bonjour PNJ")).toBe(true);
  expect(messages.at(-1)).toMatchObject({ role: "system", content: "note" });
  expect(events.some((e) => e.type === "mission_started")).toBe(true);
});

test("onTurnComplete persists the turn", async () => {
  makePipeline();
  await capturedConfig.onTurnComplete("Bonjour PNJ", "Bonjour.");
  expect(appendTurn).toHaveBeenCalledWith("u", "olaf", "Bonjour PNJ", "Bonjour.", "audio");
});

test("shutdown releases the shared mission state", async () => {
  const { pipeline } = makePipeline();
  pipeline.shutdown();
  expect(releaseMissionState).toHaveBeenCalledWith("u", "olaf");
});

test("outside the village nothing changes: own mission state, no village view, no extraction target", async () => {
  makePipeline();
  await capturedConfig.onUtterance("Bonjour PNJ", () => {});
  await capturedConfig.onTurnComplete("Bonjour PNJ", "Bonjour.");
  expect(acquireMissionState).toHaveBeenCalledWith("u", "olaf");
  expect(loadVillageView).toHaveBeenCalledWith("u", null);
  expect(buildSystemPrompt.mock.calls[0][4]).toBeNull();
  expect(applyDeterministicMissionActions).toHaveBeenCalledTimes(1);
  expect(afterVillageTurn).toHaveBeenCalledWith("u", null, "Bonjour PNJ", "Bonjour.");
});

test("a guard shares the mission state of his role and speaks with his village view", async () => {
  const view = { role: { givesMissions: true } };
  loadVillageView.mockResolvedValue(view);
  const { pipeline, events } = makePipeline(GUARD);
  await capturedConfig.onUtterance("Je peux entrer ?", () => {});
  expect(acquireMissionState).toHaveBeenCalledWith("u", "village:nidalheim:role:guard");
  expect(loadVillageView).toHaveBeenCalledWith("u", GUARD);
  expect(buildSystemPrompt.mock.calls[0][4]).toBe(view);
  expect(events.some((e) => e.type === "mission_started")).toBe(true);
  pipeline.shutdown();
  expect(releaseMissionState).toHaveBeenCalledWith("u", "village:nidalheim:role:guard");
});

test("a villager whose role gives no mission triggers no mission action", async () => {
  loadVillageView.mockResolvedValue({ role: { givesMissions: false } });
  const { events } = makePipeline(SECOND);
  await capturedConfig.onUtterance("Qui commande ici ?", () => {});
  expect(applyDeterministicMissionActions).not.toHaveBeenCalled();
  expect(events.some((e) => e.type === "mission_started")).toBe(false);
  const messages = respond.mock.calls[0][0] as Array<{ role: string; content: string }>;
  expect(messages.at(-1)).toMatchObject({ role: "user", content: "Qui commande ici ?" });
});

test("the role of the membership decides when the village view could not be loaded", async () => {
  makePipeline(SECOND);
  await capturedConfig.onUtterance("Bonjour", () => {});
  expect(applyDeterministicMissionActions).not.toHaveBeenCalled();
  expect(buildSystemPrompt.mock.calls[0][4]).toBeNull();
});

test("once the turn is stored, it is handed to the village for extraction", async () => {
  makePipeline(GUARD);
  await capturedConfig.onTurnComplete("Ouvre la porte.", "Ulf ! Ouvre !");
  expect(appendTurn).toHaveBeenCalledWith("u", "olaf", "Ouvre la porte.", "Ulf ! Ouvre !", "audio");
  expect(afterVillageTurn).toHaveBeenCalledWith("u", GUARD, "Ouvre la porte.", "Ulf ! Ouvre !");
});
