import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type OpenAI from "openai";
import { ChatEngine, type ChatProvider } from "../src/providers/chatEngine.js";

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

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("ChatEngine", () => {
  test("asks the first provider, with its own model, and leaves the others alone when it answers", async () => {
    const first = provider("ikhdev", says("Bonjour."));
    const second = provider("openai", says("Autre."));
    await expect(new ChatEngine([first, second]).respond(MESSAGES)).resolves.toBe("Bonjour.");
    expect([first.asked, second.asked]).toEqual([["ikhdev-model"], []]);
  });

  test("moves on to the next provider, in the order given, when one fails", async () => {
    const first = provider("ikhdev", fails("503"));
    const second = provider("openai", fails("429"));
    const third = provider("groq", says("Me voila."));
    await expect(new ChatEngine([first, second, third]).respond(MESSAGES)).resolves.toBe("Me voila.");
    expect([first.asked, second.asked, third.asked]).toEqual([["ikhdev-model"], ["openai-model"], ["groq-model"]]);
  });

  test("gives the last error when every provider fails", async () => {
    const engine = new ChatEngine([provider("ikhdev", fails("503")), provider("openai", fails("429"))]);
    await expect(engine.respond(MESSAGES)).rejects.toThrow("429");
  });

  test("does not move on once words have been streamed", async () => {
    const first = provider("ikhdev", () => stream(["Bon"], "coupure"));
    const second = provider("openai", () => stream(["Autre."]));
    const heard: string[] = [];
    const reply = new ChatEngine([first, second]).respond(MESSAGES, { stream: true, onDelta: (delta) => heard.push(delta) });
    await expect(reply).rejects.toThrow("coupure");
    expect(heard).toEqual(["Bon"]);
    expect(second.asked).toEqual([]);
  });

  test("cannot be built without a provider", () => {
    expect(() => new ChatEngine([])).toThrow();
  });
});
