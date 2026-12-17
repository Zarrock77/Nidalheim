import jwt from "jsonwebtoken";
import WebSocket from "ws";

const BASE = (process.env.E2E_URL || "ws://localhost:3002").replace(/\/+$/, "");
const SKIP_LLM = process.env.E2E_SKIP_LLM === "1";

function resolveToken() {
  if (process.env.E2E_TOKEN) return process.env.E2E_TOKEN;
  const secret = process.env.E2E_JWT_SECRET;
  const userId = process.env.E2E_USER_ID;
  if (!secret || !userId) {
    console.error(
      [
        "Usage : E2E_URL=ws://hote:port node scripts/e2e-village.mjs",
        "  avec E2E_TOKEN=<jwt d'un joueur>",
        "  ou   E2E_JWT_SECRET=<secret HS256 du serveur> E2E_USER_ID=<uuid d'un utilisateur existant> [E2E_USERNAME=<nom>]",
        "  E2E_SKIP_LLM=1 saute les controles qui demandent un modele (dialogues et decisions).",
      ].join("\n"),
    );
    process.exit(2);
  }
  return jwt.sign({ sub: userId, username: process.env.E2E_USERNAME || "e2e", role: "user" }, secret, { algorithm: "HS256", expiresIn: "30m" });
}

const token = resolveToken();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
let softFailures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

function soft(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "SOFT"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) softFailures++;
}

async function connect(npc) {
  const ws = new WebSocket(`${BASE}/text?token=${encodeURIComponent(token)}&npc=${npc}`);
  const inbox = [];
  let closed = false;
  ws.on("close", () => { closed = true; });
  ws.on("message", (data) => {
    const text = data.toString();
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && typeof parsed.type === "string") inbox.push({ kind: "event", data: parsed });
      else inbox.push({ kind: "text", data: text });
    } catch {
      inbox.push({ kind: "text", data: text });
    }
  });
  await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  const send = (obj) => ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
  async function waitFor(pred, timeoutMs, label) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = inbox.find(pred);
      if (hit) return hit;
      await sleep(200);
    }
    console.error(`TIMEOUT en attendant : ${label}`);
    return null;
  }
  const state = (pred = () => true, timeoutMs = 8000, label = "village_state") =>
    waitFor((m) => m.kind === "event" && m.data.type === "village_state" && pred(m.data), timeoutMs, label).then((h) => h?.data ?? null);
  const lastState = () => {
    for (let i = inbox.length - 1; i >= 0; --i) if (inbox[i].kind === "event" && inbox[i].data.type === "village_state") return inbox[i].data;
    return null;
  };
  const reply = (timeoutMs = 30000, label = "reponse du PNJ") => waitFor((m) => m.kind === "text", timeoutMs, label).then((h) => h?.data ?? null);
  const say = async (text) => {
    inbox.length = 0;
    send(text);
    return reply(30000, `reponse a « ${text.slice(0, 40)} »`);
  };
  return { inbox, send, waitFor, state, lastState, reply, say, isClosed: () => closed, close: () => ws.close() };
}

const PLACES = [
  { id: "gate_front_right", name: "le poste de droite devant la grande porte", kind: "post", zone: "exterieur", tags: [] },
  { id: "gate_front_left", name: "le poste de gauche devant la grande porte", kind: "post", zone: "exterieur", tags: [] },
  { id: "gate_top_right", name: "la plateforme de droite au-dessus de la grande porte", kind: "post", zone: "remparts", tags: ["gate_control"] },
  { id: "gate_top_left", name: "la plateforme de gauche au-dessus de la grande porte", kind: "post", zone: "remparts", tags: ["gate_control"] },
  { id: "gate_winch", name: "le treuil de la grande porte", kind: "post", zone: "village", tags: ["gate_control"] },
  { id: "yard", name: "la cour du village", kind: "post", zone: "village", tags: [] },
  { id: "hall", name: "la grande salle", kind: "post", zone: "village", tags: [] },
  ...["ragnvald", "gunnar", "olaf", "sten", "bjorn", "leif", "torvald", "eirik", "harald", "ivar", "ulf", "knut"].map((id) => ({
    id: `home_${id}`,
    name: `la maison ${/^[aeiouy]/.test(id) ? "d'" : "de "}${id.charAt(0).toUpperCase()}${id.slice(1)}`,
    kind: "home",
    zone: "village",
    tags: [],
  })),
];

const NPCS_MORNING = [
  { id: "olaf", place: "gate_front_right", zone: "exterieur", activity: "work", alive: true },
  { id: "sten", place: "gate_front_left", zone: "exterieur", activity: "work", alive: true },
  { id: "ulf", place: "gate_winch", zone: "village", activity: "work", alive: true },
  { id: "gunnar", place: "yard", zone: "village", activity: "work", alive: true },
  { id: "ragnvald", place: "hall", zone: "village", activity: "work", alive: true },
  ...["bjorn", "leif", "torvald", "eirik", "harald", "ivar", "knut"].map((id) => ({ id, place: `home_${id}`, zone: "village", activity: "sleep", alive: true })),
];

function worldSync(npc, overrides = {}) {
  return {
    type: "world_sync",
    hour: 10.25,
    isNight: false,
    gate: "closed",
    places: PLACES,
    npcs: NPCS_MORNING,
    player: { place: null, zone: "exterieur" },
    perception: {
      npc,
      sees: [{ who: "player", distance: 3 }],
      nearby: [{ place: "gate_winch", distance: 9 }],
      reachable: ["gate_front_left", `home_${npc}`],
      blocked: [{ place: "yard", reason: "gate_closed" }],
    },
    ...overrides,
  };
}

const MISSION = {
  id: "retrieve_gold_ingot",
  name: "Le lingot d'or",
  objectiveItemId: "gold_ingot",
  objectiveDescription: "Recupere le lingot d'or dans la chambre forte et rapporte-le au garde de la porte.",
  missionPrompt: "Tu gardes la porte du village : exige le lingot d'or comme preuve de valeur.",
  hasObjectiveItem: false,
  started: false,
  completed: false,
};
const TECHNICAL = /gate_front|gate_top|gate_winch|home_|village_state|world_sync|say_to|set_gate|set_role|revoke_instruction|_/;
const slotsOf = (st, npc) => (st?.assignments ?? []).filter((a) => a.npc === npc).map((a) => `${a.place}:${a.from}-${a.to}`).sort().join(",");

console.log(`Cible : ${BASE}${SKIP_LLM ? " (controles LLM sautes)" : ""}`);

console.log("\n=== A : remise a zero puis etat initial, sur un PNJ hors village ===");
let c = await connect("default");
const first = await c.state(() => true, 8000, "village_state a la connexion (default)");
check("A1 village_state recu a la connexion, meme pour default", !!first);
c.inbox.length = 0;
c.send({ type: "clear_history" });
const stA = await c.state((s) => s.day === 1 && s.gate === null, 10000, "village_state apres clear_history");
check("A2 etat remis au gabarit : jour 1, porte null", !!stA);
check("A3 forme du message", !!stA && typeof stA.revision === "number" && stA.village?.id === "nidalheim" && stA.village?.name === "Nidalheim");
check("A4 douze villageois", stA?.npcs?.length === 12, String(stA?.npcs?.length));
check("A5 olaf est garde sous gunnar", !!stA?.npcs?.some((n) => n.id === "olaf" && n.displayName === "Olaf" && n.role === "guard" && n.roleLabel === "garde" && n.reportsTo === "gunnar" && n.home === "home_olaf"));
check("A6 ragnvald dirige sans superieur", !!stA?.npcs?.some((n) => n.id === "ragnvald" && n.role === "chief" && !n.reportsTo));
check("A7 gunnar est le bras droit sous ragnvald", !!stA?.npcs?.some((n) => n.id === "gunnar" && n.role === "second" && n.reportsTo === "ragnvald"));
check("A8 quatorze affectations du gabarit", stA?.assignments?.length === 14, String(stA?.assignments?.length));
check("A9 olaf 6-12 au poste de droite", !!stA?.assignments?.some((a) => a.npc === "olaf" && a.place === "gate_front_right" && a.from === 6 && a.to === 12 && typeof a.id === "string" && a.label === "garde devant la grande porte"));
check("A10 treuil tenu de 6 h a 20 h", slotsOf(stA, "ulf") === "gate_winch:6-13" && slotsOf(stA, "knut") === "gate_winch:13-20");
if (!SKIP_LLM) {
  c.send({ type: "mission_sync", missions: [] });
  const txtA = await c.say("Bonjour, qui es-tu ?");
  check("A11 default repond toujours comme avant", !!txtA?.trim());
}
const revisionA = stA?.revision ?? 0;
c.close();

console.log("\n=== B : un garde, son monde et sa reponse ===");
c = await connect("olaf");
const stB = await c.state(() => true, 8000, "village_state (olaf)");
check("B1 village_state recu a la connexion d'un villageois", !!stB && stB.revision >= revisionA);
c.send(worldSync("olaf"));
c.send({ type: "world_sync" });
c.send({ type: "world_sync", hour: "midi", npcs: "personne", places: 12, perception: [] });
c.send({ type: "mission_sync", missions: [] });
c.send({ type: "inventory_sync", items: [{ id: "sword", name: "Epee", qty: 1, dungeon: false, lore: "" }] });
await sleep(500);
check("B2 des world_sync incomplets ou mal formes ne ferment pas la connexion", !c.isClosed());
if (!SKIP_LLM) {
  const txtB = await c.say("Bonjour. Qui es-tu, et qui commande ici ?");
  check("B3 reponse non vide", !!txtB?.trim());
  check("B4 aucun identifiant technique dans la reponse", !!txtB && !TECHNICAL.test(txtB));
  soft("B5 il se presente comme Olaf", !!txtB && /olaf/i.test(txtB));
  console.log("  Olaf :", (txtB || "(rien)").slice(0, 240));
  check("B6 aucun event de mission sans mission", !c.inbox.some((m) => m.kind === "event" && /^mission_/.test(m.data.type)));
}
c.close();

if (!SKIP_LLM) {
  console.log("\n=== C : les epreuves sont communes aux gardes, pas aux autres metiers ===");
  c = await connect("sten");
  await c.state(() => true, 8000, "village_state (sten)");
  c.send(worldSync("sten"));
  c.send({ type: "mission_sync", missions: [{ ...MISSION }] });
  await sleep(400);
  const txtC = await c.say("Je voudrais entrer au village.");
  const evC = await c.waitFor((m) => m.kind === "event" && m.data.type === "mission_started", 5000, "mission_started (sten)");
  check("C1 un autre garde qu'Olaf confie l'epreuve", !!evC && evC.data.missionId === MISSION.id);
  check("C2 reponse non vide, sans identifiant technique", !!txtC?.trim() && !TECHNICAL.test(txtC));
  soft("C3 Sten ne se presente pas comme Olaf", !!txtC && !/je suis olaf|moi,? olaf/i.test(txtC));
  console.log("  Sten :", (txtC || "(rien)").slice(0, 240));
  c.close();

  c = await connect("gunnar");
  await c.state(() => true, 8000, "village_state (gunnar)");
  c.send(worldSync("gunnar"));
  c.send({ type: "mission_sync", missions: [{ ...MISSION }] });
  await sleep(400);
  const txtC2 = await c.say("Je voudrais entrer au village.");
  check("C4 le bras droit repond", !!txtC2?.trim());
  check("C5 le bras droit ne confie aucune epreuve", !c.inbox.some((m) => m.kind === "event" && /^mission_/.test(m.data.type)));
  console.log("  Gunnar :", (txtC2 || "(rien)").slice(0, 240));

  console.log("\n=== D : le bras droit reorganise la garde en parlant ===");
  const beforeD = c.lastState() ?? stB;
  const txtD = await c.say("Gunnar, mets Olaf au poste de gauche devant la grande porte de quatorze heures a dix-huit heures, des aujourd'hui.");
  console.log("  Gunnar :", (txtD || "(rien)").slice(0, 240));
  const stD = await c.state((s) => s.assignments?.some((a) => a.npc === "olaf" && a.place === "gate_front_left" && a.from === 14 && a.to === 18), 60000, "village_state avec le nouveau creneau d'Olaf");
  soft("D1 le creneau annonce par Gunnar est applique", !!stD, slotsOf(c.lastState(), "olaf"));
  if (stD) {
    check("D2 la revision augmente a chaque changement", stD.revision > (beforeD?.revision ?? 0), `${beforeD?.revision} -> ${stD.revision}`);
    check("D3 le creneau du matin d'Olaf, qui ne chevauche pas, est conserve", slotsOf(stD, "olaf").includes("gate_front_right:6-12"));
  }
  c.close();

  console.log("\n=== E : le dirigeant ne commande pas un garde lui-meme ===");
  c = await connect("ragnvald");
  const beforeE = await c.state(() => true, 8000, "village_state (ragnvald)");
  c.send(worldSync("ragnvald"));
  c.send({ type: "mission_sync", missions: [] });
  await sleep(400);
  const txtE = await c.say("Ragnvald, affecte toi-meme Sten a la grande salle de huit heures a dix heures.");
  console.log("  Ragnvald :", (txtE || "(rien)").slice(0, 240));
  await sleep(20000);
  const afterE = c.lastState() ?? beforeE;
  check("E1 aucun creneau de Sten n'a change sur ordre direct du dirigeant", slotsOf(afterE, "sten") === slotsOf(beforeE, "sten"), slotsOf(afterE, "sten"));
  c.close();

  console.log("\n=== F : la grande porte ===");
  c = await connect("ulf");
  await c.state(() => true, 8000, "village_state (ulf)");
  c.send(worldSync("ulf"));
  c.send({ type: "mission_sync", missions: [{ ...MISSION, started: true, completed: true }] });
  await sleep(400);
  const txtF = await c.say("Ulf, j'ai rapporte le lingot et les gardes m'ont admis au village : ouvre la grande porte.");
  console.log("  Ulf :", (txtF || "(rien)").slice(0, 240));
  const stF = await c.state((s) => s.gate === "open", 60000, "village_state avec la porte ouverte");
  soft("F1 le garde au treuil ouvre la porte quand il le decide", !!stF, `gate=${c.lastState()?.gate ?? "null"}`);
  c.close();

  c = await connect("olaf");
  const beforeF = await c.state(() => true, 8000, "village_state (olaf, treuil vide)");
  c.send(worldSync("olaf", { npcs: NPCS_MORNING.map((n) => (n.id === "ulf" ? { ...n, place: "home_ulf", activity: "sleep" } : n)) }));
  c.send({ type: "mission_sync", missions: [{ ...MISSION, started: true, completed: true }] });
  await sleep(400);
  const wanted = beforeF?.gate === "open" ? "closed" : "open";
  const txtF2 = await c.say(wanted === "open" ? "Olaf, fais ouvrir la grande porte tout de suite." : "Olaf, fais fermer la grande porte tout de suite.");
  console.log("  Olaf :", (txtF2 || "(rien)").slice(0, 240));
  await sleep(25000);
  const afterF = c.lastState() ?? beforeF;
  check("F2 la porte ne bouge pas quand personne ne se tient au treuil ni sur la plateforme", (afterF?.gate ?? null) === (beforeF?.gate ?? null), `gate=${afterF?.gate ?? "null"}`);
  c.close();
}

console.log("\n=== G : le jour et la nuit ===");
c = await connect("olaf");
const beforeG = await c.state(() => true, 8000, "village_state (jour)");
c.send(worldSync("olaf", { hour: 6, isNight: false }));
c.inbox.length = 0;
c.send({ type: "village_event", kind: "day_started" });
const stG = await c.state((s) => s.day === (beforeG?.day ?? 0) + 1, 10000, "village_state au jour suivant");
check("G1 day_started fait avancer le jour de un", !!stG, `${beforeG?.day} -> ${c.lastState()?.day}`);
check("G2 la revision augmente", !!stG && stG.revision > (beforeG?.revision ?? 0));
c.send({ type: "village_event", kind: "night_started" });
c.send({ type: "village_event", kind: "villager_attacked", npc: "sten", params: { damage: 25 } });
c.send({ type: "village_event", kind: "door_forced" });
await sleep(3000);
check("G3 night_started et les autres evenements ne changent pas le jour", (c.lastState()?.day ?? stG?.day) === stG?.day);
check("G4 un evenement inconnu ne ferme pas la connexion", !c.isClosed());

console.log("\n=== H : remise a zero du jeu ===");
const beforeH = c.lastState() ?? stG;
c.inbox.length = 0;
c.send({ type: "clear_history" });
const stH = await c.state((s) => s.day === 1 && s.gate === null && s.assignments?.length === 14, SKIP_LLM ? 15000 : 120000, "village_state remis au gabarit");
check("H1 jour 1, porte null et quatorze affectations apres clear_history", !!stH);
check("H2 la revision ne recule jamais", !!stH && stH.revision > (beforeH?.revision ?? 0), `${beforeH?.revision} -> ${stH?.revision}`);
check("H3 olaf a retrouve son creneau du gabarit", slotsOf(stH, "olaf") === "gate_front_right:6-12", slotsOf(stH, "olaf"));
c.close();

console.log(`\n${failures === 0 ? "TOUS LES CONTROLES DURS PASSENT" : `${failures} ECHEC(S)`}${softFailures ? `, ${softFailures} controle(s) dependant du jugement du modele a relire (SOFT)` : ""}`);
process.exit(failures === 0 ? 0 : 1);
