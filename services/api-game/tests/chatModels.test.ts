import { describe, expect, test, beforeEach, afterEach } from "@jest/globals";
import { chatProviders, resolveChatModels, DEFAULT_OPENAI_CHAT_MODEL, DEFAULT_GROQ_CHAT_MODEL } from "../src/chatModels.js";

const saved = { ...process.env };
const VARIABLES = ["OPENAI_FALLBACK_MODEL", "CHAT_LLM_MODEL", "OPENAI_API_KEY", "LLM_API_KEY", "GROQ_API_KEY"];
beforeEach(() => {
  for (const name of VARIABLES) delete process.env[name];
});
afterEach(() => {
  process.env = { ...saved };
});

describe("resolveChatModels", () => {
  test("sans llm_model, le PNJ prend le modele par defaut", () => {
    expect(resolveChatModels({ llmModel: null })).toEqual({
      openai: DEFAULT_OPENAI_CHAT_MODEL,
      groq: DEFAULT_GROQ_CHAT_MODEL,
    });
  });

  test("llm_model renseigne change le modele primaire du PNJ", () => {
    expect(resolveChatModels({ llmModel: "gpt-5.5" }).openai).toBe("gpt-5.5");
  });

  test("deux PNJ differents donnent deux modeles differents", () => {
    const olaf = resolveChatModels({ llmModel: "gpt-5.4-mini" });
    const sigrid = resolveChatModels({ llmModel: "gpt-5.5" });
    expect(olaf.openai).not.toBe(sigrid.openai);
  });

  test("une valeur vide ou blanche retombe sur le defaut", () => {
    expect(resolveChatModels({ llmModel: "   " }).openai).toBe(DEFAULT_OPENAI_CHAT_MODEL);
    expect(resolveChatModels(null).openai).toBe(DEFAULT_OPENAI_CHAT_MODEL);
  });

  test("llm_model prime sur OPENAI_FALLBACK_MODEL", () => {
    process.env.OPENAI_FALLBACK_MODEL = "gpt-env";
    expect(resolveChatModels({ llmModel: "gpt-npc" }).openai).toBe("gpt-npc");
    expect(resolveChatModels({ llmModel: null }).openai).toBe("gpt-env");
  });

  test("le modele Groq de secours reste celui de l environnement", () => {
    process.env.CHAT_LLM_MODEL = "groq-env";
    expect(resolveChatModels({ llmModel: "gpt-npc" }).groq).toBe("groq-env");
  });
});

describe("chatProviders", () => {
  test("donne a chaque fournisseur qui a une cle son modele, OpenAI en premier", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_API_KEY = "gsk-test";
    process.env.CHAT_LLM_MODEL = "groq-env";
    expect(chatProviders({ llmModel: "gpt-npc" }).map((p) => [p.label, p.model])).toEqual([["openai", "gpt-npc"], ["groq", "groq-env"]]);
  });
});
