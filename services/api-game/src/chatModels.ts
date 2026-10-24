import type { Npc } from "./types.js";

export interface ChatModels {
  openaiModel: string;
  groqModel: string;
}

export const DEFAULT_OPENAI_CHAT_MODEL = "gpt-5.4-mini";
export const DEFAULT_GROQ_CHAT_MODEL = "openai/gpt-oss-120b";

export function resolveChatModels(npc?: Pick<Npc, "llmModel"> | null): ChatModels {
  const configured = npc?.llmModel?.trim();
  return {
    openaiModel: configured || process.env.OPENAI_FALLBACK_MODEL || DEFAULT_OPENAI_CHAT_MODEL,
    groqModel: process.env.CHAT_LLM_MODEL || DEFAULT_GROQ_CHAT_MODEL,
  };
}
