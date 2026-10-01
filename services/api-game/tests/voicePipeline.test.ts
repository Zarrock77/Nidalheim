import { jest } from "@jest/globals";
import type WebSocket from "ws";
import type { AuthenticatedUser, Npc } from "../src/types.js";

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
jest.unstable_mockModule("../src/missionState.js", () => ({
  acquireMissionState: () => ({ all: () => [], getInventory: () => [], getPlayer: () => ({ level: 1, maxLevel: 1 }) }),
  releaseMissionState,
}));
jest.unstable_mockModule("../src/missionTool.js", () => ({
  applyDeterministicMissionActions: () => ({ events: [{ type: "mission_started", missionId: "m1" }], notes: ["note"] }),
}));
jest.unstable_mockModule("../src/systemPrompt.js", () => ({ buildSystemPrompt: () => "NPC test prompt" }));

const { VoicePipeline } = await import("../src/voicePipeline.js");

beforeEach(() => { respond.mockClear(); appendTurn.mockClear(); loadRecent.mockClear(); releaseMissionState.mockClear(); capturedConfig = undefined; });

function makePipeline() {
  const events: Record<string, unknown>[] = [];
  const ws = { readyState: 1, send: (s: string) => events.push(JSON.parse(s)), close: jest.fn() } as unknown as WebSocket;
  const pipeline = new VoicePipeline(ws, { id: "u", username: "test" } as AuthenticatedUser, { id: "olaf" } as Npc, {});
  return { pipeline, events, ws };
}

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
