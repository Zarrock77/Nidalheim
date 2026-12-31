import { MissionState, missionsOf, parseInventorySync, parseMissionSync } from "../src/missionState.js";
import { applyDeterministicMissionActions } from "../src/missionTool.js";

const mission = { id: "quest_healingherbs_1", name: "Pour les blessés", objectiveItemId: "HealingHerbs", started: true };

function validated(objectiveQuantity: unknown, ...stacks: number[]): boolean {
  const state = new MissionState();
  state.replaceAll(parseMissionSync({ missions: [{ ...mission, objectiveQuantity }] }));
  state.replaceInventory(parseInventorySync({ items: stacks.map((qty) => ({ id: "HealingHerbs", name: "Herbes", qty })) }));
  return applyDeterministicMissionActions(state).events.some((e) => e.type === "mission_validation_result" && e.ok === true);
}

describe("quantite demandee par une mission", () => {
  it("la cueillette n'est validee que le compte atteint, piles additionnees", () => {
    expect(validated(8, 7)).toBe(false);
    expect(validated(8, 8)).toBe(true);
    expect(validated(8, 5, 3)).toBe(true);
  });

  it("ancien client ou valeur illisible : un seul objet suffit, comme avant", () => {
    for (const quantity of [undefined, 0, "8", Number.NaN]) {
      expect(validated(quantity, 1)).toBe(true);
      expect(validated(quantity)).toBe(false);
    }
  });
});

describe("mission propre a un PNJ (giver)", () => {
  const missions = parseMissionSync({
    missions: [
      { id: "wolf", name: "Dans la gueule du loup" },
      { id: "herbs", name: "Pour un malade", giver: "sigrid", objectiveItemId: "HealingHerbs", objectiveQuantity: 8 },
      { id: "odd", name: "Giver illisible", giver: 3 },
    ],
  });
  const ids = (npc: string, givesMissions: boolean) => missionsOf(missions, npc, givesMissions).map((m) => m.id);

  it("les gardes ont les epreuves du metier, Sigrid les siennes, les autres rien", () => {
    expect(ids("olaf", true)).toEqual(["wolf", "odd"]);
    expect(ids("sigrid", false)).toEqual(["herbs"]);
    expect(ids("gunnar", false)).toEqual([]);
  });

  it("parler a l'une ne confie pas la quete de l'autre, et les deux restent ouvertes ensemble", () => {
    const state = new MissionState();
    state.replaceAll(missions);
    const started = (npc: string, givesMissions: boolean) => applyDeterministicMissionActions(state, missionsOf(state.all(), npc, givesMissions)).events.map((e) => e.missionId);
    expect(started("gunnar", false)).toEqual([]);
    expect(started("sigrid", false)).toEqual(["herbs"]);
    expect(state.find("wolf")?.started).toBe(false);
    state.replaceInventory(parseInventorySync({ items: [{ id: "HealingHerbs", qty: 8 }] }));
    expect(started("olaf", true)).toEqual(["wolf"]); // les plantes ne se rendent pas a un garde
    expect(started("sigrid", false)).toEqual(["herbs"]); // rendues a elle
  });
});

it("le malade d'une mission est garde, une valeur illisible est ignoree", () => {
  const [ill, odd] = parseMissionSync({ missions: [{ ...mission, patient: "harald" }, { ...mission, id: "odd", patient: 3 }] });
  expect(ill.patient).toBe("harald");
  expect(odd).not.toHaveProperty("patient");
});
