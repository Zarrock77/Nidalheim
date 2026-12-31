import type { Npc } from "./types.js";
import { DEFAULT_PLAYER_PROGRESS, missionsOf, type ClientMission, type ClientInventoryItem, type ClientPlayerProgress } from "./missionState.js";
import { FRENCH_ONLY } from "./villageLanguage.js";
import type { VillageView } from "./villageTypes.js";
import { missionPreambleLines, villageRuleLines, villageSituationLines, villageStableLines } from "./villagePrompt.js";

const NATURAL_SPEECH = "Tu parles toujours naturellement au joueur ; n'ecris jamais de JSON ni de balise technique dans le chat.";

const RULE_BRIEF = "- Reste TRES bref : 1 a 2 phrases COURTES maximum, meme pour presenter une epreuve. Ne repete jamais la meme idee dans un message.";
const RULE_INVENTORY_TRUTH = "- L'inventaire ci-dessus est la VERITE : ne pretends jamais que le joueur a ou n'a pas un objet en contradiction avec lui.";
const RULE_LOOT_COMMENT = "- Tu peux commenter les objets [butin du donjon] que tu vois sur le joueur (tu connais leur histoire) ; fais-le sobrement et seulement quand c'est pertinent.";
const RULE_CONFISCATE = "- Tu ne peux confisquer QUE les objets [butin du donjon]. L'[equipement personnel] du joueur est intouchable : tu ne le prends jamais, quoi qu'il arrive.";
const RULE_NO_TECHNICAL = "- N'ecris JAMAIS de nom technique, de balise, ni de mot en anglais avec des underscores : parle uniquement en francais naturel.";
const RULE_FRENCH = `- ${FRENCH_ONLY}`;
const RULE_ANSWER_FIRST = "- Reponds TOUJOURS d'abord a ce que le joueur te dit ; reste dans ton role et varie tes reponses.";

const MISSION_RULES = [
  "- Ne promets et n'invente JAMAIS d'epreuve hors de la liste ci-dessus ; s'il n'y a rien de nouveau a confier, dis-le simplement.",
  "- Ne confie une epreuve qu'une seule fois ; une epreuve deja confiee ne se re-presente pas comme une nouveaute.",
  "- L'attribution et la validation des epreuves sont AUTOMATIQUES : des NOTES SYSTEME t'informent quand une epreuve vient d'etre confiee ou validee, et tu annonces alors l'evenement clairement. SANS note systeme, ne confie et ne valide RIEN de toi-meme.",
  "- Ne declare une epreuve accomplie QUE si une note systeme te l'indique.",
  "- N'invente jamais qu'une epreuve est faite ; fie-toi uniquement a la verification.",
];

function missionLines(missions: ClientMission[]): string[] {
  if (missions.length === 0) {
    return ["Aucune mission n'est definie pour le moment. Accueille le voyageur et converse normalement, en restant dans ton role."];
  }
  const lines = [
    "Voici la (les) epreuve(s) liees au donjon. Suis la consigne de role de chaque mission (qui tu es, comment accueillir le joueur, ce qu'il doit accomplir).",
    "Epreuves (definies par le donjon ; etat tenu a jour par le client) :",
  ];
  for (const m of missions) {
    if (m.completed) {
      lines.push(
        `- « ${m.name} » [ACCOMPLIE] : le joueur a DEJA reussi cette epreuve et obtenu ce qu'elle donne (il est admis au village). Considere-la comme close : ne lui redemande jamais de l'accomplir et ne re-verifie rien.`,
      );
      continue;
    }
    const status = m.started
      ? (m.hasObjectiveItem
          ? "CONFIEE, objet en sa possession : tu peux la valider"
          : "CONFIEE, en cours : le joueur n'a pas encore l'objet")
      : (m.hasObjectiveItem
          ? "PAS ENCORE CONFIEE, mais le joueur possede DEJA l'objet (deniche en explorant)"
          : "PAS ENCORE CONFIEE : tu ne la lui as jamais donnee");
    lines.push(`- « ${m.name} » [${status}] : ${m.objectiveDescription}`);
    if (m.missionPrompt) {
      lines.push(`  Consigne de role : ${m.missionPrompt}`);
    }
    if (m.started) {
      lines.push(
        "  Deja confiee : tu peux lui en reparler naturellement, mais ne la presente jamais comme une nouveaute.",
      );
    } else {
      lines.push(
        "  (L'attribution est AUTOMATIQUE : une note systeme te previendra a l'instant precis ou cette epreuve sera confiee. Avant cette note, n'en revele pas les details.)",
      );
    }
  }
  return lines;
}

function playerLines(player: ClientPlayerProgress): string[] {
  return [
    `AGUERRISSEMENT DU JOUEUR : niveau ${player.level} sur ${player.maxLevel} (tu le jauges d'un coup d'oeil, a son port et a ses cicatrices).`,
    "- Adapte ton TON a ce niveau : prudent et protecteur avec un debutant, direct et respectueux avec un aguerri.",
    "- Si une epreuve te parait au-dessus de ses moyens, previens-le clairement ; ne la lui retire pas pour autant.",
    "- N'annonce jamais ce niveau comme un chiffre : parle d'experience, d'allure, de ce que tu devines de lui.",
  ];
}

function inventoryLines(inventory: ClientInventoryItem[]): string[] {
  const lines = ["INVENTAIRE DU JOUEUR (tu le fouilles du regard, tu sais toujours ce qu'il porte) :"];
  if (inventory.length === 0) {
    lines.push("- (rien pour le moment)");
  } else {
    for (const it of inventory) {
      const tag = it.dungeon ? " [butin du donjon]" : " [equipement personnel]";
      lines.push(`- ${it.name} x${it.qty}${tag}`);
      if (it.dungeon && it.lore) {
        lines.push(`  Ce que tu sais de cet objet : ${it.lore}`);
      }
    }
  }
  return lines;
}

function villagePrompt(
  view: VillageView,
  all: ClientMission[],
  inventory: ClientInventoryItem[],
  player: ClientPlayerProgress,
  scene: string[],
): string {
  const missions = missionsOf(all, view.self.id, view.role.givesMissions);
  const givesMissions = view.role.givesMissions || missions.length > 0;
  const lines = [
    ...villageStableLines(view),
    "",
    NATURAL_SPEECH,
    "",
    ...villageRuleLines(view),
    RULE_BRIEF,
    RULE_NO_TECHNICAL,
    RULE_FRENCH,
    RULE_ANSWER_FIRST,
    "",
    ...villageSituationLines(view),
  ];
  if (scene.length) lines.push("", ...scene);
  if (givesMissions) {
    lines.push("", ...missionPreambleLines(view), ...missionLines(missions));
  }
  lines.push("", ...playerLines(player), "", ...inventoryLines(inventory), "", "Regles sur ce que porte le joueur :", RULE_INVENTORY_TRUTH, RULE_LOOT_COMMENT, RULE_CONFISCATE);
  if (givesMissions) {
    lines.push("", "Regles des epreuves :", ...MISSION_RULES);
  }
  return lines.join("\n");
}

export function buildSystemPrompt(
  npc: Npc,
  missions: ClientMission[],
  inventory: ClientInventoryItem[] = [],
  player: ClientPlayerProgress = DEFAULT_PLAYER_PROGRESS,
  village: VillageView | null = null,
  scene: string[] = [],
): string {
  if (village) return villagePrompt(village, missions, inventory, player, scene);

  return [
    npc.systemPrompt,
    "",
    NATURAL_SPEECH,
    "",
    ...missionLines(missions),
    "",
    ...playerLines(player),
    "",
    ...inventoryLines(inventory),
    "",
    "Regles :",
    RULE_BRIEF,
    RULE_INVENTORY_TRUTH,
    RULE_LOOT_COMMENT,
    RULE_CONFISCATE,
    ...MISSION_RULES,
    RULE_NO_TECHNICAL,
    RULE_ANSWER_FIRST,
  ].join("\n");
}
