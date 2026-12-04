import OpenAI from "openai";

export const PROVIDER_IDS = ["openai", "groq", "ikhdev"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface LlmProvider {
  id: ProviderId;
  client: OpenAI;
}

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const IKHDEV_BASE_URL = "https://api.ikhdev.net/v1";

function isProviderId(name: string): name is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(name);
}

export function parseProviderOrder(raw: string | undefined): { order: ProviderId[]; unknown: string[] } {
  const names = (raw ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  return {
    order: [...new Set([...names.filter(isProviderId), ...PROVIDER_IDS])],
    unknown: names.filter((name) => !isProviderId(name)),
  };
}

function access(): Record<ProviderId, { apiKey: string; baseURL?: string }> {
  return {
    openai: { apiKey: process.env.OPENAI_API_KEY || "" },
    groq: { apiKey: process.env.LLM_API_KEY || process.env.GROQ_API_KEY || "", baseURL: process.env.LLM_BASE_URL || GROQ_BASE_URL },
    ikhdev: { apiKey: process.env.IKHDEV_API_KEY || "", baseURL: process.env.IKHDEV_BASE_URL || IKHDEV_BASE_URL },
  };
}

let cached: { key: string; providers: LlmProvider[] } | null = null;

export function llmProviders(): LlmProvider[] {
  const settings = access();
  const { order, unknown } = parseProviderOrder(process.env.LLM_PROVIDER_ORDER);
  const ids = order.filter((id) => settings[id].apiKey);
  const key = JSON.stringify([ids.map((id) => [id, settings[id]]), unknown]);
  if (cached?.key === key) return cached.providers;
  if (unknown.length) console.warn(`[llm] LLM_PROVIDER_ORDER : fournisseur inconnu ignore (${unknown.join(", ")})`);
  console.log(`[llm] fournisseurs, dans l'ordre : ${ids.join(", ") || "aucun"}`);
  cached = { key, providers: ids.map((id) => ({ id, client: new OpenAI(settings[id]) })) };
  return cached.providers;
}
