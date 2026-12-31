import { jest } from "@jest/globals";
import { fallbackQuest, generateDungeonQuest, parseDungeonQuestRequest, type QuestProvider } from "../src/dungeonQuest.js";

const request = parseDungeonQuestRequest({
  site: { id: "Wolf", name: "La Gueule du loup", lore: "Une tanière de loups.", level: 2 },
  look: { id: "kama_dagger", name: "Dague kama" },
})!;
const player = { level: 3, maxLevel: 20 };
const good = {
  name: "Le croc de Skoll",
  lookItemId: "kama_dagger",
  objectiveItemName: "Dague de Skoll",
  objectiveDescription: "Reprends la dague au fond de la Gueule du loup, dans la salle la plus profonde.",
  missionPrompt: "Tu envoies le voyageur à la gueule du loup reprendre la dague. Il doit te la rapporter.",
};

function provider(label: string, ...replies: Array<object | string | Error>) {
  const calls: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  const p = {
    label,
    model: label,
    client: { chat: { completions: { create: async (body: unknown) => {
      calls.push(JSON.parse(JSON.stringify(body)));
      const next = replies.shift() ?? "";
      if (next instanceof Error) throw next;
      return { choices: [{ message: { content: typeof next === "string" ? next : JSON.stringify(next) } }] };
    } } } },
  } as QuestProvider;
  return { p, calls };
}

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("parseDungeonQuestRequest", () => {
  it("refuse une demande sans lieu ou sans apparence, et borne les textes du client", () => {
    expect(parseDungeonQuestRequest({})).toBeNull();
    expect(parseDungeonQuestRequest({ site: { id: "Wolf", name: "Loup" }, look: { id: "x" } })).toBeNull();
    const long = parseDungeonQuestRequest({ site: { id: "Wolf", name: "Loup", lore: "a\n".repeat(900), level: "4" }, look: request.look })!;
    expect(long.site.lore.length).toBeLessThanOrEqual(300);
    expect(long.site.lore).not.toContain("\n");
    expect(long.site.level).toBe(1);
  });
});

describe("generateDungeonQuest", () => {
  it("rend la quete du modele, qui connait le lieu, le niveau et les quetes passees", async () => {
    const { p, calls } = provider("openai", { ...good, lookItemId: "excalibur", rewardXP: 9999 });
    const past = { id: "m1", name: "Le lingot d'or", objectiveItemId: "gold_ingot", objectiveQuantity: 1, objectiveDescription: "Rapporte le lingot.", missionPrompt: "", hasObjectiveItem: false, started: true, completed: true };
    await expect(generateDungeonQuest(request, [past], player, [p])).resolves.toEqual(good); // rien d'autre que les champs attendus, l'apparence du client
    const prompt = calls[0].messages[0].content;
    for (const known of ["La Gueule du loup", "Une tanière de loups.", "niveau 3 sur 20", "Le lingot d'or", "Dague kama"]) expect(prompt).toContain(known);
  });

  it.each([
    ["lieu jamais nomme", { ...good, objectiveDescription: "Reprends la dague." }, "ne nomme pas"],
    ["champ manquant", { ...good, name: " " }, "name manquant"],
    ["titre trop long", { ...good, name: "x".repeat(61) }, "dépasse 60"],
    ["pas du JSON", "Voici ta quête !", "manquant"],
    ["JSON null", "null", "manquant"],
  ])("%s : refusee, l'erreur est renvoyee au modele qui corrige", async (_label, bad, reason) => {
    const { p, calls } = provider("openai", bad, good);
    await expect(generateDungeonQuest(request, [], player, [p])).resolves.toEqual(good);
    expect(calls[1].messages.at(-1)!.content).toContain(reason);
  });

  it("reconnait le lieu quand l'article se contracte ou que l'apostrophe est typographique", async () => {
    for (const [name, written] of [["Les Gardiens", "aux Gardiens"], ["Les Racines d'Yggdrasil", "au fond des racines d’Yggdrasil"]]) {
      const { p, calls } = provider("openai", { ...good, objectiveDescription: `Va ${written}.`, missionPrompt: `Tu envoies le voyageur ${written}.` });
      await generateDungeonQuest({ ...request, site: { ...request.site, name } }, [], player, [p]);
      expect(calls).toHaveLength(1);
    }
  });

  it("fournisseur en panne : le suivant prend le relais sans nouvel essai", async () => {
    const down = provider("openai", new Error("429"));
    const next = provider("groq", good);
    await expect(generateDungeonQuest(request, [], player, [down.p, next.p])).resolves.toEqual(good);
    expect(down.calls).toHaveLength(1);
  });

  it("plus aucun fournisseur : une quete de secours qui passe les memes controles", async () => {
    const spare = await generateDungeonQuest(request, [], player, []);
    expect(spare).toEqual(fallbackQuest(request));
    const { p, calls } = provider("openai", spare);
    await expect(generateDungeonQuest(request, [], player, [p])).resolves.toEqual(spare);
    expect(calls).toHaveLength(1);
  });
});

describe("cueillette", () => {
  const herbs = {
    site: { id: "HealingHerbs", name: "le village", lore: "Des plantes séchées dans les jardins.", level: 1 },
    look: { id: "HealingHerbs", name: "Herbes de guérison" },
    quantity: 8,
  };
  const picked = {
    name: "Pour les blessés",
    objectiveDescription: "Cueille 8 herbes de guérison dans les jardins du village.",
    missionPrompt: "Tu envoies le voyageur cueillir 8 herbes de guérison. Il doit te les rapporter.",
  };

  it("lit la quantite, et refuse une demande au nombre absurde", () => {
    expect(parseDungeonQuestRequest(herbs)).toEqual(herbs);
    for (const quantity of [0, -3, 2.5, 100, "8", null]) expect(parseDungeonQuestRequest({ ...herbs, quantity })).toBeNull();
  });

  it("la plante garde son nom du jeu, meme si le modele en invente un", async () => {
    const { p, calls } = provider("openai", { ...picked, objectiveItemName: "Fleur de lune" });
    await expect(generateDungeonQuest(herbs, [], player, [p])).resolves.toEqual({ ...picked, lookItemId: "HealingHerbs", objectiveItemName: "Herbes de guérison" });
    expect(calls[0].messages[0].content).not.toContain("donjon");
  });

  it.each([
    ["sans la plante", { ...picked, objectiveDescription: "Cueille 8 fleurs." }, "ne nomme pas"],
    ["mauvais nombre", { ...picked, missionPrompt: "Tu envoies le voyageur cueillir 18 herbes de guérison." }, "le nombre 8"],
  ])("%s : refusee, le modele corrige", async (_label, bad, reason) => {
    const { p, calls } = provider("openai", bad, picked);
    await expect(generateDungeonQuest(herbs, [], player, [p])).resolves.toMatchObject(picked);
    expect(calls[1].messages.at(-1)!.content).toContain(reason);
  });

  it("le malade est un vrai villageois : le modele le connait et doit le nommer", async () => {
    const sick = parseDungeonQuestRequest({ ...herbs, patient: "Harald" })!;
    expect(sick.patient).toBe("Harald");
    expect(parseDungeonQuestRequest({ ...herbs, patient: 3 })).toEqual(herbs);
    const named = { ...picked, objectiveDescription: `Harald tremble. ${picked.objectiveDescription}`, missionPrompt: `${picked.missionPrompt} C'est pour Harald.` };
    const { p, calls } = provider("openai", picked, named);
    await expect(generateDungeonQuest(sick, [], player, [p])).resolves.toMatchObject(named);
    expect(calls[0].messages[0].content).toContain("LE MALADE : Harald");
    expect(calls[0].messages[0].content).not.toContain("sans nom");
    expect(calls[1].messages.at(-1)!.content).toContain("ne nomme pas Harald");
  });

  it.each([undefined, "Harald"])("sans fournisseur : une cueillette de secours qui passe les memes controles (malade : %s)", async (patient) => {
    const asked = { ...herbs, ...(patient ? { patient } : {}) };
    const spare = await generateDungeonQuest(asked, [], player, []);
    const { p, calls } = provider("openai", spare);
    await expect(generateDungeonQuest(asked, [], player, [p])).resolves.toEqual(spare);
    expect(calls).toHaveLength(1);
  });
});
