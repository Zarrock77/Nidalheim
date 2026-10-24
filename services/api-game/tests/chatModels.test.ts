import { describe, expect, test, beforeEach, afterEach } from "@jest/globals";
import { resolveChatModels, DEFAULT_OPENAI_CHAT_MODEL, DEFAULT_GROQ_CHAT_MODEL } from "../src/chatModels.js";

const saved = { ...process.env };
beforeEach(() => {
  delete process.env.OPENAI_FALLBACK_MODEL;
  delete process.env.CHAT_LLM_MODEL;
});
afterEach(() => {
  process.env = { ...saved };
});

describe("resolveChatModels", () => {
  test("sans llm_model, le PNJ prend le modele par defaut", () => {
    expect(resolveChatModels({ llmModel: null })).toEqual({
      openaiModel: DEFAULT_OPENAI_CHAT_MODEL,
      groqModel: DEFAULT_GROQ_CHAT_MODEL,
    });
  });

  test("llm_model renseigne change le modele primaire du PNJ", () => {
    expect(resolveChatModels({ llmModel: "gpt-5.5" }).openaiModel).toBe("gpt-5.5");
  });

  test("deux PNJ differents donnent deux modeles differents", () => {
    const olaf = resolveChatModels({ llmModel: "gpt-5.4-mini" });
    const sigrid = resolveChatModels({ llmModel: "gpt-5.5" });
    expect(olaf.openaiModel).not.toBe(sigrid.openaiModel);
  });

  test("une valeur vide ou blanche retombe sur le defaut", () => {
    expect(resolveChatModels({ llmModel: "   " }).openaiModel).toBe(DEFAULT_OPENAI_CHAT_MODEL);
    expect(resolveChatModels(null).openaiModel).toBe(DEFAULT_OPENAI_CHAT_MODEL);
  });

  test("llm_model prime sur OPENAI_FALLBACK_MODEL", () => {
    process.env.OPENAI_FALLBACK_MODEL = "gpt-env";
    expect(resolveChatModels({ llmModel: "gpt-npc" }).openaiModel).toBe("gpt-npc");
    expect(resolveChatModels({ llmModel: null }).openaiModel).toBe("gpt-env");
  });

  test("le modele Groq de secours reste celui de l environnement", () => {
    process.env.CHAT_LLM_MODEL = "groq-env";
    expect(resolveChatModels({ llmModel: "gpt-npc" }).groqModel).toBe("groq-env");
  });
});
