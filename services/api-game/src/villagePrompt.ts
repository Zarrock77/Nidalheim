import { aroundOf } from "./villageSenses.js";
import { gateOperators } from "./villageVerbs.js";
import { GATE_CONTROL_TAG, PLAYER_ID, type Assignment, type Instruction, type JournalNote, type VillageFact, type VillageMessage, type VillageView, type Villager } from "./villageTypes.js";

const MAX_MESSAGES = 6;
const MAX_FACTS_PER_VILLAGER = 4;
const MAX_REPORTS_PER_VILLAGER = 2;

const ZONE_FR: Record<string, string> = {
  village: "dans le village",
  remparts: "sur les remparts",
  exterieur: "a l'exterieur du village",
};

const KIND_FR: Record<string, string> = {
  post: "poste",
  home: "logis",
};

const GATE_FR: Record<string, string> = {
  open: "ouverte",
  closed: "fermee",
  opening: "en train de s'ouvrir",
  closing: "en train de se fermer",
};

const BLOCKED_FR: Record<string, string> = {
  gate_closed: "la grande porte est fermee",
  no_path: "aucun chemin n'y mene",
};

const ACTIVITY_FR: Record<string, string> = {
  work: "au travail",
  sleep: "endormi",
  moving: "en chemin",
  talking: "en conversation",
  combat: "en plein combat",
  idle: "sans occupation",
};

export function de(name: string): string {
  return /^[aeiouyàâéèêëîïôöùûü]/i.test(name) ? `d'${name}` : `de ${name}`;
}

export function formatHour(hour: number): string {
  const total = Math.round(hour * 60);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
}

function formatNumber(value: number): string {
  return String(Math.round(value * 10) / 10).replace(".", ",");
}

function formatDistance(distance: number | null): string {
  return distance === null ? "" : ` (a ${formatNumber(distance)} m)`;
}

function roleLabel(view: VillageView, roleId: string): string {
  return view.snapshot.roles.find((r) => r.id === roleId)?.label ?? "villageois";
}

function villagerOf(view: VillageView, id: string | null): Villager | null {
  if (!id) return null;
  return view.snapshot.villagers.find((v) => v.id === id) ?? null;
}

function nameOf(view: VillageView, id: string | null): string {
  return villagerOf(view, id)?.name ?? "quelqu'un";
}

export function placeName(view: VillageView, placeId: string | null): string | null {
  if (!placeId) return null;
  if (placeId === view.self.home) return "chez toi";
  const place = view.world.places.find((p) => p.id === placeId);
  return place && place.name ? place.name : null;
}

export function zoneName(zone: string | null): string | null {
  return zone ? ZONE_FR[zone] ?? null : null;
}

function slotLine(view: VillageView, a: Assignment): string {
  const where = placeName(view, a.place);
  const what = a.label || "travail";
  return `de ${a.from} h a ${a.to} h, ${what}${where ? ` (${where})` : ""}`;
}

function ownAssignments(view: VillageView, npcId: string): Assignment[] {
  return view.snapshot.assignments.filter((a) => a.npc === npcId).sort((a, b) => a.from - b.from);
}

export function currentSlot(assignments: Assignment[], hour: number | null): Assignment | null {
  if (hour === null) return null;
  return assignments.find((a) => a.from <= hour && hour < a.to) ?? null;
}

export function instructionsFor(view: VillageView, villager: Villager): Instruction[] {
  return view.snapshot.instructions.filter(
    (i) => i.targetNpc === villager.id || (i.targetRole !== null && i.targetRole === villager.role && i.issuedBy === villager.reportsTo),
  );
}

function instructionTarget(view: VillageView, i: Instruction): string {
  if (i.targetNpc) return i.targetNpc === view.self.id ? "a toi" : `a ${nameOf(view, i.targetNpc)}`;
  return `a tous ceux qui exercent le metier ${de(roleLabel(view, i.targetRole ?? ""))}`;
}

export function describeFact(fact: VillageFact): string | null {
  const p = fact.payload;
  if (fact.kind === "attendance") {
    const from = Number(p.from);
    const to = Number(p.to);
    const share = Number(p.share);
    const observed = Number(p.observedHours);
    if (![from, to, share, observed].every(Number.isFinite)) return null;
    const label = typeof p.label === "string" && p.label ? ` (${p.label})` : "";
    return `jour ${fact.day}, creneau de ${from} h a ${to} h${label} : present au lieu prevu ${Math.round(share * 100)} % du temps observe, ${formatNumber(observed)} h observees sur ${to - from}`;
  }
  if (fact.kind === "attacked") {
    const damage = Number(p.damage);
    return `jour ${fact.day} : frappe par le voyageur${Number.isFinite(damage) && damage > 0 ? ` (${formatNumber(damage)} points de degats)` : ""}`;
  }
  if (fact.kind === "killed") return `jour ${fact.day} : mort`;
  return null;
}

function factsAbout(view: VillageView, npcId: string): string[] {
  return view.snapshot.facts
    .filter((f) => f.npc === npcId)
    .map(describeFact)
    .filter((line): line is string => line !== null)
    .slice(-MAX_FACTS_PER_VILLAGER);
}

function messageLine(view: VillageView, m: VillageMessage): string {
  return `${m.handledAt ? "" : "[nouveau] "}${nameOf(view, m.from)}, jour ${m.day} : « ${m.text} »`;
}

export function pendingMessages(view: VillageView): VillageMessage[] {
  return view.snapshot.messages.filter((m) => m.to === view.self.id && m.handledAt === null);
}

function personaLines(view: VillageView): string[] {
  const { self, role, snapshot } = view;
  const lines: string[] = [];
  if (self.persona.trim()) lines.push("PERSONA (qui tu es, immuable) :", self.persona.trim(), "");
  lines.push("ROLE :");
  lines.push(`Tu es ${self.name}, ${role.label}, a ${snapshot.village.name}. ${self.name}, c'est toi : ne parle jamais ${de(self.name)} a la troisieme personne.`);
  if (role.description.trim()) lines.push(role.description.trim());
  return lines;
}

function organisationLines(view: VillageView): string[] {
  const { superior, subordinates, others, snapshot } = view;
  const lines = ["ORGANISATION DU VILLAGE :"];
  lines.push(`- Village : ${snapshot.village.name}.${snapshot.village.lore ? ` ${snapshot.village.lore}` : ""}`);
  if (superior) {
    lines.push(`- Ton superieur direct : ${superior.name}, ${roleLabel(view, superior.role)}. C'est de lui que tu recois tes ordres et a lui que tu rends compte.`);
  } else {
    lines.push("- Tu n'as pas de superieur : personne ne te donne d'ordre.");
  }
  if (subordinates.length) {
    lines.push(`- Sous tes ordres directs : ${subordinates.map((s) => `${s.name} (${roleLabel(view, s.role)})`).join(", ")}. Tu n'as autorite que sur eux.`);
  } else {
    lines.push("- Personne n'est sous tes ordres : tu ne commandes personne.");
  }
  if (others.length) {
    const described = others.map((o) => {
      const chief = villagerOf(view, o.reportsTo);
      return `${o.name} (${roleLabel(view, o.role)}${chief ? `, sous les ordres ${chief.id === view.self.id ? "de toi" : de(chief.name)}` : ""})`;
    });
    lines.push(`- Les autres membres du village : ${described.join(" ; ")}. Tu n'as pas autorite sur eux : passe par celui qui les commande.`);
  }
  return lines;
}

function placeLines(view: VillageView): string[] {
  const places = view.world.places.filter((p) => p.name && (p.kind !== "home" || p.id === view.self.home));
  if (places.length === 0) return [];
  const lines = ["LIEUX DU VILLAGE :"];
  for (const p of places) {
    if (p.id === view.self.home) {
      lines.push(`- ${p.name} : c'est chez toi, tu y dors`);
      continue;
    }
    const details = [KIND_FR[p.kind], zoneName(p.zone)].filter((x): x is string => !!x);
    if (p.tags.includes(GATE_CONTROL_TAG)) details.push("d'ici on actionne la grande porte");
    lines.push(`- ${p.name}${details.length ? ` (${details.join(", ")})` : ""}`);
  }
  return lines;
}

export function villageRuleLines(view: VillageView): string[] {
  const lines = [
    "REGLES DU VILLAGE :",
    "- Tu ne sais du village que ce qui est ecrit dans ce message : n'invente ni ordre, ni consigne, ni creneau, ni evenement.",
    "- Ce que tu decides a voix haute est reellement execute (un creneau ou une consigne donnes a un subordonne direct, un message a ton superieur, la grande porte qu'on ouvre ou qu'on ferme) : dis-le clairement, en nommant la personne et le lieu, et ne l'annonce que si tu le decides vraiment.",
    "- Tu n'as autorite que sur tes subordonnes directs ; pour tout autre villageois, tu passes par celui qui le commande.",
  ];
  const givers = view.snapshot.roles.filter((r) => r.givesMissions);
  if (givers.length && !view.role.givesMissions) {
    lines.push(`- Les epreuves qui ouvrent le village au voyageur sont l'affaire de ceux qui exercent ce metier : ${givers.map((r) => r.label).join(", ")}. Tu n'en confies et n'en valides aucune.`);
  }
  return lines;
}

export function customsLines(view: VillageView): string[] {
  const customs = view.snapshot.village.customs.trim();
  return customs ? ["VALEURS ET USAGES DU VILLAGE (ce que chacun ici tient pour juste, toi compris) :", customs] : [];
}

export function villageStableLines(view: VillageView): string[] {
  const lines = [...personaLines(view), "", ...organisationLines(view)];
  const customs = customsLines(view);
  if (customs.length) lines.push("", ...customs);
  const places = placeLines(view);
  if (places.length) lines.push("", ...places);
  return lines;
}

function whereLines(view: VillageView): string[] {
  const { world, self, snapshot } = view;
  const lines = ["OU TU ES ET CE QUE TU VOIS :"];
  const moment = [`Nous sommes au jour ${snapshot.state.day}.`];
  if (world.hour !== null) moment.push(`Il est environ ${formatHour(world.hour)}.`);
  if (world.isNight !== null) moment.push(world.isNight ? "Il fait nuit." : "Il fait jour.");
  lines.push(`- ${moment.join(" ")}`);
  const me = world.npcs.find((n) => n.id === self.id);
  if (me) {
    const here = placeName(view, me.place);
    const zone = zoneName(me.zone);
    if (here) lines.push(`- Tu te trouves ici : ${here}${zone ? `, ${zone}` : ""}.`);
    else if (zone) lines.push(`- Tu n'es a aucun poste precis ; tu es ${zone}.`);
  }
  lines.push(...gateLines(view));
  if (view.traveller) {
    lines.push(
      view.traveller.recognized
        ? "- Le voyageur a accompli l'epreuve du village : il est reconnu comme l'un des notres."
        : "- Le voyageur n'a pas accompli l'epreuve du village : pour le village, c'est un inconnu.",
    );
    for (const trial of view.traveller.trials) {
      lines.push(`- L'epreuve que le village fait passer aux voyageurs qui veulent entrer : « ${trial.name} »${trial.objective ? ` (${trial.objective})` : ""}.`);
    }
  }
  for (const errand of view.traveller?.errands ?? []) {
    if (errand.giver === self.id || !villagerOf(view, errand.giver)) continue;
    lines.push(`- ${nameOf(view, errand.giver)} cherche le voyageur : « ${errand.name} ». Si l'occasion s'y prete, envoie-le lui parler ; ce n'est pas a toi de lui expliquer sa demande.`);
  }
  for (const p of view.traveller?.patients ?? []) {
    if (p.npc === self.id) {
      lines.push(
        p.healed
          ? `- Tu as ete malade, alite dans la hutte de Sigrid, et te voila gueri. Ce que le voyageur a fait pour cela : « ${p.illness} ».`
          : `- Tu es malade, alite dans la hutte de Sigrid, qui te soigne ; tu ne tiens plus ton poste. Ce qu'elle attend du voyageur pour te guerir : « ${p.illness} ».`,
      );
    } else if (!p.healed && villagerOf(view, p.npc)) {
      lines.push(`- ${nameOf(view, p.npc)} est malade, alite dans la hutte de Sigrid : il ne tient plus son poste. « ${p.illness} »`);
    }
  }
  const perception = world.perception;
  const around = aroundOf(world, self.id);
  if (around) lines.push(...aroundLines(view, around));
  if (perception && !around) {
    const seen: string[] = [];
    let located = false;
    for (const s of perception.sees) {
      if (s.who === "player") {
        seen.push(`le voyageur${formatDistance(s.distance)}`);
      } else if (villagerOf(view, s.who)) {
        const at = placeName(view, world.npcs.find((n) => n.id === s.who)?.place ?? null);
        located ||= at !== null;
        seen.push(`${nameOf(view, s.who)}${formatDistance(s.distance)}${at ? `, qui se tient ici : ${at}` : ""}`);
      }
    }
    lines.push(seen.length ? `- Tu vois : ${seen.join(located ? " ; " : ", ")}.` : "- Tu ne vois personne autour de toi.");
    const near: string[] = [];
    for (const n of perception.nearby) {
      const name = placeName(view, n.place);
      if (name) near.push(`${name}${formatDistance(n.distance)}`);
    }
    if (near.length) lines.push(`- Tout pres de toi : ${near.join(", ")}.`);
    const playerZone = zoneName(world.player?.zone ?? null);
    const playerPlace = placeName(view, world.player?.place ?? null);
    const seesPlayer = perception.sees.some((s) => s.who === "player");
    if (seesPlayer && (playerPlace || playerZone)) lines.push(`- Le voyageur se trouve ${[playerPlace ? `ici : ${playerPlace}` : null, playerZone].filter(Boolean).join(", ")}.`);
  }
  if (perception && around) {
    const near: string[] = [];
    for (const n of perception.nearby) {
      const name = placeName(view, n.place);
      if (name) near.push(`${name}${formatDistance(n.distance)}`);
    }
    if (near.length) lines.push(`- Tout pres de toi : ${near.join(", ")}.`);
  }
  const mine = factsAbout(view, self.id);
  if (mine.length) lines.push(`- Ce qui a ete mesure sur toi : ${mine.join(" ; ")}.`);
  const errand = errandLine(view);
  if (errand) lines.push(errand);
  return lines;
}

function gateLines(view: VillageView): string[] {
  const { world, self } = view;
  if (!world.gate || !GATE_FR[world.gate]) return [];
  const lines = [`- La grande porte est ${GATE_FR[world.gate]}.`];
  const operators = gateOperators(view);
  const others = operators.filter((o) => o.id !== self.id).map((o) => o.name);
  if (operators.length > others.length) {
    lines.push(`- D'ou tu es, tu peux manoeuvrer la grande porte toi-meme${others.length ? ` ; ${others.join(", ")} aussi, d'ou ${others.length > 1 ? "ils sont" : "il est"}` : ""}.`);
  } else {
    lines.push(
      others.length
        ? `- D'ou tu es, tu ne peux pas manoeuvrer la grande porte. En ce moment, a un poste d'ou on la manoeuvre : ${others.join(", ")}.`
        : "- D'ou tu es, tu ne peux pas manoeuvrer la grande porte, et personne ne se tient en ce moment a un poste d'ou on la manoeuvre.",
    );
  }
  return lines;
}

function travellerReach(view: VillageView): string | null {
  const zone = view.world.player?.zone;
  const gate = view.world.gate;
  if (!zone || !gate || !GATE_FR[gate] || gate === "open") return null;
  return zone === "exterieur"
    ? "- Tant que la grande porte n'est pas ouverte, le voyageur ne peut entrer ni dans le village ni sur les remparts : aucun lieu qui s'y trouve n'est a sa portee."
    : "- Tant que la grande porte n'est pas ouverte, le voyageur ne peut pas sortir du village.";
}

function personLabel(view: VillageView, id: string): string {
  return id === PLAYER_ID ? "le voyageur" : nameOf(view, id);
}

function whereabouts(view: VillageView, id: string): string | null {
  const where = id === PLAYER_ID ? view.world.player : view.world.npcs.find((n) => n.id === id);
  if (!where) return null;
  const place = placeName(view, where.place);
  return place ? `ici : ${place}` : zoneName(where.zone);
}

function minutesAgo(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  return minutes <= 0 ? "a l'instant" : `il y a ${minutes} min`;
}

function aroundLines(view: VillageView, around: NonNullable<ReturnType<typeof aroundOf>>, now: number = Date.now()): string[] {
  const known = around.filter((a) => a.id === PLAYER_ID || villagerOf(view, a.id));
  const voice = known.filter((a) => a.voice).map((a) => `${personLabel(view, a.id)}${formatDistance(a.distance)}`);
  const far = known
    .filter((a) => !a.voice && a.view)
    .map((a) => {
      const at = whereabouts(view, a.id);
      return `${personLabel(view, a.id)}${formatDistance(a.distance)}${at ? `, ${at}` : ""}`;
    });
  const lines = [
    voice.length
      ? `- A portee de voix (vous vous entendez parler) : ${voice.join(", ")}.`
      : "- Personne n'est a portee de voix : si tu parles, personne ne t'entend.",
  ];
  if (far.length) lines.push(`- Tu vois plus loin, hors de portee de voix : ${far.join(" ; ")}.`);
  const player = known.find((a) => a.id === PLAYER_ID && (a.voice || a.view));
  const playerAt = player ? whereabouts(view, PLAYER_ID) : null;
  if (playerAt) lines.push(`- Le voyageur se trouve ${playerAt}.`);
  const reach = player ? travellerReach(view) : null;
  if (reach) lines.push(reach);
  const present = new Set(known.map((a) => a.id));
  const recent = view.world.sightings
    .filter((s) => !present.has(s.who) && (s.who === PLAYER_ID || villagerOf(view, s.who)))
    .map((s) => {
      const place = placeName(view, s.place);
      const at = place ? `ici : ${place}` : zoneName(s.zone);
      return `${personLabel(view, s.who)} (${minutesAgo(s.at, now)}${at ? `, ${at}` : ""})`;
    });
  if (recent.length) lines.push(`- Tu as croise recemment, mais ne vois plus : ${recent.join(" ; ")}.`);
  return lines;
}

function errandLine(view: VillageView): string | null {
  const errand = view.errand;
  if (!errand) return null;
  const who = errand.to ? personLabel(view, errand.to) : null;
  const what = errand.text ? ` : « ${errand.text} »` : "";
  if (errand.mode === "wait") return `- Tu as encore a dire a ${who}${what} ; tu le lui diras quand vous serez a portee de voix.`;
  if (errand.mode === "approach") return `- Tu vas jusqu'a ${who} pour lui parler${what}.`;
  const place = placeName(view, errand.place) ?? "ce lieu";
  return `- Tu es venu ici (${place})${who ? ` chercher ${who}` : ""}${what}.`;
}

function reachLines(view: VillageView): string[] {
  const perception = view.world.perception;
  if (!perception) return [];
  const reachable = perception.reachable.map((id) => placeName(view, id)).filter((x): x is string => x !== null);
  const blocked: string[] = [];
  for (const b of perception.blocked) {
    const name = placeName(view, b.place);
    if (name) blocked.push(`${name} (${BLOCKED_FR[b.reason] ?? BLOCKED_FR.no_path})`);
  }
  if (reachable.length === 0 && blocked.length === 0) return [];
  const lines = ["OU TU PEUX ALLER :"];
  if (reachable.length) lines.push(`- Tu peux te rendre : ${reachable.join(" ; ")}.`);
  if (blocked.length) lines.push(`- Hors d'atteinte pour l'instant : ${blocked.join(" ; ")}.`);
  return lines;
}

function planningLines(view: VillageView): string[] {
  const mine = ownAssignments(view, view.self.id);
  const hour = view.world.hour;
  const lines = ["TON PLANNING :"];
  if (mine.length === 0) {
    lines.push("- Tu n'as aucun creneau de travail : tu restes chez toi.");
  } else {
    for (const a of mine) lines.push(`- ${slotLine(view, a).replace(/^de /, "De ")}${a.issuedBy ? `, creneau donne par ${nameOf(view, a.issuedBy)}` : ""}.`);
    lines.push("- En dehors de ces heures, tu dors chez toi.");
  }
  if (hour !== null) {
    const now = currentSlot(mine, hour);
    lines.push(
      now
        ? `- En ce moment (${formatHour(hour)}), ton planning te veut a ce travail : ${now.label || "travail"}${placeName(view, now.place) ? ` (${placeName(view, now.place)})` : ""}.`
        : `- En ce moment (${formatHour(hour)}), tu n'as pas de creneau : ton planning te veut chez toi, a dormir.`,
    );
    const ended = now ? null : lastEndedSlot(mine, hour);
    if (ended) lines.push(handoverLine(view, ended));
  }
  return lines;
}

const HANDOVER_WINDOW_HOURS = 2;

function lastEndedSlot(mine: Assignment[], hour: number): Assignment | null {
  const ended = mine.filter((a) => a.to <= hour && hour - a.to < HANDOVER_WINDOW_HOURS);
  return ended.sort((a, b) => b.to - a.to)[0] ?? null;
}

function handoverLine(view: VillageView, ended: Assignment): string {
  const place = placeName(view, ended.place);
  const line = `- Ton creneau precedent (${ended.label || "travail"}${place ? `, ${place}` : ""}) a fini a ${formatHour(ended.to)}`;
  const next = view.snapshot.assignments.find((a) => a.place === ended.place && a.from === ended.to && a.npc !== view.self.id);
  if (!next) return `${line}.`;
  const there = view.world.npcs.find((n) => n.id === next.npc)?.place === ended.place;
  return `${line} ; ${nameOf(view, next.npc)} prend la suite a ce lieu${there ? " et y est deja" : " et n'y est pas encore"}.`;
}

function orderLines(view: VillageView): string[] {
  const lines: string[] = [];
  if (view.superior) {
    lines.push("CONSIGNES DE TON SUPERIEUR :");
    const received = instructionsFor(view, view.self);
    if (received.length) for (const i of received) lines.push(`- ${nameOf(view, i.issuedBy)}, ${instructionTarget(view, i)} : « ${i.text} »`);
    else lines.push("- (aucune)");
  }
  const subordinateIds = new Set(view.subordinates.map((s) => s.id));
  const inbox = view.snapshot.messages.filter((m) => m.to === view.self.id && !subordinateIds.has(m.from)).slice(-MAX_MESSAGES);
  if (inbox.length) {
    if (lines.length) lines.push("");
    lines.push("MESSAGES RECUS :");
    for (const m of inbox) lines.push(`- ${messageLine(view, m)}`);
  }
  return lines;
}

function subordinateLines(view: VillageView): string[] {
  if (view.subordinates.length === 0) return [];
  const lines = ["CEUX QUI SONT SOUS TES ORDRES DIRECTS :"];
  for (const s of view.subordinates) {
    lines.push(`- ${s.name} (${roleLabel(view, s.role)}) :`);
    const slots = ownAssignments(view, s.id);
    lines.push(`  Planning : ${slots.length ? slots.map((a) => slotLine(view, a)).join(" ; ") : "aucun creneau"}.`);
    const seen = view.world.npcs.find((n) => n.id === s.id);
    const sensing = aroundOf(view.world, view.self.id) !== null;
    if (seen && !seen.alive) lines.push("  En ce moment : mort.");
    else if (seen && !sensing) {
      const where = placeName(view, seen.place) ?? zoneName(seen.zone);
      lines.push(`  En ce moment : ${[where, ACTIVITY_FR[seen.activity]].filter(Boolean).join(", ")}.`);
    }
    const facts = factsAbout(view, s.id);
    if (facts.length) lines.push(`  Faits mesures : ${facts.join(" ; ")}.`);
    const reports = view.snapshot.messages.filter((m) => m.from === s.id && m.to === view.self.id).slice(-MAX_REPORTS_PER_VILLAGER);
    for (const m of reports) lines.push(`  Compte rendu ${m.handledAt ? "" : "[nouveau] "}du jour ${m.day} : « ${m.text} »`);
  }
  const issued = view.snapshot.instructions.filter((i) => i.issuedBy === view.self.id);
  lines.push("", "TES CONSIGNES EN VIGUEUR :");
  if (issued.length) for (const i of issued) lines.push(`- ${instructionTarget(view, i).replace(/^a /, "A ")} : « ${i.text} »`);
  else lines.push("- (aucune)");
  return lines;
}

export const JOURNAL_HEADER =
  "TON JOURNAL (tes propres notes sur ce qui s'est passe avant : cela a pu changer depuis ; ce qui est vrai maintenant, c'est ce que tu vois et entends) :";

function noteWhen(note: JournalNote, today: number, now: number): string {
  if (note.day !== today) return `Jour ${note.day}`;
  const minutes = (now - note.createdAt.getTime()) / 60_000;
  if (minutes < 1) return "A l'instant";
  if (minutes < 5) return "Il y a quelques instants";
  if (minutes < 30) return "Plus tot aujourd'hui";
  return "Bien plus tot aujourd'hui";
}

export function journalLines(view: VillageView, now: number = Date.now()): string[] {
  const lines = [JOURNAL_HEADER];
  const today = view.snapshot.state.day;
  if (view.journal.length) for (const n of view.journal) lines.push(`- ${noteWhen(n, today, now)} : ${n.text}`);
  else lines.push("- (rien pour l'instant)");
  return lines;
}

export function villageSituationLines(view: VillageView): string[] {
  const sections = [whereLines(view), reachLines(view), planningLines(view), orderLines(view), subordinateLines(view), journalLines(view)];
  const lines: string[] = [];
  for (const section of sections) {
    if (section.length === 0) continue;
    if (lines.length) lines.push("");
    lines.push(...section);
  }
  return lines;
}

export function villageDecisionContextLines(view: VillageView): string[] {
  const sections = [
    customsLines(view),
    placeLines(view),
    personaLines(view),
    organisationLines(view),
    orderLines(view),
    subordinateLines(view),
    planningLines(view),
    journalLines(view),
    whereLines(view),
    reachLines(view),
  ];
  const lines: string[] = [];
  for (const section of sections) {
    if (section.length === 0) continue;
    if (lines.length) lines.push("");
    lines.push(...section);
  }
  return lines;
}

export function missionPreambleLines(view: VillageView): string[] {
  if (!view.role.givesMissions) {
    return ["Les epreuves ci-dessous sont des services que tu demandes toi-meme au voyageur : elles n'ont rien a voir avec son admission au village, et personne d'autre ne les confie ni ne les reprend."];
  }
  return [
    `Les epreuves ci-dessous sont communes a tous ceux qui exercent ton metier : le voyageur peut s'adresser a n'importe lequel d'entre vous. Leurs consignes de role decrivent le gardien de la porte en general : tu restes ${view.self.name} et tu ne te presentes jamais sous un autre nom.`,
  ];
}
