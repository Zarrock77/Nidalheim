import { afterEach, beforeEach, describe, expect, it, jest, test } from "@jest/globals";
import type OpenAI from "openai";
import { ChatEngine, type ChatPromptMessage, type ChatProvider } from "../src/providers/chatEngine.js";

// ChatEngine is on the critical path of every NPC reply (text and voice). These tests replace the
// OpenAI-compatible clients by scripted fakes, so no network and no API key are needed.

const MESSAGES = [{ role: "user" as const, content: "Salut" }];

interface FakeProvider extends ChatProvider {
  asked: string[];
}

function provider(label: string, answer: () => unknown): FakeProvider {
  const asked: string[] = [];
  const create = async (args: { model: string }): Promise<unknown> => {
    asked.push(args.model);
    return answer();
  };
  return { label, model: `${label}-model`, asked, client: { chat: { completions: { create } } } as unknown as OpenAI };
}

const says = (text: string) => () => ({ choices: [{ message: { content: text } }] });
const fails = (message: string) => () => {
  throw new Error(message);
};
async function* stream(parts: string[], error?: string): AsyncGenerator<unknown> {
  for (const content of parts) yield { choices: [{ delta: { content } }] };
  if (error) throw new Error(error);
}

type Msg = { role: string; content?: string | null; tool_call_id?: string };
type CreateArgs = { model: string; messages: Msg[]; tools?: unknown[]; stream?: boolean };
type Step = (args: CreateArgs) => unknown;

interface ScriptedProvider extends ChatProvider {
  calls: CreateArgs[];
}

function scripted(label: string, script: Step[]): ScriptedProvider {
  const calls: CreateArgs[] = [];
  const create = async (args: CreateArgs): Promise<unknown> => {
    calls.push(args);
    const step = script.shift();
    if (!step) throw new Error("fake client: no scripted response left");
    return step(args);
  };
  return { label, model: `${label}-model`, calls, client: { chat: { completions: { create } } } as unknown as OpenAI };
}

const reply = (content: string, toolCalls: unknown[] = []): Step => () => ({
  choices: [{ message: { content, tool_calls: toolCalls } }],
});

const fail = (message: string): Step => () => {
  throw new Error(message);
};

const streamOf = (chunks: string[]): Step => () => stream(chunks);

const toolCall = (id: string, name: string, args = "{}") => ({
  id,
  type: "function",
  function: { name, arguments: args },
});

const PROMPT: ChatPromptMessage[] = [
  { role: "system", content: "You are an NPC." },
  { role: "user", content: "Hello" },
];

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("ChatEngine", () => {
  test("asks the first provider, with its own model, and leaves the others alone when it answers", async () => {
    const first = provider("first", says("Bonjour."));
    const second = provider("second", says("Autre."));
    await expect(new ChatEngine([first, second]).respond(MESSAGES)).resolves.toBe("Bonjour.");
    expect([first.asked, second.asked]).toEqual([["first-model"], []]);
  });

  test("moves on to the next provider, in the order given, when one fails", async () => {
    const first = provider("first", fails("503"));
    const second = provider("second", fails("429"));
    const third = provider("third", says("Me voila."));
    await expect(new ChatEngine([first, second, third]).respond(MESSAGES)).resolves.toBe("Me voila.");
    expect([first.asked, second.asked, third.asked]).toEqual([["first-model"], ["second-model"], ["third-model"]]);
  });

  test("gives the last error when every provider fails", async () => {
    const engine = new ChatEngine([provider("first", fails("503")), provider("second", fails("429"))]);
    await expect(engine.respond(MESSAGES)).rejects.toThrow("429");
  });

  test("does not move on once words have been streamed", async () => {
    const first = provider("first", () => stream(["Bon"], "coupure"));
    const second = provider("second", () => stream(["Autre."]));
    const heard: string[] = [];
    const answer = new ChatEngine([first, second]).respond(MESSAGES, { stream: true, onDelta: (delta) => heard.push(delta) });
    await expect(answer).rejects.toThrow("coupure");
    expect(heard).toEqual(["Bon"]);
    expect(second.asked).toEqual([]);
  });

  test("cannot be built without a provider", () => {
    expect(() => new ChatEngine([])).toThrow();
  });

  it("accepts a single provider and answers from it", async () => {
    const only = scripted("only", [reply("From the only one")]);
    expect(await new ChatEngine([only]).respond(PROMPT)).toBe("From the only one");
  });

  describe("fallback", () => {
    it("falls back when a streamed answer fails before the first chunk", async () => {
      const first = scripted("first", [fail("connection reset")]);
      const second = scripted("second", [streamOf(["Hi ", "there"])]);
      const deltas: string[] = [];
      const text = await new ChatEngine([first, second]).respond(PROMPT, { stream: true, onDelta: (d) => deltas.push(d) });
      expect(text).toBe("Hi there");
      expect(deltas).toEqual(["Hi ", "there"]);
    });

    it("keeps the words of a streamed answer that also carries tool-call fragments", async () => {
      const chunks = [
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "give_", arguments: '{"item":' } }] } }] },
        { choices: [{ delta: { content: "Voila." } }] },
        { choices: [{ delta: { tool_calls: [{ function: { name: "item", arguments: '"bread"}' } }] } }] },
      ];
      const first = scripted("first", [
        () =>
          (async function* () {
            yield* chunks;
          })(),
      ]);
      const deltas: string[] = [];
      const text = await new ChatEngine([first]).respond(PROMPT, { stream: true, onDelta: (d) => deltas.push(d) });
      expect(text).toBe("Voila.");
      expect(deltas).toEqual(["Voila."]);
    });
  });

  describe("empty replies", () => {
    it("retries once with an explicit instruction when the model answers nothing", async () => {
      const first = scripted("first", [reply("   "), reply("Here I am.")]);
      const text = await new ChatEngine([first]).respond(PROMPT);
      expect(text).toBe("Here I am.");
      expect(first.calls).toHaveLength(2);
      const retryMessages = first.calls[1].messages;
      expect(retryMessages[retryMessages.length - 1]).toMatchObject({ role: "system" });
      expect(retryMessages[retryMessages.length - 1].content).toMatch(/vide/i);
    });
  });

  describe("tool calls (decision phase, then dialogue phase)", () => {
    const tools = [{ type: "function", function: { name: "give_item", parameters: { type: "object" } } }];

    it("runs the tool, feeds its result back, and answers without exposing any tool", async () => {
      const first = scripted("first", [
        reply("", [toolCall("t1", "give_item", '{"item":"bread"}')]),
        reply("Take this bread."),
      ]);
      const seen: Array<[string, string]> = [];
      const text = await new ChatEngine([first]).respond(PROMPT, {
        tools: tools as never,
        onToolCall: (name, args) => {
          seen.push([name, args]);
          return "item given";
        },
      });
      expect(text).toBe("Take this bread.");
      expect(seen).toEqual([["give_item", '{"item":"bread"}']]);
      const [decision, dialogue] = first.calls;
      expect(decision.tools).toBeDefined();
      expect(dialogue.tools).toBeUndefined();
      expect(dialogue.messages.find((m) => m.role === "tool")).toMatchObject({
        tool_call_id: "t1",
        content: "item given",
      });
    });

    it("turns a failing tool into an error result instead of failing the whole reply", async () => {
      const first = scripted("first", [reply("", [toolCall("t1", "give_item")]), reply("Sorry, I cannot.")]);
      const text = await new ChatEngine([first]).respond(PROMPT, {
        tools: tools as never,
        onToolCall: () => {
          throw new Error("inventory full");
        },
      });
      expect(text).toBe("Sorry, I cannot.");
      const toolMessage = first.calls[1].messages.find((m) => m.role === "tool");
      expect(toolMessage?.content).toBe("error: inventory full");
    });

    it("never forwards the internal no_action choice to the caller", async () => {
      const first = scripted("first", [reply("", [toolCall("t1", "no_action")]), reply("Nothing to do.")]);
      let called = false;
      const text = await new ChatEngine([first]).respond(PROMPT, {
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
      const first = scripted("first", [
        reply('<function=give_item>{"item":"key"}</function>'),
        reply("Here is the key."),
      ]);
      const seen: string[] = [];
      const text = await new ChatEngine([first]).respond(PROMPT, {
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
