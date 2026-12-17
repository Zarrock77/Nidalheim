import OpenAI from "openai";

const PROVIDER_IDS = ["openai", "groq"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface LlmProvider {
  id: ProviderId;
  client: OpenAI;
}

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

function access(): Record<ProviderId, { apiKey: string; baseURL?: string }> {
  return {
    openai: { apiKey: process.env.OPENAI_API_KEY || "" },
    groq: { apiKey: process.env.LLM_API_KEY || process.env.GROQ_API_KEY || "", baseURL: process.env.LLM_BASE_URL || GROQ_BASE_URL },
  };
}

let cached: { key: string; providers: LlmProvider[] } | null = null;

export function llmProviders(): LlmProvider[] {
  const settings = access();
  const ids = PROVIDER_IDS.filter((id) => settings[id].apiKey);
  const key = JSON.stringify(ids.map((id) => [id, settings[id]]));
  if (cached?.key === key) return cached.providers;
  console.log(`[llm] fournisseurs, dans l'ordre : ${ids.join(", ") || "aucun"}`);
  cached = { key, providers: ids.map((id) => ({ id, client: new OpenAI(settings[id]) })) };
  return cached.providers;
}
