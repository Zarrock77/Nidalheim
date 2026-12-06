import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { llmProviders } from "../src/providers/llmProviders.js";

const saved = { ...process.env };
const VARIABLES = ["OPENAI_API_KEY", "LLM_API_KEY", "GROQ_API_KEY", "LLM_BASE_URL"];

beforeEach(() => {
  for (const name of VARIABLES) delete process.env[name];
  jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...saved };
  jest.restoreAllMocks();
});

describe("llmProviders", () => {
  test("keeps only the providers that have a key", () => {
    expect(llmProviders()).toEqual([]);
    process.env.GROQ_API_KEY = "gsk-test";
    expect(llmProviders().map((p) => p.id)).toEqual(["groq"]);
  });

  test("puts OpenAI first, then Groq", () => {
    process.env.LLM_API_KEY = "gsk-test";
    process.env.OPENAI_API_KEY = "sk-test";
    expect(llmProviders().map((p) => p.id)).toEqual(["openai", "groq"]);
  });

  test("sends Groq to its own address", () => {
    process.env.GROQ_API_KEY = "gsk-test";
    expect(llmProviders().map((p) => [p.id, p.client.baseURL])).toEqual([["groq", "https://api.groq.com/openai/v1"]]);
    process.env.LLM_BASE_URL = "https://autre.example/v1";
    expect(llmProviders().map((p) => p.client.baseURL)).toEqual(["https://autre.example/v1"]);
  });

  test("keeps the same clients while nothing changes", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    expect(llmProviders()).toBe(llmProviders());
  });
});
