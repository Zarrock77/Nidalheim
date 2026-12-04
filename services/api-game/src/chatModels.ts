import type { ChatProvider } from "./providers/chatEngine.js";
import { llmProviders, type ProviderId } from "./providers/llmProviders.js";
import type { Npc } from "./types.js";

export type ChatModels = Record<ProviderId, string>;

export const DEFAULT_OPENAI_CHAT_MODEL = "gpt-5.4-mini";
export const DEFAULT_GROQ_CHAT_MODEL = "openai/gpt-oss-120b";

export function resolveChatModels(npc?: Pick<Npc, "llmModel"> | null): ChatModels {
  const openai = npc?.llmModel?.trim() || process.env.OPENAI_FALLBACK_MODEL || DEFAULT_OPENAI_CHAT_MODEL;
  return {
    openai,
    groq: process.env.CHAT_LLM_MODEL || DEFAULT_GROQ_CHAT_MODEL,
    ikhdev: process.env.IKHDEV_CHAT_MODEL || openai,
  };
}

export function chatProviders(npc?: Pick<Npc, "llmModel"> | null): ChatProvider[] {
  const models = resolveChatModels(npc);
  return llmProviders().map((p) => ({ label: p.id, client: p.client, model: models[p.id] }));
}
