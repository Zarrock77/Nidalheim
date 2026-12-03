import type { VillageView } from "../src/villageTypes.js";
import { MAX_VERBS_PER_DECISION, VERB_CATALOG, VERB_NAMES, gateOperators, permittedVerbs, validateDecision, validateVerb, type VerbName, type VerbRefs } from "../src/villageVerbs.js";
import { SUBJECT_REF } from "../src/villageReflexes.js";
import { EMPTY_WORLD, makeSnapshot, makeView, makeWorld, worldNpc } from "./villageFixtures.js";

function check(view: VillageView, raw: Record<string, unknown>, refs?: VerbRefs) {
  return validateVerb(raw, view, permittedVerbs(view), refs);
}

function refused(view: VillageView, raw: Record<string, unknown>, fragment: string, refs?: VerbRefs): void {
  const result = check(view, raw, refs);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.reason).toContain(fragment);
}

const chief = () => makeView("ragnvald");
const second = () => makeView("gunnar");
const guard = () => makeView("olaf");

describe("permittedVerbs", () => {
  test("only someone with direct subordinates can organise work", () => {
    expect(permittedVerbs(second())).toEqual(["say_to", "assign", "unassign", "set_role", "instruct", "revoke_instruction", "set_gate", "approach", "go_to", "note"]);
    expect(permittedVerbs(chief())).toEqual(["say_to", "assign", "unassign", "set_role", "instruct", "revoke_instruction", "set_gate", "approach", "go_to", "note"]);
    expect(permittedVerbs(guard())).toEqual(["say_to", "set_gate", "approach", "go_to", "note"]);
  });

  test("revoking is offered only to someone who has instructions in force", () => {
    const view = makeView("gunnar", { snapshot: makeSnapshot({ instructions: [] }) });
    expect(permittedVerbs(view)).not.toContain("revoke_instruction");
  });

  test("every verb of the contract has a catalog entry", () => {
    expect([...VERB_NAMES].sort()).toEqual(Object.keys(VERB_CATALOG).sort());
    expect(VERB_NAMES).toHaveLength(13);
    expect(MAX_VERBS_PER_DECISION).toBe(8);
  });
});

describe("say_to", () => {
  test("reaches the superior or a direct subordinate, by id or by name", () => {
    expect(check(second(), { verb: "say_to", to: "ragnvald", text: "La porte tient." })).toEqual({ ok: true, verb: { verb: "say_to", to: "ragnvald", text: "La porte tient." } });
    expect(check(second(), { verb: "say_to", to: "Olaf", text: "  Reste a ton poste.  " })).toEqual({ ok: true, verb: { verb: "say_to", to: "olaf", text: "Reste a ton poste." } });
    expect(check(guard(), { verb: "say_to", to: "gunnar", text: "Rien a signaler." }).ok).toBe(true);
  });

  test("anyone may tell anyone of the village, but not oneself, a stranger or nothing", () => {
    expect(check(chief(), { verb: "say_to", to: "olaf", text: "Bonjour." }).ok).toBe(true);
    expect(check(guard(), { verb: "say_to", to: "sten", text: "Bonjour." }).ok).toBe(true);
    refused(guard(), { verb: "say_to", to: "olaf", text: "x" }, "toi-meme");
    refused(guard(), { verb: "say_to", to: "sigrid", text: "x" }, "n'est pas un membre du village");
    refused(guard(), { verb: "say_to", text: "x" }, "n'est pas un membre du village");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "   " }, "text est vide");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "x".repeat(601) }, "depasse 600 caracteres (il en fait 601) ; dis l'essentiel en deux ou trois phrases courtes");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "Je suis a gate_front_right." }, "identifiant technique");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "The gate stays shut till he opens it." }, "est en anglais");
  });
});

describe("assign", () => {
  const valid = { verb: "assign", npc: "olaf", place: "gate_front_left", from: 6, to: 12, label: "garde devant la grande porte" };

  test("gives a slot to a direct subordinate at a place of the registry", () => {
    expect(check(second(), valid)).toEqual({ ok: true, verb: valid });
    expect(check(chief(), { verb: "assign", npc: "gunnar", place: "hall", from: 0, to: 24, label: "conseil" }).ok).toBe(true);
  });

  test("resolves a place by its name and falls back to the place name without a label", () => {
    expect(check(second(), { verb: "assign", npc: "Olaf", place: "la cour du village", from: 8, to: 9 })).toEqual({
      ok: true,
      verb: { verb: "assign", npc: "olaf", place: "yard", from: 8, to: 9, label: "la cour du village" },
    });
  });

  test("the chief cannot assign a guard himself", () => {
    refused(chief(), { ...valid }, "Olaf n'est pas sous tes ordres directs : c'est Gunnar qui le commande");
  });

  test("a guard cannot assign anyone", () => {
    const view = guard();
    const result = validateVerb({ ...valid, npc: "sten" }, view, permittedVerbs(view));
    expect(result).toEqual({ ok: false, reason: expect.stringContaining("ne peut pas faire cela") });
  });

  test("the place must exist in the registry sent by the client", () => {
    refused(second(), { ...valid, place: "forge" }, "le lieu \"forge\" n'existe pas");
    refused(makeView("gunnar", { world: EMPTY_WORLD }), { ...valid }, "aucun lieu du village n'est connu");
  });

  test("hours are whole, ordered and inside the day", () => {
    for (const [from, to] of [[12, 6], [6, 6], [-1, 4], [20, 25], [6.5, 12], ["6", 12], [undefined, 12]] as Array<[unknown, unknown]>) {
      refused(second(), { ...valid, from, to }, "0 <= from < to <= 24");
    }
    expect(check(second(), { ...valid, from: 0, to: 24 }).ok).toBe(true);
  });

  test("unknown people and technical labels are refused", () => {
    refused(second(), { ...valid, npc: "halvard" }, "n'est pas un membre du village");
    refused(second(), { ...valid, npc: "gunnar" }, "tu ne peux pas te viser toi-meme");
    refused(second(), { ...valid, npc: "ragnvald" }, "n'est pas sous tes ordres directs : personne ne le commande");
    refused(second(), { ...valid, label: "garde a gate_front_left" }, "identifiant technique");
    refused(second(), { ...valid, label: "x".repeat(121) }, "depasse 120");
  });
});

describe("unassign", () => {
  test("removes a slot of a direct subordinate, by id, by alias or by npc, place and hour", () => {
    const refs: VerbRefs = { assignments: new Map([["a1", "s-olaf"]]), instructions: new Map() };
    expect(check(second(), { verb: "unassign", assignment: "s-olaf" })).toEqual({ ok: true, verb: { verb: "unassign", assignment: "s-olaf" } });
    expect(check(second(), { verb: "unassign", assignment: "a1" }, refs)).toEqual({ ok: true, verb: { verb: "unassign", assignment: "s-olaf" } });
    expect(check(second(), { verb: "unassign", npc: "torvald", place: "gate_top_right", from: 20 })).toEqual({ ok: true, verb: { verb: "unassign", assignment: "s-torvald-2" } });
    expect(check(second(), { verb: "unassign", npc: "olaf", place: "gate_front_right" })).toEqual({ ok: true, verb: { verb: "unassign", assignment: "s-olaf" } });
  });

  test("is refused for an unknown slot or for someone else's subordinate", () => {
    refused(second(), { verb: "unassign", assignment: "nope" }, "ce creneau n'existe pas");
    refused(second(), { verb: "unassign", npc: "olaf", place: "gate_front_right", from: 9 }, "ce creneau n'existe pas");
    refused(second(), { verb: "unassign", assignment: "s-ragnvald" }, "n'est pas sous tes ordres directs");
    refused(chief(), { verb: "unassign", assignment: "s-olaf" }, "c'est Gunnar qui le commande");
    refused(second(), { verb: "unassign", assignment: "s-gunnar" }, "toi-meme");
  });
});

describe("set_role", () => {
  test("moves a direct subordinate to an existing role", () => {
    expect(check(second(), { verb: "set_role", npc: "sten", role: "second" })).toEqual({ ok: true, verb: { verb: "set_role", npc: "sten", role: "second" } });
    expect(check(chief(), { verb: "set_role", npc: "gunnar", role: "garde" })).toEqual({ ok: true, verb: { verb: "set_role", npc: "gunnar", role: "guard" } });
  });

  test("is refused for an unknown role or outside direct authority", () => {
    refused(second(), { verb: "set_role", npc: "sten", role: "hunter" }, "le metier \"hunter\" n'existe pas");
    refused(chief(), { verb: "set_role", npc: "sten", role: "second" }, "n'est pas sous tes ordres directs");
    refused(second(), { verb: "set_role", npc: "personne", role: "guard" }, "n'est pas un membre du village");
  });
});

describe("instruct", () => {
  test("targets a direct subordinate or a role held by direct subordinates", () => {
    expect(check(second(), { verb: "instruct", target: "olaf", text: "Fouille les sacs." })).toEqual({ ok: true, verb: { verb: "instruct", targetNpc: "olaf", targetRole: null, text: "Fouille les sacs." } });
    expect(check(second(), { verb: "instruct", target: "guard", text: "Personne n'entre de nuit." })).toEqual({ ok: true, verb: { verb: "instruct", targetNpc: null, targetRole: "guard", text: "Personne n'entre de nuit." } });
  });

  test("is refused for a role nobody under him holds, for others and for empty words", () => {
    refused(chief(), { verb: "instruct", target: "guard", text: "x" }, "aucun de tes subordonnes directs n'exerce ce metier : garde");
    refused(chief(), { verb: "instruct", target: "olaf", text: "x" }, "n'est pas sous tes ordres directs");
    refused(second(), { verb: "instruct", target: "forgeron", text: "x" }, "ni un membre du village ni un metier");
    refused(second(), { verb: "instruct", target: "olaf", text: "" }, "text est vide");
    refused(second(), { verb: "instruct", target: "olaf", text: "x".repeat(401) }, "depasse 400");
  });
});

describe("revoke_instruction", () => {
  test("only the issuer can revoke, by id or by alias", () => {
    const refs: VerbRefs = { assignments: new Map(), instructions: new Map([["c1", "i-watch"]]) };
    expect(check(second(), { verb: "revoke_instruction", id: "i-watch" })).toEqual({ ok: true, verb: { verb: "revoke_instruction", id: "i-watch" } });
    expect(check(second(), { verb: "revoke_instruction", id: "c1" }, refs)).toEqual({ ok: true, verb: { verb: "revoke_instruction", id: "i-watch" } });
    refused(second(), { verb: "revoke_instruction", id: "i-chief" }, "cette consigne vient de Ragnvald");
    refused(second(), { verb: "revoke_instruction", id: "nope" }, "n'existe pas ou n'est plus en vigueur");
  });
});

describe("say_aloud and seize", () => {
  const PHYSICAL: VerbName[] = ["say_aloud", "seize"];
  const seeing = (sees: Array<{ who: string; distance: number | null }>): VillageView =>
    makeView("olaf", { world: makeWorld({ perception: { npc: "olaf", sees, nearby: [], reachable: [], blocked: [] } }) });
  const reason = (view: VillageView, raw: Record<string, unknown>): string => {
    const result = validateVerb(raw, view, PHYSICAL);
    return result.ok ? "" : result.reason;
  };

  test("say_aloud speaks to the traveller, to a villager or to everyone there", () => {
    const view = makeView("olaf");
    expect(validateVerb({ verb: "say_aloud", to: "voyageur", text: "Halte !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: "player", text: "Halte !", loud: false } });
    expect(validateVerb({ verb: "say_aloud", to: "Ulf", text: "Ouvre !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: "ulf", text: "Ouvre !", loud: false } });
    expect(validateVerb({ verb: "say_aloud", to: null, text: "Fermez !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: null, text: "Fermez !", loud: false } });
    expect(validateVerb({ verb: "say_aloud", to: "null", text: "Fermez !", loud: true }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: null, text: "Fermez !", loud: true } });
    expect(reason(view, { verb: "say_aloud", to: "olaf", text: "Moi." })).toContain("toi-meme");
    expect(reason(view, { verb: "say_aloud", to: "bandit", text: "Toi." })).toContain("ni le voyageur ni un membre du village");
    expect(reason(view, { verb: "say_aloud", to: "ulf", text: " " })).toContain("text est vide");
  });

  test("seize cannot reach through the gate unless it is open", () => {
    const across = (gate: string): VillageView =>
      makeView("olaf", {
        world: makeWorld({
          gate: gate as never,
          npcs: [worldNpc("olaf", "gate_deck_left", { zone: "remparts", around: [{ id: "player", distance: 6, view: true, voice: true }] })],
          player: { place: null, zone: "exterieur", hears: null, audible: null },
        }),
      });
    expect(reason(across("closed"), { verb: "seize", who: "voyageur" })).toContain("la grande porte, qui n'est pas ouverte, vous separe, toi et le voyageur");
    expect(reason(across("opening"), { verb: "seize", who: "voyageur" })).toContain("vous separe, toi et le voyageur");
    expect(validateVerb({ verb: "seize", who: "voyageur" }, across("open"), PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "player" } });
  });

  test("seize may take someone to the other side of the gate", () => {
    const view = seeing([{ who: "player", distance: 4 }]);
    expect(validateVerb({ verb: "seize", who: "voyageur", side: "exterieur" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "player", side: "exterieur" } });
    expect(validateVerb({ verb: "seize", who: "voyageur", side: "Village" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "player", side: "village" } });
    expect(validateVerb({ verb: "seize", who: "voyageur", side: null }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "player" } });
    expect(reason(view, { verb: "seize", who: "voyageur", side: "foret" })).toContain(`side vaut "exterieur", "village" ou null`);
  });

  test("seize reaches only someone the villager sees, close enough", () => {
    expect(validateVerb({ verb: "seize", who: "le voyageur" }, seeing([{ who: "player", distance: 4 }]), PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "player" } });
    expect(validateVerb({ verb: "seize", who: "Sten" }, seeing([{ who: "sten", distance: null }]), PHYSICAL)).toEqual({ ok: true, verb: { verb: "seize", who: "sten" } });
    expect(reason(seeing([{ who: "sten", distance: 3 }]), { verb: "seize", who: "voyageur" })).toContain("tu ne vois pas le voyageur");
    expect(reason(makeView("olaf"), { verb: "seize", who: "voyageur" })).toContain("tu ne vois pas le voyageur");
    expect(reason(seeing([{ who: "player", distance: 45 }]), { verb: "seize", who: "voyageur" })).toContain("trop loin");
    expect(reason(seeing([{ who: "olaf", distance: 0 }]), { verb: "seize", who: "olaf" })).toContain("toi-meme");
    expect(reason(makeView("olaf"), { verb: "seize", who: "voyageur" })).not.toBe("");
    expect(validateVerb({ verb: "seize", who: "voyageur" }, seeing([{ who: "player", distance: 4 }]), permittedVerbs(makeView("olaf"))).ok).toBe(false);
  });
});

describe("speaking within earshot, shouting, going to someone", () => {
  const MOVING: VerbName[] = ["say_aloud", "say_to", "approach", "go_to"];
  const around = (entries: Array<[string, number, boolean, boolean]>): VillageView =>
    makeView("olaf", {
      world: makeWorld({
        npcs: [
          worldNpc("olaf", "gate_front_right", { zone: "exterieur", around: entries.map(([id, distance, view, voice]) => ({ id, distance, view, voice })) }),
          worldNpc("sten", "gate_front_left", { zone: "exterieur" }),
          worldNpc("ulf", "gate_winch"),
          worldNpc("gunnar", "yard"),
        ],
      }),
    });
  const reason = (view: VillageView, raw: Record<string, unknown>): string => {
    const result = validateVerb(raw, view, MOVING);
    return result.ok ? "" : result.reason;
  };

  test("a word reaches only someone within earshot", () => {
    const view = around([["sten", 4, true, true], ["ulf", 25, true, false], ["player", 30, false, false]]);
    expect(validateVerb({ verb: "say_aloud", to: "sten", text: "Tiens bon." }, view, MOVING).ok).toBe(true);
    expect(reason(view, { verb: "say_aloud", to: "ulf", text: "Ouvre." })).toContain("n'est pas a portee de voix (a 25 m) : va jusqu'a lui (approach), ou crie (loud)");
    expect(reason(view, { verb: "say_aloud", to: "gunnar", text: "Chef." })).toContain("tu ne le vois pas : demande autour de toi, ou va la ou tu penses le trouver (go_to)");
  });

  test("one shouts only at someone in sight, within forty metres", () => {
    const view = around([["ulf", 25, true, false], ["player", 30, false, false], ["gunnar", 45, true, false]]);
    expect(validateVerb({ verb: "say_aloud", to: "ulf", text: "Ouvre !", loud: true }, view, MOVING)).toEqual({ ok: true, verb: { verb: "say_aloud", to: "ulf", text: "Ouvre !", loud: true } });
    expect(reason(view, { verb: "say_aloud", to: "voyageur", text: "Halte !", loud: true })).toContain("on ne crie qu'a quelqu'un qu'on voit");
    expect(reason(view, { verb: "say_aloud", to: "gunnar", text: "Chef !", loud: true })).toContain("trop loin pour t'entendre, meme en criant");
  });

  test("one goes up to someone seen but out of earshot", () => {
    const view = around([["sten", 4, true, true], ["ulf", 25, true, false]]);
    expect(validateVerb({ verb: "approach", who: "Ulf", text: "Gunnar te demande." }, view, MOVING)).toEqual({ ok: true, verb: { verb: "approach", who: "ulf", text: "Gunnar te demande." } });
    expect(validateVerb({ verb: "approach", who: "ulf" }, view, MOVING)).toEqual({ ok: true, verb: { verb: "approach", who: "ulf", text: null } });
    expect(reason(view, { verb: "approach", who: "sten" })).toContain("deja a portee de voix");
    expect(reason(view, { verb: "approach", who: "gunnar" })).toContain("tu ne vois pas Gunnar");
  });

  test("one goes to a known place to look for someone", () => {
    const view = around([]);
    expect(validateVerb({ verb: "go_to", place: "la cour du village", who: "Gunnar", text: "La porte est fermee." }, view, MOVING)).toEqual({
      ok: true,
      verb: { verb: "go_to", place: "yard", who: "gunnar", text: "La porte est fermee." },
    });
    expect(validateVerb({ verb: "go_to", place: "yard", who: null }, view, MOVING)).toEqual({ ok: true, verb: { verb: "go_to", place: "yard", who: null, text: null } });
    expect(reason(view, { verb: "go_to", place: "gate_front_right" })).toContain("tu es deja ici");
    expect(reason(view, { verb: "go_to", place: "nulle part" })).toContain("n'est pas un lieu connu");
  });

  test("without any measure of the surroundings, speech keeps its former reach", () => {
    expect(validateVerb({ verb: "say_aloud", to: "gunnar", text: "Chef." }, makeView("olaf"), MOVING).ok).toBe(true);
    expect(validateVerb({ verb: "approach", who: "gunnar" }, makeView("olaf"), MOVING).ok).toBe(true);
  });
});

describe("reflex", () => {
  const PREPARING: VerbName[] = ["reflex"];
  const check = (raw: Record<string, unknown>, view: VillageView = makeView("olaf")) => validateVerb(raw, view, PREPARING);
  const reason = (raw: Record<string, unknown>, view: VillageView = makeView("olaf")): string => {
    const result = check(raw, view);
    return result.ok ? "" : result.reason;
  };

  test("a reflex names a fact, who it is about, and what to do at once", () => {
    expect(
      check({ verb: "reflex", on: "gate_contact", who: "voyageur", side: "Exterieur", alone: true, then: [{ verb: "say_aloud", to: "lui", text: "Halte !" }, { verb: "seize", who: "lui" }] }),
    ).toEqual({
      ok: true,
      verb: {
        verb: "reflex",
        on: "gate_contact",
        who: "player",
        side: "exterieur",
        alone: true,
        then: [
          { verb: "say_aloud", to: SUBJECT_REF, text: "Halte !", loud: false },
          { verb: "seize", who: SUBJECT_REF },
        ],
      },
    });
    expect(check({ verb: "reflex", on: "near", who: "quiconque", then: [{ verb: "go_to", place: "le treuil de la grande porte" }] })).toEqual({
      ok: true,
      verb: { verb: "reflex", on: "near", who: null, side: null, alone: false, then: [{ verb: "go_to", place: "gate_winch", who: null, text: null }] },
    });
  });

  test("what cannot be known yet is not checked: he need not see the person now", () => {
    const blind = makeView("olaf", { world: makeWorld({ npcs: [worldNpc("olaf", "gate_front_right", { around: [] })] }) });
    expect(validateVerb({ verb: "seize", who: "voyageur" }, blind, ["seize"]).ok).toBe(false);
    expect(check({ verb: "reflex", on: "sighted", who: "voyageur", side: "village", then: [{ verb: "seize", who: "voyageur", side: "exterieur" }, { verb: "approach", who: "Sten" }] }, blind)).toEqual({
      ok: true,
      verb: {
        verb: "reflex",
        on: "sighted",
        who: "player",
        side: "village",
        alone: false,
        then: [
          { verb: "seize", who: "player", side: "exterieur" },
          { verb: "approach", who: "sten", text: null },
        ],
      },
    });
  });

  test("what makes no sense is refused with the reason", () => {
    const one = [{ verb: "seize", who: "lui" }];
    expect(reason({ verb: "reflex", on: "il arrive", who: "voyageur", then: one })).toContain("on doit valoir l'un de ces faits : gate_approach");
    expect(reason({ verb: "reflex", on: "near", who: "Thorgal", then: one })).toContain(`"Thorgal" n'est ni le voyageur, ni un membre du village, ni quiconque`);
    expect(reason({ verb: "reflex", on: "near", who: "olaf", then: one })).toContain("who ne peut pas etre toi-meme");
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", side: "foret", then: one })).toContain(`side vaut exterieur, village, remparts ou null, pas "foret"`);
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", then: [] })).toContain("then doit contenir une a 3 actions");
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", then: [one[0], one[0], one[0], one[0]] })).toContain("then doit contenir une a 3 actions");
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", then: [{ verb: "note", text: "A voir." }] })).toContain("reflex (near) : note : Olaf ne peut pas faire cela ici");
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", then: [{ verb: "reflex", on: "near", who: "voyageur", then: one }] })).toContain("reflex (near) : reflex : Olaf ne peut pas faire cela ici");
    expect(reason({ verb: "reflex", on: "near", who: "voyageur", then: [{ verb: "say_aloud", to: "lui", text: "x".repeat(161) }] })).toContain("text depasse 160 caracteres");
    expect(validateVerb({ verb: "say_aloud", to: "lui", text: "Halte !" }, makeView("olaf"), ["say_aloud"])).toMatchObject({ ok: false });
  });

  test("only the one at the winch may prepare to move the gate", () => {
    const open = { verb: "reflex", on: "gate_approach", who: "sten", then: [{ verb: "set_gate", state: "open" }] };
    expect(reason(open)).toContain("reflex (gate_approach) : set_gate : Olaf ne peut pas faire cela ici");
    expect(check(open, makeView("ulf"))).toEqual({
      ok: true,
      verb: { verb: "reflex", on: "gate_approach", who: "sten", side: null, alone: false, then: [{ verb: "set_gate", state: "open" }] },
    });
  });

  test("no more than six reflexes are kept in mind at once", () => {
    const one = { verb: "reflex", on: "near", who: "voyageur", then: [{ verb: "seize", who: "lui" }] };
    const many = validateDecision({ actions: Array.from({ length: 7 }, () => one) }, makeView("olaf"), PREPARING);
    expect(many.verbs).toEqual([]);
    expect(many.errors[0]).toContain("au plus 6 reflexes a la fois");
    expect(validateDecision({ actions: Array.from({ length: 6 }, () => one) }, makeView("olaf"), PREPARING).errors).toEqual([]);
  });
});

describe("set_gate", () => {
  test("works when a living villager stands at a gate control place", () => {
    expect(gateOperators(guard()).map((v) => v.id)).toEqual(["ulf"]);
    expect(check(guard(), { verb: "set_gate", state: "open" })).toEqual({ ok: true, verb: { verb: "set_gate", state: "open" } });
    expect(check(second(), { verb: "set_gate", state: "closed" }).ok).toBe(true);
  });

  test("works when the guard on duty at a control post is still on his way", () => {
    const onTheWay = makeWorld({ npcs: [worldNpc("olaf", "gate_front_right"), worldNpc("ulf", "yard")] });
    expect(gateOperators(makeView("olaf", { world: onTheWay }))).toEqual([]);
    expect(check(makeView("olaf", { world: onTheWay }), { verb: "set_gate", state: "closed" }).ok).toBe(true);
  });

  test("is refused when nobody alive is there", () => {
    const nobody = makeWorld({ hour: 14, npcs: [worldNpc("olaf", "gate_front_right"), worldNpc("ulf", "yard")] });
    refused(makeView("olaf", { world: nobody }), { verb: "set_gate", state: "open" }, "personne de vivant ne se tient");
    const dead = makeWorld({ npcs: [worldNpc("ulf", "gate_winch", { alive: false })] });
    refused(makeView("olaf", { world: dead }), { verb: "set_gate", state: "open" }, "personne de vivant ne se tient");
    const stranger = makeWorld({ npcs: [worldNpc("bandit", "gate_winch")] });
    refused(makeView("olaf", { world: stranger }), { verb: "set_gate", state: "open" }, "personne de vivant ne se tient");
    refused(makeView("olaf", { world: EMPTY_WORLD }), { verb: "set_gate", state: "open" }, "personne de vivant ne se tient");
  });

  test("is refused for an unknown state or when the level has no gate", () => {
    refused(guard(), { verb: "set_gate", state: "ajar" }, "\"open\" ou \"closed\"");
    refused(makeView("olaf", { world: makeWorld({ gate: "none" }) }), { verb: "set_gate", state: "open" }, "pas de grande porte");
  });
});

describe("note", () => {
  test("is always allowed with real words", () => {
    expect(check(guard(), { verb: "note", text: "Le voyageur dit s'appeler Erik." })).toEqual({ ok: true, verb: { verb: "note", text: "Le voyageur dit s'appeler Erik." } });
    refused(guard(), { verb: "note", text: "" }, "text est vide");
    refused(guard(), { verb: "note", text: "x".repeat(601) }, "depasse 600");
  });
});

describe("validateDecision", () => {
  test("moves the gate at most once: every action of a decision happens at the same moment", () => {
    const check = validateDecision({ actions: [{ verb: "set_gate", state: "open" }, { verb: "note", text: "ouvert" }, { verb: "set_gate", state: "closed" }] }, guard(), permittedVerbs(guard()));
    expect(check.verbs).toEqual([{ verb: "note", text: "ouvert" }]);
    expect(check.errors).toEqual(["set_gate : une seule manoeuvre de la grande porte par decision, tes actions s'executent toutes en meme temps"]);
  });

  test("an empty or missing list is a valid decision to do nothing", () => {
    expect(validateDecision({ actions: [] }, guard(), permittedVerbs(guard()))).toEqual({ verbs: [], errors: [] });
    expect(validateDecision({}, guard(), permittedVerbs(guard()))).toEqual({ verbs: [], errors: [] });
  });

  test("keeps the valid verbs and reports each refusal", () => {
    const view = second();
    const result = validateDecision({
      actions: [
        { verb: "note", text: "Sten etait absent." },
        { verb: "assign", npc: "ragnvald", place: "yard", from: 6, to: 8 },
        { verb: "dance" },
        7,
      ],
    }, view, permittedVerbs(view));
    expect(result.verbs).toEqual([{ verb: "note", text: "Sten etait absent." }]);
    expect(result.errors).toEqual([
      expect.stringContaining("n'est pas sous tes ordres directs"),
      "verbe inconnu : dance",
      "chaque action doit etre un objet JSON",
    ]);
  });

  test("refuses more verbs than the limit and malformed answers", () => {
    const view = guard();
    const tooMany = Array.from({ length: MAX_VERBS_PER_DECISION + 1 }, () => ({ verb: "note", text: "x" }));
    expect(validateDecision({ actions: tooMany }, view, permittedVerbs(view))).toEqual({ verbs: [], errors: [expect.stringContaining(`au plus ${MAX_VERBS_PER_DECISION} actions`)] });
    expect(validateDecision({ actions: "rien" }, view, permittedVerbs(view)).errors).toEqual(["actions doit etre une liste"]);
    expect(validateDecision([], view, permittedVerbs(view)).errors).toHaveLength(1);
    expect(validateDecision(null, view, permittedVerbs(view)).errors).toHaveLength(1);
  });

  test("a verb outside the allowed list of the moment is refused even if the character could do it", () => {
    const view = second();
    const result = validateDecision({ actions: [{ verb: "assign", npc: "olaf", place: "yard", from: 6, to: 8 }] }, view, ["say_to", "note"]);
    expect(result.verbs).toEqual([]);
    expect(result.errors).toEqual([expect.stringContaining("ne peut pas faire cela")]);
  });
});
