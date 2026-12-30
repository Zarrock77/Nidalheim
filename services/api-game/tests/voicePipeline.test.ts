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
const voices: string[] = [];
const spoken: string[] = [];
class FakeCartesia {
  onAudio = (_: string) => {};
  onFinal = () => {};
  onError = (_: Error) => {};
  constructor(_key: unknown, opts: { voiceId: string }) { voices.push(opts.voiceId); }
  start = jest.fn(async () => {});
  beginUtterance() {}
  sendText(text: string) { spoken.push(text); }
  flush = jest.fn();
  close = jest.fn();
}
jest.unstable_mockModule("nidalheim-voice-turn-pipeline", () => ({
  VoiceTurnSession: FakeSession,
  DeepgramStreamingSTT: class { constructor() {} },
  CartesiaStreamingTTS: FakeCartesia,
  ElevenLabsStreamingTTS: class { constructor() {} },
}));

const respond = jest.fn(async (_messages: unknown, options: { onDelta: (d: string) => void }) => {
  options.onDelta("Bonjour."); return "Bonjour.";
});
const append = jest.fn(async (..._args: unknown[]) => {});
const loadRecent = jest.fn(async () => [] as unknown[]);
jest.unstable_mockModule("../src/providers/chatEngine.js", () => ({ ChatEngine: class { respond = respond; } }));
jest.unstable_mockModule("../src/conversationStore.js", () => ({ ConversationStore: class {
  loadRecent = loadRecent; append = append;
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
const STEN = { id: "sten", voiceId: "voix-sten" } as Npc;
const routing = { to: "sten", hearers: [{ id: "sten", distance: 3 }, { id: "ulf", distance: 6 }], at: 0 };
const currentRouting = jest.fn((_userId: string): unknown => null);
const beginRoutedTurn = jest.fn(async (): Promise<unknown> => ({ responder: "sten", epoch: 1, routing }));
const prepareReply = jest.fn(async (): Promise<unknown> => ({ npc: STEN, member: null, messages: [{ role: "system", content: "sten" }], events: [] }));
const finishRoutedTurn = jest.fn();
const releaseStage = jest.fn();
jest.unstable_mockModule("../src/villageConversation.js", () => ({
  acquireStage: jest.fn(async () => releaseStage),
  attachVoiceOutlet: jest.fn(() => () => {}),
  beginRoutedTurn,
  currentRouting,
  finishRoutedTurn,
  prepareReply,
  replierFor: () => ({ respond }),
}));

const { VoicePipeline } = await import("../src/voicePipeline.js");
const { deliveryTags } = await import("../src/pacedVoice.js");

beforeEach(() => {
  respond.mockClear(); append.mockClear(); loadRecent.mockClear(); releaseMissionState.mockClear(); capturedConfig = undefined;
  acquireMissionState.mockClear(); applyDeterministicMissionActions.mockClear(); buildSystemPrompt.mockClear();
  loadVillageView.mockReset(); loadVillageView.mockResolvedValue(null); afterVillageTurn.mockClear();
  currentRouting.mockReset(); currentRouting.mockReturnValue(null); beginRoutedTurn.mockClear(); prepareReply.mockClear();
  finishRoutedTurn.mockClear(); releaseStage.mockClear(); voices.length = 0; spoken.length = 0;
});

function makePipeline(villageMember: VillageMembership | null = null, npc = { id: "olaf", voiceId: "voix-olaf" } as Npc) {
  const events: Record<string, unknown>[] = [];
  const ws = { readyState: 1, send: (s: string) => events.push(JSON.parse(s)), close: jest.fn() } as unknown as WebSocket;
  const pipeline = new VoicePipeline(ws, { id: "u", username: "test" } as AuthenticatedUser, npc, { villageMember, cartesiaKey: "k" });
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
  expect(messages[0]).toMatchObject({ role: "system", content: expect.stringMatching(/^NPC test prompt\n/) });
  expect(messages.some((m) => m.role === "user" && m.content === "Bonjour PNJ")).toBe(true);
  expect(messages.at(-1)).toMatchObject({ role: "system", content: "note" });
  expect(events.some((e) => e.type === "mission_started")).toBe(true);
});

test("the player line is stored after the history is read and before the LLM call, the reply after it", async () => {
  makePipeline();
  await capturedConfig.onUtterance("Bonjour PNJ", () => {});
  expect(append.mock.calls).toEqual([["u", "olaf", "user", "Bonjour PNJ", "audio"]]);
  expect(loadRecent.mock.invocationCallOrder[0]).toBeLessThan(append.mock.invocationCallOrder[0]);
  expect(append.mock.invocationCallOrder[0]).toBeLessThan(respond.mock.invocationCallOrder[0]);
  await capturedConfig.onTurnComplete("Bonjour PNJ", "Bonjour.");
  expect(append.mock.calls[1]).toEqual(["u", "olaf", "assistant", "Bonjour.", "audio"]);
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
  expect(append).toHaveBeenCalledWith("u", "olaf", "assistant", "Ulf ! Ouvre !", "audio");
  expect(afterVillageTurn).toHaveBeenCalledWith("u", GUARD, "Ouvre la porte.", "Ulf ! Ouvre !");
});

test("an addressed villager answers with his own voice, his reply is shown as his, and the turn goes to the village", async () => {
  currentRouting.mockReturnValue(routing);
  const { events } = makePipeline();
  const tts = capturedConfig.ttsRoute.create();
  const pending = capturedConfig.onUtterance("Sten, je peux entrer ?", () => {});
  const started = tts.start();
  const full = await pending;
  await started;
  expect(full).toBe("Bonjour.");
  expect(beginRoutedTurn).toHaveBeenCalledWith("u", routing, "Sten, je peux entrer ?");
  expect(voices).toEqual(["voix-sten"]);
  capturedConfig.send({ type: "audio_start", request_id: "r1" });
  capturedConfig.send({ type: "text", data: "Bonjour." });
  expect(events).toContainEqual({ type: "audio_start", request_id: "r1", speaker: "sten" });
  expect(events).toContainEqual({ type: "npc_say", npc: "sten", text: "Bonjour." });
  expect(events.some((e) => e.type === "text")).toBe(false);
  await capturedConfig.onTurnComplete("Sten, je peux entrer ?", "Bonjour.");
  expect(finishRoutedTurn).toHaveBeenCalledTimes(1);
  expect(append).not.toHaveBeenCalled();
  tts.close();
  expect(releaseStage).toHaveBeenCalledTimes(1);
});

async function sayAloud(...deltas: string[]): Promise<{ heard: string[]; full: string }> {
  respond.mockImplementationOnce(async (_messages, options) => { deltas.forEach((d) => options.onDelta(d)); return deltas.join(""); });
  const tts = capturedConfig.ttsRoute.create();
  const heard: string[] = [];
  const pending = capturedConfig.onUtterance("Je peux entrer ?", (d: string) => heard.push(d));
  await tts.start();
  const full = await pending;
  tts.beginUtterance();
  for (const d of heard) tts.sendText(d);
  tts.onFinal();
  tts.close();
  return { heard, full };
}

test.each([["direct", null], ["routed", routing]])("the mood sets the pace of the voice and never reaches the player (%s turn)", async (_name, route) => {
  currentRouting.mockReturnValue(route);
  makePipeline();
  expect(await sayAloud("[angry] ", "Dehors", " !")).toEqual({ heard: ["Dehors", " !"], full: "Dehors !" });
  expect(spoken).toEqual(['<speed ratio="1.15"/><volume ratio="1.35"/>Dehors', " !"]);
});

test("the same voice forgets the mood of the previous line", async () => {
  makePipeline();
  await sayAloud("[sad] ", "Il est mort.");
  await sayAloud("Bonjour.");
  expect(voices).toEqual(["voix-olaf"]);
  expect(spoken).toEqual(['<speed ratio="0.8"/><volume ratio="0.8"/>Il est mort.', "Bonjour."]);
});

test("a villager keeps his own pace, even when he shares his voice with another", async () => {
  makePipeline(null, { id: "bjorn", voiceId: "voix-olaf", voiceSpeed: 0.85 } as Npc);
  await sayAloud("Bonjour.");
  currentRouting.mockReturnValue(routing);
  prepareReply.mockResolvedValueOnce({ npc: { ...STEN, voiceId: "voix-olaf", voiceSpeed: 1.1 }, member: null, messages: [{ role: "system", content: "sten" }], events: [] });
  await sayAloud("Salut.");
  expect(spoken).toEqual(['<speed ratio="0.85"/>Bonjour.', '<speed ratio="1.1"/>Salut.']);
});

test("the pace stays within what the provider accepts", () => {
  expect(deliveryTags(0.6, "sad")).toBe('<speed ratio="0.6"/><volume ratio="0.8"/>');
  expect(deliveryTags(1.5, "scared")).toBe('<speed ratio="1.5"/><volume ratio="0.9"/>');
  expect(deliveryTags(1, "neutral")).toBe("");
});

test("when nobody answers, nothing is said nor stored", async () => {
  currentRouting.mockReturnValue({ ...routing, to: null });
  beginRoutedTurn.mockResolvedValueOnce({ responder: null, epoch: 2, routing });
  const { events } = makePipeline();
  const full = await capturedConfig.onUtterance("Bonjour ?", () => {});
  expect(full).toBe("");
  capturedConfig.send({ type: "text", data: "" });
  expect(events.some((e) => e.type === "text" || e.type === "npc_say")).toBe(false);
  await capturedConfig.onTurnComplete("Bonjour ?", "");
  expect(finishRoutedTurn).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
});

test("what the client sends on the audio channel reaches the voice session", async () => {
  const { pipeline } = makePipeline();
  const session = (pipeline as unknown as { session: Record<string, jest.Mock> }).session;
  await pipeline.start();
  const pcm = Buffer.from([1, 2, 3, 4]);
  pipeline.onClientAudio(pcm);
  pipeline.onClientCommit();
  const settings = { type: "audio_config", sample_rate: 48000 };
  await pipeline.onClientAudioConfig(settings as never);
  expect(session.start).toHaveBeenCalledTimes(1);
  expect(session.onClientAudio).toHaveBeenCalledWith(pcm);
  expect(session.onClientCommit).toHaveBeenCalledTimes(1);
  expect(session.onClientAudioConfig).toHaveBeenCalledWith(settings);
});
