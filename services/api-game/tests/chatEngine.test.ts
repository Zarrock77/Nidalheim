import { jest } from "@jest/globals";
import { ChatEngine, type ChatPromptMessage } from "../src/providers/chatEngine.js";

// ChatEngine is on the critical path of every NPC reply (text and voice). These tests replace the two
// OpenAI-compatible clients by scripted fakes, so no network and no API key are needed.

type Msg = { role: string; content?: string | null; tool_call_id?: string };
type CreateArgs = { model: string; messages: Msg[]; tools?: unknown[]; stream?: boolean };
type Step = (args: CreateArgs) => unknown;

interface FakeClient {
  calls: CreateArgs[];
  chat: { completions: { create: (args: CreateArgs) => Promise<unknown> } };
}

function fakeClient(script: Step[]): FakeClient {
  const calls: CreateArgs[] = [];
  return {
    calls,
    chat: {
      completions: {
        create: async (args: CreateArgs) => {
          calls.push(args);
          const step = script.shift();
          if (!step) throw new Error("fake client: no scripted response left");
          return step(args);
        },
      },
    },
  };
}

const reply = (content: string, toolCalls: unknown[] = []): Step => () => ({
  choices: [{ message: { content, tool_calls: toolCalls } }],
});

const fail = (message: string): Step => () => {
  throw new Error(message);
};

/** A streamed answer: the given chunks, then optionally an error in the middle of the flow. */
const streamOf = (chunks: string[], thenFail?: string): Step => () => ({
  async *[Symbol.asyncIterator]() {
    for (const c of chunks) yield { choices: [{ delta: { content: c } }] };
    if (thenFail) throw new Error(thenFail);
  },
});

const toolCall = (id: string, name: string, args = "{}") => ({
  id,
  type: "function",
  function: { name, arguments: args },
});

function build(openai: FakeClient | null, groq: FakeClient | null): ChatEngine {
  const engine = new ChatEngine({ openaiApiKey: "test-openai", groqApiKey: "test-groq" });
  const inner = engine as unknown as { openai: FakeClient | null; groq: FakeClient | null };
  inner.openai = openai;
  inner.groq = groq;
  return engine;
}

const PROMPT: ChatPromptMessage[] = [
  { role: "system", content: "You are an NPC." },
  { role: "user", content: "Hello" },
];

beforeEach(() => {
  // The engine logs every fallback; keep the test output readable.
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("ChatEngine", () => {
  describe("constructor", () => {
    it("throws when neither provider has a key", () => {
      expect(() => new ChatEngine({})).toThrow(/aucun provider/);
    });

    it("accepts a single provider", () => {
      expect(() => new ChatEngine({ groqApiKey: "only-groq" })).not.toThrow();
      expect(() => new ChatEngine({ openaiApiKey: "only-openai" })).not.toThrow();
    });
  });

  describe("provider order", () => {
    it("asks OpenAI first and never calls Groq when OpenAI answers", async () => {
      const openai = fakeClient([reply("From OpenAI")]);
      const groq = fakeClient([reply("From Groq")]);
      const text = await build(openai, groq).respond(PROMPT);
      expect(text).toBe("From OpenAI");
      expect(openai.calls).toHaveLength(1);
      expect(groq.calls).toHaveLength(0);
    });

    it("answers from Groq alone when OpenAI is not configured", async () => {
      const groq = fakeClient([reply("From Groq")]);
      expect(await build(null, groq).respond(PROMPT)).toBe("From Groq");
    });

    it("lets a per-call model override the Groq model but not the OpenAI one", async () => {
      const openai = fakeClient([fail("rate limited")]);
      const groq = fakeClient([reply("ok")]);
      await build(openai, groq).respond(PROMPT, { model: "npc-specific-model" });
      expect(groq.calls[0].model).toBe("npc-specific-model");
      expect(openai.calls[0].model).not.toBe("npc-specific-model");
    });
  });

  describe("fallback", () => {
    it("falls back to Groq when OpenAI fails before any text", async () => {
      const openai = fakeClient([fail("429 rate limit")]);
      const groq = fakeClient([reply("From Groq")]);
      expect(await build(openai, groq).respond(PROMPT)).toBe("From Groq");
      expect(groq.calls).toHaveLength(1);
    });

    it("falls back when a streamed answer fails before the first chunk", async () => {
      const openai = fakeClient([fail("connection reset")]);
      const groq = fakeClient([streamOf(["Hi ", "there"])]);
      const deltas: string[] = [];
      const text = await build(openai, groq).respond(PROMPT, { stream: true, onDelta: (d) => deltas.push(d) });
      expect(text).toBe("Hi there");
      expect(deltas).toEqual(["Hi ", "there"]);
    });

    it("does NOT fall back once text was streamed (the TTS would speak the answer twice)", async () => {
      const openai = fakeClient([streamOf(["Hello "], "stream broke")]);
      const groq = fakeClient([streamOf(["Hello again"])]);
      const deltas: string[] = [];
      await expect(
        build(openai, groq).respond(PROMPT, { stream: true, onDelta: (d) => deltas.push(d) }),
      ).rejects.toThrow("stream broke");
      expect(groq.calls).toHaveLength(0);
      expect(deltas).toEqual(["Hello "]);
    });

    it("rethrows the last error when every provider fails", async () => {
      const openai = fakeClient([fail("openai down")]);
      const groq = fakeClient([fail("groq down")]);
      await expect(build(openai, groq).respond(PROMPT)).rejects.toThrow("groq down");
    });
  });

  describe("empty replies", () => {
    it("retries once with an explicit instruction when the model answers nothing", async () => {
      const openai = fakeClient([reply("   "), reply("Here I am.")]);
      const text = await build(openai, null).respond(PROMPT);
      expect(text).toBe("Here I am.");
      expect(openai.calls).toHaveLength(2);
      const retryMessages = openai.calls[1].messages;
      expect(retryMessages[retryMessages.length - 1]).toMatchObject({ role: "system" });
      expect(retryMessages[retryMessages.length - 1].content).toMatch(/vide/i);
    });
  });

  describe("tool calls (decision phase, then dialogue phase)", () => {
    const tools = [{ type: "function", function: { name: "give_item", parameters: { type: "object" } } }];

    it("runs the tool, feeds its result back, and answers without exposing any tool", async () => {
      const openai = fakeClient([
        reply("", [toolCall("t1", "give_item", '{"item":"bread"}')]), // decision phase
        reply("Take this bread."), // dialogue phase
      ]);
      const seen: Array<[string, string]> = [];
      const text = await build(openai, null).respond(PROMPT, {
        tools: tools as never,
        onToolCall: (name, args) => {
          seen.push([name, args]);
          return "item given";
        },
      });
      expect(text).toBe("Take this bread.");
      expect(seen).toEqual([["give_item", '{"item":"bread"}']]);
      const [decision, dialogue] = openai.calls;
      expect(decision.tools).toBeDefined();
      expect(dialogue.tools).toBeUndefined(); // the player-facing call can never leak a tool name
      expect(dialogue.messages.find((m) => m.role === "tool")).toMatchObject({
        tool_call_id: "t1",
        content: "item given",
      });
    });

    it("turns a failing tool into an error result instead of failing the whole reply", async () => {
      const openai = fakeClient([reply("", [toolCall("t1", "give_item")]), reply("Sorry, I cannot.")]);
      const text = await build(openai, null).respond(PROMPT, {
        tools: tools as never,
        onToolCall: () => {
          throw new Error("inventory full");
        },
      });
      expect(text).toBe("Sorry, I cannot.");
      const toolMessage = openai.calls[1].messages.find((m) => m.role === "tool");
      expect(toolMessage?.content).toBe("error: inventory full");
    });

    it("never forwards the internal no_action choice to the caller", async () => {
      const openai = fakeClient([reply("", [toolCall("t1", "no_action")]), reply("Nothing to do.")]);
      let called = false;
      const text = await build(openai, null).respond(PROMPT, {
        tools: tools as never,
        onToolCall: () => {
          called = true;
          return "x";
        },
      });
      expect(called).toBe(false);
      expect(text).toBe("Nothing to do.");
    });

    it("executes a tool call that the model wrote as text, and hides it from the player", async () => {
      // Llama sometimes emits "<function=name>{args}</function>" in the content instead of a structured call.
      const openai = fakeClient([
        reply('<function=give_item>{"item":"key"}</function>'),
        reply("Here is the key."),
      ]);
      const seen: string[] = [];
      const text = await build(openai, null).respond(PROMPT, {
        tools: tools as never,
        onToolCall: (name) => {
          seen.push(name);
          return "ok";
        },
      });
      expect(seen).toEqual(["give_item"]);
      expect(text).toBe("Here is the key.");
      expect(text).not.toMatch(/<function/i);
    });
  });
});
