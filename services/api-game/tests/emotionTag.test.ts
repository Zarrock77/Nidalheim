import { describe, expect, test } from "@jest/globals";
import { jest } from "@jest/globals";
import type { ChatPromptMessage } from "../src/providers/chatEngine.js";
import { parseEmotionTag, stripEmotionTag, EmotionTagStripper, respondWithEmotion } from "../src/emotionTag.js";

describe("parseEmotionTag", () => {
  test("lit une emotion connue en tete et retire la balise", () => {
    expect(parseEmotionTag("[angry] Le fer ne ment pas.")).toEqual({ emotion: "angry", rest: "Le fer ne ment pas." });
  });
  test("accepte la casse et les espaces", () => {
    expect(parseEmotionTag("  [ANGRY]   Bonjour.").emotion).toBe("angry");
  });
  test("une emotion inventee est ignoree mais la balise part quand meme", () => {
    expect(parseEmotionTag("[hysterical] Bonjour.")).toEqual({ emotion: null, rest: "Bonjour." });
  });
  test("sans balise, le texte est rendu intact", () => {
    expect(parseEmotionTag("Bonjour, voyageur.")).toEqual({ emotion: null, rest: "Bonjour, voyageur." });
  });
  test("une balise au milieu n est pas touchee", () => {
    expect(stripEmotionTag("Bonjour [angry] voyageur.")).toBe("Bonjour [angry] voyageur.");
  });
});

function run(deltas: string[]) {
  const seen: (string | null)[] = [];
  const s = new EmotionTagStripper((e) => seen.push(e));
  let out = deltas.map((d) => s.push(d)).join("");
  out += s.finish();
  return { out, emotion: s.getEmotion(), seen };
}

describe("EmotionTagStripper en flux", () => {
  test("retire une balise coupee en plusieurs morceaux", () => {
    const r = run(["[", "ang", "ry] ", "Le fer", " ne ment pas."]);
    expect(r.out).toBe("Le fer ne ment pas.");
    expect(r.emotion).toBe("angry");
  });
  test("ne retient rien quand il n y a pas de balise", () => {
    const r = run(["Bonjour", ", voyageur."]);
    expect(r.out).toBe("Bonjour, voyageur.");
    expect(r.emotion).toBeNull();
  });
  test("une emotion inconnue laisse la voix neutre", () => {
    const r = run(["[furious] ", "Bonjour."]);
    expect(r.out).toBe("Bonjour.");
    expect(r.emotion).toBeNull();
  });
  test("un crochet ouvert jamais ferme ne bloque pas la reponse", () => {
    const r = run(["[", "ceci est un texte beaucoup trop long pour etre une balise"]);
    expect(r.out).toBe("[ceci est un texte beaucoup trop long pour etre une balise");
    expect(r.emotion).toBeNull();
  });
  test("l emotion n est decidee qu une fois", () => {
    const r = run(["[sad] ", "Bonjour.", " [angry] encore."]);
    expect(r.out).toBe("Bonjour. [angry] encore.");
    expect(r.seen).toHaveLength(1);
    expect(r.emotion).toBe("sad");
  });
  test("une reponse vide ne casse rien", () => {
    expect(run([]).out).toBe("");
    expect(run([""]).out).toBe("");
  });
});

describe("respondWithEmotion", () => {
  const messages: ChatPromptMessage[] = [{ role: "system", content: "Tu es Olaf." }, { role: "user", content: "Bonjour" }];
  const replier = (deltas: string[]) => ({
    respond: jest.fn(async (_messages: ChatPromptMessage[], opts: { onDelta?: (d: string) => void }) => {
      for (const d of deltas) opts.onDelta?.(d);
      return deltas.join("");
    }),
  });

  test("sans voix expressive, le prompt et la reponse sont intacts", async () => {
    const r = replier(["Bonjour."]);
    expect(await respondWithEmotion(r, messages, () => {}, null)).toBe("Bonjour.");
    expect(r.respond.mock.calls[0][0]).toBe(messages);
  });

  test("demande l humeur, la donne a la voix avant le premier mot, et ne laisse rien fuiter", async () => {
    const order: string[] = [];
    const r = replier(["[an", "gry] ", "Dehors", " !"]);
    const full = await respondWithEmotion(r, messages, (d) => order.push(d), (e) => order.push(`humeur=${e}`));
    expect(order).toEqual(["humeur=angry", "Dehors", " !"]);
    expect(full).toBe("Dehors !");
    expect(r.respond.mock.calls[0][0][0].content).toMatch(/^Tu es Olaf\.[\s\S]*angry/);
    expect(r.respond.mock.calls[0][0][1]).toEqual(messages[1]);
  });
});
