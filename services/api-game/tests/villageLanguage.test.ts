import { FRENCH_ONLY, soundsEnglish } from "../src/villageLanguage.js";

describe("soundsEnglish", () => {
  test("what the villagers really say passes", () => {
    for (const text of [
      "Bonne garde, Harald. On va devoir faire ouvrir pour rejoindre nos postes.",
      "Halte ! Qui es-tu, et que viens-tu chercher à Nidalheim ?",
      "Oui, j’y vais. Ulf doit ouvrir pour qu’on puisse rejoindre nos postes.",
      "Olaf, passe vite de l’autre côté pendant que la porte est ouverte !",
      "Écarte-toi de la porte !",
      "Lâche le treuil !",
      "Halte !",
      "Rien a signaler.",
      "He, toi ! Halte !",
      "Aujourd'hui Ulf n'ouvre a personne.",
      "Il m'a dit « the gate », je n'ai pas compris.",
    ]) {
      expect(soundsEnglish(text)).toBe(false);
    }
  });

  test("a line said in English is caught", () => {
    for (const text of [
      "Aye, let's ask Ulf at the winch. The gate stays shut till he opens it.",
      "Halt! Who are you?",
      "Hold the gate!",
      "I'll go and tell Gunnar.",
      "Bonne garde, Harald. The gate is shut and we wait here.",
    ]) {
      expect(soundsEnglish(text)).toBe(true);
    }
  });

  test("the rule given to every villager names the language", () => {
    expect(FRENCH_ONLY).toContain("seulement francais");
  });
});
