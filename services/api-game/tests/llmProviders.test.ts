import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { llmProviders, parseProviderOrder } from "../src/providers/llmProviders.js";

const saved = { ...process.env };
const VARIABLES = ["OPENAI_API_KEY", "LLM_API_KEY", "GROQ_API_KEY", "LLM_BASE_URL", "IKHDEV_API_KEY", "IKHDEV_BASE_URL", "LLM_PROVIDER_ORDER"];

beforeEach(() => {
  for (const name of VARIABLES) delete process.env[name];
  jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...saved };
  jest.restoreAllMocks();
});

describe("parseProviderOrder", () => {
  test("puts OpenAI first, then Groq, then ikhdev when nothing is asked", () => {
    expect(parseProviderOrder(undefined)).toEqual({ order: ["openai", "groq", "ikhdev"], unknown: [] });
    expect(parseProviderOrder("  ").order).toEqual(["openai", "groq", "ikhdev"]);
  });

  test("moves the providers asked for to the front and keeps the others behind them", () => {
    expect(parseProviderOrder("ikhdev").order).toEqual(["ikhdev", "openai", "groq"]);
    expect(parseProviderOrder(" Groq , ikhdev ").order).toEqual(["groq", "ikhdev", "openai"]);
    expect(parseProviderOrder("ikhdev,openai,ikhdev").order).toEqual(["ikhdev", "openai", "groq"]);
  });

  test("names what it does not know and leaves it out", () => {
    expect(parseProviderOrder("ikdev,groq")).toEqual({ order: ["groq", "openai", "ikhdev"], unknown: ["ikdev"] });
  });
});

describe("llmProviders", () => {
  test("keeps only the providers that have a key", () => {
    expect(llmProviders()).toEqual([]);
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.IKHDEV_API_KEY = "sk-ikh";
    expect(llmProviders().map((p) => p.id)).toEqual(["openai", "ikhdev"]);
  });

  test("tries them in the order asked", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_API_KEY = "gsk-test";
    process.env.IKHDEV_API_KEY = "sk-ikh";
    expect(llmProviders().map((p) => p.id)).toEqual(["openai", "groq", "ikhdev"]);
    process.env.LLM_PROVIDER_ORDER = "ikhdev";
    expect(llmProviders().map((p) => p.id)).toEqual(["ikhdev", "openai", "groq"]);
  });

  test("warns about a provider it does not know", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_PROVIDER_ORDER = "ikdev";
    expect(llmProviders().map((p) => p.id)).toEqual(["openai"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ikdev"));
  });

  test("sends Groq and ikhdev to their own address", () => {
    process.env.GROQ_API_KEY = "gsk-test";
    process.env.IKHDEV_API_KEY = "sk-ikh";
    expect(llmProviders().map((p) => [p.id, p.client.baseURL])).toEqual([
      ["groq", "https://api.groq.com/openai/v1"],
      ["ikhdev", "https://api.ikhdev.net/v1"],
    ]);
    process.env.IKHDEV_BASE_URL = "https://autre.example/v1";
    expect(llmProviders().find((p) => p.id === "ikhdev")?.client.baseURL).toBe("https://autre.example/v1");
  });

  test("keeps the same clients while nothing changes", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    expect(llmProviders()).toBe(llmProviders());
  });
});
