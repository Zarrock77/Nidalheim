import { jest } from "@jest/globals";
import { allowedVerbsFor, buildDecisionMessages, buildReferences, defaultProviders, runDecision, type DecisionProvider } from "../src/villageDecision.js";
import { permittedVerbs } from "../src/villageVerbs.js";
import { makeSnapshot, makeView, makeWorld, worldNpc } from "./villageFixtures.js";

function provider(replies: Array<string | Error>, label = "fake"): { provider: DecisionProvider; calls: Array<Record<string, any>> } {
  const calls: Array<Record<string, any>> = [];
  const p: DecisionProvider = {
    label,
    model: `${label}-model`,
    client: {
      chat: {
        completions: {
          create: async (args) => {
            calls.push(JSON.parse(JSON.stringify(args)));
            const next = replies.shift() ?? `{"actions":[]}`;
            if (next instanceof Error) throw next;
            return { choices: [{ message: { content: next } }] };
          },
        },
      },
    },
  };
  return { provider: p, calls };
}

const actions = (...list: Array<Record<string, unknown>>) => JSON.stringify({ actions: list });

let warn: ReturnType<typeof jest.spyOn>;
let error: ReturnType<typeof jest.spyOn>;
let log: ReturnType<typeof jest.spyOn>;
beforeEach(() => {
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  error = jest.spyOn(console, "error").mockImplementation(() => {});
  log = jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
  log.mockRestore();
});

describe("runDecision", () => {
  test("extracts what the character just decided, as a JSON call at temperature 0", async () => {
    const { provider: p, calls } = provider([actions({ verb: "set_gate", state: "open" })]);
    const result = await runDecision({ kind: "turn", view: makeView("ulf"), userText: "Ouvre la porte.", npcReply: "Bien, j'ouvre." }, { providers: [p] });
    expect(result).toEqual({ verbs: [{ verb: "set_gate", state: "open" }], errors: [], calls: 1, answered: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: "fake-model", temperature: 0, seed: 7, response_format: { type: "json_object" } });
    expect(calls[0].messages[1].content).toContain("Dernier message du voyageur : « Ouvre la porte. »");
    expect(calls[0].messages[1].content).toContain("Reponse d'Ulf : « Bien, j'ouvre. »");
  });

  test("an empty list is a normal answer", async () => {
    const { provider: p, calls } = provider([`{"actions":[]}`]);
    expect(await runDecision({ kind: "turn", view: makeView("olaf"), userText: "Bonjour", npcReply: "Bonjour." }, { providers: [p] })).toEqual({ verbs: [], errors: [], calls: 1, answered: true });
    expect(calls).toHaveLength(1);
  });

  test("a refused verb is sent back with its reason in French and corrected", async () => {
    const { provider: p, calls } = provider([
      actions({ verb: "assign", npc: "olaf", place: "forge", from: 6, to: 12, label: "garde" }),
      actions({ verb: "assign", npc: "olaf", place: "gate_front_left", from: 6, to: 12, label: "garde devant la grande porte" }),
    ]);
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p] });
    expect(result.verbs).toEqual([{ verb: "assign", npc: "olaf", place: "gate_front_left", from: 6, to: 12, label: "garde devant la grande porte" }]);
    expect(result.calls).toBe(2);
    const second = calls[1].messages;
    expect(second).toHaveLength(4);
    expect(second[2].role).toBe("assistant");
    expect(second[3].content).toContain("REFUSEES");
    expect(second[3].content).toContain("le lieu \"forge\" n'existe pas dans le village");
  });

  test("gives up after three tries and never applies a refused verb by force", async () => {
    const bad = actions({ verb: "note", text: "Vu." }, { verb: "assign", npc: "ragnvald", place: "yard", from: 6, to: 8 });
    const { provider: p, calls } = provider([bad, bad, bad, bad]);
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p] });
    expect(calls).toHaveLength(3);
    expect(result.calls).toBe(3);
    expect(result.verbs).toEqual([{ verb: "note", text: "Vu." }]);
    expect(result.errors).toEqual([expect.stringContaining("n'est pas sous tes ordres directs")]);
    expect(result.answered).toBe(true);
  });

  test("unreadable JSON counts as a try and yields nothing", async () => {
    const { provider: p, calls } = provider(["pas du json", "toujours pas", "[]"]);
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p] });
    expect(calls).toHaveLength(3);
    expect(result.verbs).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.answered).toBe(false);
  });

  test("when every provider fails, the decision counts as not taken", async () => {
    const first = provider([new Error("timeout"), new Error("timeout"), new Error("timeout")], "a");
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [first.provider] });
    expect(result).toEqual({ verbs: [], errors: [], calls: 1, answered: false });
  });

  test("falls back to the next provider when a call fails", async () => {
    const first = provider([new Error("429 rate limit")], "a");
    const second = provider([actions({ verb: "note", text: "Rien a signaler." })], "b");
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [first.provider, second.provider] });
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(1);
    expect(result).toEqual({ verbs: [{ verb: "note", text: "Rien a signaler." }], errors: [], calls: 2, answered: true });
  });

  test("stops when the budget is spent, before calling any model", async () => {
    const { provider: p, calls } = provider([actions({ verb: "note", text: "x" })]);
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p], spend: () => false });
    expect(calls).toHaveLength(0);
    expect(result).toEqual({ verbs: [], errors: [], calls: 0, answered: false });
  });

  test("the budget is charged once per model call", async () => {
    let left = 2;
    const bad = actions({ verb: "assign", npc: "ragnvald", place: "yard", from: 6, to: 8 });
    const { provider: p, calls } = provider([bad, bad, bad]);
    const result = await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p], spend: () => left-- > 0 });
    expect(calls).toHaveLength(2);
    expect(result.calls).toBe(2);
    expect(result.verbs).toEqual([]);
  });

  test("returns nothing without any provider", async () => {
    expect(await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [] })).toEqual({ verbs: [], errors: [], calls: 0, answered: false });
  });

  test("each call is bounded in time and never retried by the client library", async () => {
    const options: unknown[] = [];
    const p: DecisionProvider = {
      label: "fake",
      model: "fake-model",
      client: { chat: { completions: { create: async (_args, opts) => { options.push(opts); return { choices: [{ message: { content: `{"actions":[]}` } }] }; } } } },
    };
    await runDecision({ kind: "day", view: makeView("gunnar") }, { providers: [p] });
    expect(options).toEqual([{ timeout: 30_000, maxRetries: 0 }]);
  });

  test("aliases shown in the prompt are resolved to real ids", async () => {
    const view = makeView("gunnar");
    const { refs } = buildReferences(view, permittedVerbs(view));
    const alias = [...refs.assignments.entries()].find(([, id]) => id === "s-sten")![0];
    const { provider: p } = provider([actions({ verb: "unassign", assignment: alias }, { verb: "revoke_instruction", id: "c1" })]);
    const result = await runDecision({ kind: "day", view }, { providers: [p] });
    expect(result.verbs).toEqual([{ verb: "unassign", assignment: "s-sten" }, { verb: "revoke_instruction", id: "i-watch" }]);
  });
});

describe("scene and memory moments", () => {
  test("a witness may speak aloud or seize, a memory only takes notes", () => {
    const view = makeView("olaf");
    expect(allowedVerbsFor("scene", view)).toEqual(["say_to", "approach", "go_to", "note", "say_aloud", "seize"]);
    expect(allowedVerbsFor("scene", makeView("ulf"))).toEqual(["say_to", "set_gate", "approach", "go_to", "note", "say_aloud", "seize"]);
    expect(allowedVerbsFor("anticipate", view)).toEqual(["reflex"]);
    expect(allowedVerbsFor("arrived", view)).toEqual(allowedVerbsFor("scene", view));
    expect(allowedVerbsFor("memory", view)).toEqual(["note"]);
    const scene = buildDecisionMessages({ kind: "scene", view, scene: ["CE QUE TU VOIS EN CE MOMENT : Le voyageur se tient contre la grande porte fermee."] });
    expect(scene.user).toContain("CE QUE TU VOIS EN CE MOMENT : Le voyageur se tient contre la grande porte fermee.");
    expect(scene.user).toContain("- voyageur : le voyageur");
    expect(scene.user).toContain(`{"verb":"seize","who":"<personne ou voyageur>","side":"<exterieur, village ou null>"}`);
    const memory = buildDecisionMessages({ kind: "memory", view, scene: ["- Le voyageur, a toi : « Je m'appelle Melvyn. »"] });
    expect(memory.user).toContain("- Le voyageur, a toi : « Je m'appelle Melvyn. »");
    expect(memory.user).toContain("N'ecris que ce que tu as reellement entendu ou vu");
    expect(memory.user).not.toContain("- voyageur : le voyageur");
  });
});

describe("getting ready for what may happen", () => {
  test("the moment asks him to imagine and to prepare, with the facts and the gestures a reflex can hold", () => {
    const { user, allowed } = buildDecisionMessages({ kind: "anticipate", view: makeView("olaf"), scene: ["EN CE MOMENT : le voyageur est en vue."] });
    expect(allowed).toEqual(["reflex"]);
    expect(user).toContain("EN CE MOMENT : le voyageur est en vue.");
    expect(user).toContain("prepare-toi dans ta tete : imagine ce qui peut arriver");
    expect(user).toContain("Un reflexe part tout seul a l'instant ou le fait se produit");
    expect(user).toContain("Tiens compte de ce que les autres ont prevu");
    expect(user).toContain(`{"verb":"reflex","on":"<fait>","who":"<personne, voyageur, ou quiconque>"`);
    expect(user).toContain("gate_contact (il se colle a la grande porte alors qu'elle n'est pas ouverte (side : le cote ou il se tient))");
    expect(user).toContain("ACTIONS QU'UN REFLEXE PEUT CONTENIR DANS then :");
    expect(user).toContain(`- {"verb":"seize","who":"<personne ou voyageur>"`);
    expect(user).toContain(`- {"verb":"say_aloud"`);
    expect(user).not.toContain(`- {"verb":"set_gate"`);
    expect(user).toContain("- voyageur : le voyageur");
    expect(user).toContain("Lieux :");
    const winch = buildDecisionMessages({ kind: "anticipate", view: makeView("ulf") }).user;
    expect(winch).toContain(`- {"verb":"set_gate"`);
  });

  test("in a scene he decides what he does now: reflexes are prepared apart, not there", () => {
    const { user, allowed } = buildDecisionMessages({ kind: "scene", view: makeView("olaf"), scene: ["EN CE MOMENT : rien."] });
    expect(allowed).not.toContain("reflex");
    expect(user).not.toContain(`{"verb":"reflex"`);
    expect(user).not.toContain("ACTIONS QU'UN REFLEXE PEUT CONTENIR DANS then :");
    expect(user.split(`- {"verb":"seize"`)).toHaveLength(2);
  });
});

describe("what a villager perceives around him", () => {
  test("those within earshot, those seen farther, those met earlier, and what he still has to say", () => {
    const now = Date.now();
    const world = makeWorld({
      npcs: [
        worldNpc("gunnar", "yard", {
          around: [
            { id: "sten", distance: 4, view: true, voice: true },
            { id: "ulf", distance: 25, view: true, voice: false },
            { id: "player", distance: 12, view: false, voice: false },
          ],
        }),
        worldNpc("sten", "yard"),
        worldNpc("ulf", "gate_winch"),
        worldNpc("olaf", "gate_front_right"),
      ],
      sightings: [{ who: "olaf", place: "gate_front_right", zone: "exterieur", at: now - 4 * 60_000 }],
    });
    const view = { ...makeView("gunnar", { world }), errand: { villageId: "nidalheim", to: "ragnvald", text: "La porte a tenu.", place: null, mode: "wait" as const, at: now } };
    const { system } = buildDecisionMessages({ kind: "day", view });
    expect(system).toContain("- A portee de voix (vous vous entendez parler) : Sten (a 4 m).");
    expect(system).toContain("- Tu vois plus loin, hors de portee de voix : Ulf (a 25 m), ici : le treuil de la grande porte.");
    expect(system).toContain("- Tu as croise recemment, mais ne vois plus : Olaf (il y a 4 min, ici : le poste de droite devant la grande porte).");
    expect(system).toContain("- Tu as encore a dire a Ragnvald : « La porte a tenu. » ; tu le lui diras quand vous serez a portee de voix.");
    expect(system).not.toContain("En ce moment :");
  });

  test("where the traveller stands, and whether the village knows him", () => {
    const world = makeWorld({
      npcs: [worldNpc("olaf", "gate_front_right", { zone: "exterieur", around: [{ id: "player", distance: 12, view: true, voice: false }] })],
      player: { place: null, zone: "village", hears: null, audible: null },
    });
    const stranger = { ...makeView("olaf", { world }), traveller: { recognized: false, trials: [{ name: "Le lingot", objective: "rapporter le lingot d'or de la chambre forte" }] } };
    const { system } = buildDecisionMessages({ kind: "day", view: stranger });
    expect(system).toContain("- Tu vois plus loin, hors de portee de voix : le voyageur (a 12 m), dans le village.");
    expect(system).toContain("- Le voyageur se trouve dans le village.");
    expect(system).toContain("- Le voyageur n'a pas accompli l'epreuve du village : pour le village, c'est un inconnu.");
    expect(system).toContain("- L'epreuve que le village fait passer aux voyageurs qui veulent entrer : « Le lingot » (rapporter le lingot d'or de la chambre forte).");
    const known = buildDecisionMessages({ kind: "day", view: { ...stranger, traveller: { recognized: true, trials: [] } } });
    expect(known.system).toContain("- Le voyageur a accompli l'epreuve du village : il est reconnu comme l'un des notres.");
    const unseen = { ...makeView("olaf", { world: makeWorld({ npcs: [worldNpc("olaf", "gate_front_right", { around: [] })] }) }), traveller: null };
    const blind = buildDecisionMessages({ kind: "day", view: unseen }).system;
    expect(blind).not.toContain("Le voyageur se trouve");
    expect(blind).not.toContain("epreuve du village :");
  });

  test("who can work the great gate from where he stands, and what a closed gate means for the traveller", () => {
    const atPost = buildDecisionMessages({ kind: "day", view: makeView("olaf") }).system;
    expect(atPost).toContain("- La grande porte est fermee.");
    expect(atPost).toContain("- D'ou tu es, tu ne peux pas manoeuvrer la grande porte. En ce moment, a un poste d'ou on la manoeuvre : Ulf.");
    const atWinch = buildDecisionMessages({ kind: "day", view: makeView("ulf") }).system;
    expect(atWinch).toContain("- D'ou tu es, tu peux manoeuvrer la grande porte toi-meme.");
    const nobody = makeView("olaf", { world: makeWorld({ npcs: [worldNpc("olaf", "gate_front_right", { zone: "exterieur" }), worldNpc("ulf", "yard")] }) });
    expect(buildDecisionMessages({ kind: "day", view: nobody }).system).toContain(
      "- D'ou tu es, tu ne peux pas manoeuvrer la grande porte, et personne ne se tient en ce moment a un poste d'ou on la manoeuvre.",
    );
    const seen = (zone: string, gate: "open" | "closed") =>
      buildDecisionMessages({
        kind: "day",
        view: makeView("olaf", {
          world: makeWorld({
            gate,
            npcs: [worldNpc("olaf", "gate_front_right", { zone: "exterieur", around: [{ id: "player", distance: 4, view: true, voice: true }] })],
            player: { place: null, zone, hears: null, audible: null },
          }),
        }),
      }).system;
    expect(seen("exterieur", "closed")).toContain("le voyageur ne peut entrer ni dans le village ni sur les remparts : aucun lieu qui s'y trouve n'est a sa portee.");
    expect(seen("village", "closed")).toContain("le voyageur ne peut pas sortir du village.");
    expect(seen("exterieur", "open")).not.toContain("Tant que la grande porte n'est pas ouverte");
    expect(buildDecisionMessages({ kind: "day", view: makeView("olaf", { world: makeWorld({ gate: "none" }) }) }).system).not.toContain("manoeuvrer la grande porte");
  });

  test("without any measure, nobody is said to be within earshot", () => {
    const { system } = buildDecisionMessages({ kind: "day", view: makeView("gunnar") });
    expect(system).not.toContain("A portee de voix");
    expect(system).toContain("En ce moment :");
  });
});

describe("decision prompts", () => {
  test("the turn prompt lists only what this character can do", () => {
    const guard = buildDecisionMessages({ kind: "turn", view: makeView("olaf"), userText: "u", npcReply: "r" });
    expect(guard.allowed).toEqual(["say_to", "approach", "go_to", "seize"]);
    expect(guard.user).not.toContain(`"verb":"set_gate"`);
    expect(guard.user).not.toContain(`"verb":"assign"`);
    expect(guard.user).not.toContain("Metiers :");
    expect(guard.user).toContain("- yard : la cour du village");
    expect(guard.user).toContain("- gunnar : Gunnar, bras droit du dirigeant (ton superieur direct)");
    expect(guard.user).toContain("- ragnvald : Ragnvald, dirigeant du village (hors de ton autorite)");
    expect(guard.system).toContain("UNIQUEMENT du JSON");
    expect(guard.user).toContain("A un poste d'ou l'on manoeuvre la grande porte en ce moment : Ulf.");
  });

  test("what he says he does now is done, and what he tells the traveller is not an action", () => {
    const { user } = buildDecisionMessages({ kind: "turn", view: makeView("olaf"), userText: "u", npcReply: "r" });
    expect(user).toContain("Ce qu'il annonce faire lui-meme maintenant ou dans l'instant (« j'ouvre », « je vais appeler Untel », « j'y vais ») est decide : c'est une action, a executer tout de suite.");
    expect(user).toContain("soumet a une condition pas encore remplie ou remet a plus tard");
    expect(user).toContain("Ce qu'il dit au voyageur est deja dit par cette reponse : n'en fais jamais une action.");
  });

  test("only the one standing where the gate is worked may move it during a conversation", () => {
    const winch = buildDecisionMessages({ kind: "turn", view: makeView("ulf"), userText: "u", npcReply: "r" });
    expect(winch.allowed).toEqual(["say_to", "set_gate", "approach", "go_to", "seize"]);
    expect(winch.user).toContain(`{"verb":"set_gate","state":"open"}`);
    expect(winch.user).toContain("A un poste d'ou l'on manoeuvre la grande porte en ce moment : Ulf.");
    const away = makeView("ulf", { world: makeWorld({ npcs: [worldNpc("ulf", "yard")] }) });
    expect(buildDecisionMessages({ kind: "turn", view: away, userText: "u", npcReply: "r" }).allowed).toEqual(["say_to", "approach", "go_to", "seize"]);
  });

  test("a leader gets places, roles, the slots of his subordinates and his own instructions as references", () => {
    const second = buildDecisionMessages({ kind: "day", view: makeView("gunnar") });
    expect(second.allowed).toEqual(permittedVerbs(makeView("gunnar")));
    expect(second.user).toContain("C'est l'aube du jour 3.");
    expect(second.user).toContain("Metiers : chief (dirigeant du village), second (bras droit du dirigeant), guard (garde)");
    expect(second.user).toContain("- gate_winch : le treuil de la grande porte");
    expect(second.user).toMatch(/- a\d+ : Olaf \(olaf\), de 6 h a 12 h, garde devant la grande porte, lieu gate_front_right/);
    expect(second.user).toContain("- c1 : pour guard : « Observe qui approche de la porte. »");
    expect(second.user).not.toContain("s-ragnvald");
    expect(second.system).toContain("PERSONA (qui tu es, immuable) :");
    expect(second.system).toContain("CEUX QUI SONT SOUS TES ORDRES DIRECTS :");
    expect(second.system).toContain("Tu prends tes decisions toi-meme");
    expect(second.refs.assignments.size).toBe(12);
    expect(second.refs.instructions.get("c1")).toBe("i-watch");
  });

  test("the evening report is limited to telling, going to someone and taking notes", () => {
    const report = buildDecisionMessages({ kind: "night_report", view: makeView("gunnar") });
    expect(report.allowed).toEqual(["say_to", "approach", "go_to", "note"]);
    expect(report.user).toContain("Il ne l'entendra que lorsque vous serez a portee de voix l'un de l'autre.");
    expect(report.user).toContain("La nuit tombe sur le jour 3. C'est l'heure de rendre compte a Ragnvald.");
    expect(report.user).not.toContain(`"verb":"assign"`);
    expect(allowedVerbsFor("night_decision", makeView("ragnvald"))).toContain("assign");
  });

  test("the decision prompts hold no rule of management, only facts and verbs", () => {
    for (const kind of ["day", "night_decision", "night_report"] as const) {
      const { system, user } = buildDecisionMessages({ kind, view: makeView("gunnar") });
      expect(`${system}\n${user}`).not.toMatch(/\bsi\b[^.\n]*\balors\b/i);
    }
  });

  test("a villager with no place registry gets a clear placeholder", () => {
    const view = makeView("gunnar", { world: makeWorld({ places: [] }) });
    expect(buildDecisionMessages({ kind: "day", view }).user).toContain("- (aucun lieu connu pour l'instant)");
  });

  test("without instructions of his own, there is nothing to revoke", () => {
    const view = makeView("gunnar", { snapshot: makeSnapshot({ instructions: [] }) });
    const { user, allowed } = buildDecisionMessages({ kind: "day", view });
    expect(allowed).not.toContain("revoke_instruction");
    expect(user).not.toContain("Tes consignes en vigueur :");
  });
});

describe("defaultProviders", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const name of ["IKHDEV_API_KEY", "IKHDEV_CHAT_MODEL", "IKHDEV_VILLAGE_MODEL", "LLM_PROVIDER_ORDER"]) delete process.env[name];
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  test("takes its models from the shared resolver, with one variable to override the decision model", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_API_KEY = "gsk-test";
    process.env.OPENAI_FALLBACK_MODEL = "primary-from-env";
    process.env.CHAT_LLM_MODEL = "fallback-from-env";
    delete process.env.VILLAGE_LLM_MODEL;
    expect(defaultProviders().map((p) => [p.label, p.model])).toEqual([["openai", "primary-from-env"], ["groq", "fallback-from-env"]]);
    process.env.VILLAGE_LLM_MODEL = "decision-model";
    expect(defaultProviders().map((p) => [p.label, p.model])).toEqual([["openai", "decision-model"], ["groq", "fallback-from-env"]]);
  });

  test("asks OpenAI for the reasoning effort and the service tier it was given", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_API_KEY = "gsk-test";
    delete process.env.VILLAGE_LLM_REASONING;
    delete process.env.VILLAGE_LLM_SERVICE_TIER;
    expect(defaultProviders().map((p) => p.params)).toEqual([{ temperature: 0, seed: 7 }, undefined]);
    process.env.VILLAGE_LLM_REASONING = "medium";
    process.env.VILLAGE_LLM_SERVICE_TIER = "priority";
    expect(defaultProviders().map((p) => p.params)).toEqual([{ reasoning_effort: "medium", service_tier: "priority" }, undefined]);
  });

  test("gives ikhdev the decision model and the reasoning effort of OpenAI, never the service tier", () => {
    process.env.OPENAI_API_KEY = "sk-test";
    process.env.LLM_API_KEY = "gsk-test";
    process.env.IKHDEV_API_KEY = "sk-ikh";
    process.env.CHAT_LLM_MODEL = "fallback-from-env";
    process.env.VILLAGE_LLM_MODEL = "decision-model";
    process.env.VILLAGE_LLM_REASONING = "medium";
    process.env.VILLAGE_LLM_SERVICE_TIER = "priority";
    const settings = (): unknown[][] => defaultProviders().map((p) => [p.label, p.model, p.params]);
    expect(settings()).toEqual([
      ["openai", "decision-model", { reasoning_effort: "medium", service_tier: "priority" }],
      ["groq", "fallback-from-env", undefined],
      ["ikhdev", "decision-model", { reasoning_effort: "medium" }],
    ]);
    process.env.LLM_PROVIDER_ORDER = "ikhdev";
    process.env.IKHDEV_VILLAGE_MODEL = "ikhdev-decision-model";
    expect(settings().map((s) => [s[0], s[1]])).toEqual([
      ["ikhdev", "ikhdev-decision-model"],
      ["openai", "decision-model"],
      ["groq", "fallback-from-env"],
    ]);
  });

  test("has no provider without any key", () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.LLM_API_KEY;
    delete process.env.GROQ_API_KEY;
    expect(defaultProviders()).toEqual([]);
  });
});
