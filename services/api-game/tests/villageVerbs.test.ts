import type { VillageView } from "../src/villageTypes.js";
import { MAX_VERBS_PER_DECISION, VERB_CATALOG, VERB_NAMES, gateOperators, permittedVerbs, validateDecision, validateVerb, type VerbName, type VerbRefs } from "../src/villageVerbs.js";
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
    expect(permittedVerbs(second())).toEqual(["say_to", "assign", "unassign", "set_role", "instruct", "revoke_instruction", "set_gate", "note"]);
    expect(permittedVerbs(chief())).toEqual(["say_to", "assign", "unassign", "set_role", "instruct", "revoke_instruction", "set_gate", "note"]);
    expect(permittedVerbs(guard())).toEqual(["say_to", "set_gate", "note"]);
  });

  test("revoking is offered only to someone who has instructions in force", () => {
    const view = makeView("gunnar", { snapshot: makeSnapshot({ instructions: [] }) });
    expect(permittedVerbs(view)).not.toContain("revoke_instruction");
  });

  test("every verb of the contract has a catalog entry", () => {
    expect([...VERB_NAMES].sort()).toEqual(Object.keys(VERB_CATALOG).sort());
    expect(VERB_NAMES).toHaveLength(10);
    expect(MAX_VERBS_PER_DECISION).toBe(8);
  });
});

describe("say_to", () => {
  test("reaches the superior or a direct subordinate, by id or by name", () => {
    expect(check(second(), { verb: "say_to", to: "ragnvald", text: "La porte tient." })).toEqual({ ok: true, verb: { verb: "say_to", to: "ragnvald", text: "La porte tient." } });
    expect(check(second(), { verb: "say_to", to: "Olaf", text: "  Reste a ton poste.  " })).toEqual({ ok: true, verb: { verb: "say_to", to: "olaf", text: "Reste a ton poste." } });
    expect(check(guard(), { verb: "say_to", to: "gunnar", text: "Rien a signaler." }).ok).toBe(true);
  });

  test("is refused outside the direct chain, to oneself, to a stranger or without words", () => {
    refused(chief(), { verb: "say_to", to: "olaf", text: "x" }, "ni ton superieur direct ni sous tes ordres directs");
    refused(guard(), { verb: "say_to", to: "ragnvald", text: "x" }, "ni ton superieur direct");
    refused(guard(), { verb: "say_to", to: "sten", text: "x" }, "ni ton superieur direct");
    refused(guard(), { verb: "say_to", to: "olaf", text: "x" }, "toi-meme");
    refused(guard(), { verb: "say_to", to: "sigrid", text: "x" }, "n'est pas un membre du village");
    refused(guard(), { verb: "say_to", text: "x" }, "n'est pas un membre du village");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "   " }, "text est vide");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "x".repeat(601) }, "depasse 600");
    refused(guard(), { verb: "say_to", to: "gunnar", text: "Je suis a gate_front_right." }, "identifiant technique");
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
    expect(validateVerb({ verb: "say_aloud", to: "voyageur", text: "Halte !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: "player", text: "Halte !" } });
    expect(validateVerb({ verb: "say_aloud", to: "Ulf", text: "Ouvre !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: "ulf", text: "Ouvre !" } });
    expect(validateVerb({ verb: "say_aloud", to: null, text: "Fermez !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: null, text: "Fermez !" } });
    expect(validateVerb({ verb: "say_aloud", to: "null", text: "Fermez !" }, view, PHYSICAL)).toEqual({ ok: true, verb: { verb: "say_aloud", to: null, text: "Fermez !" } });
    expect(reason(view, { verb: "say_aloud", to: "olaf", text: "Moi." })).toContain("toi-meme");
    expect(reason(view, { verb: "say_aloud", to: "bandit", text: "Toi." })).toContain("ni le voyageur ni un membre du village");
    expect(reason(view, { verb: "say_aloud", to: "ulf", text: " " })).toContain("text est vide");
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
