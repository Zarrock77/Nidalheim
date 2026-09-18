export interface NpcTurn {
  /** Replique du joueur. */
  q: string;
  /** Reponse du PNJ. */
  a: string;
  /** Latence end-to-end affichee, en secondes. */
  ms: number;
}

export interface NpcDemo {
  heading: string;
  label: string;
  turns: NpcTurn[];
}

/**
 * Echange rejoue dans la section de demonstration. Le contenu reproduit une
 * session reelle : meme question posee aux trois PNJ, trois temperaments.
 */
export const NPCS: NpcDemo[] = [
  {
    heading: "YLVA · SKALD",
    label: "YLVA · SKALD",
    turns: [
      {
        q: "Who burned the longhouse?",
        a: "Ash still warm on the beams. Riders with no banner, at the hour the dogs went quiet.",
        ms: 1.84,
      },
      {
        q: "Would you know them again?",
        a: "I know the shape of a man who rides without a name. Bring me a shield from the yard and I will tell you whose it was.",
        ms: 2.11,
      },
      {
        q: "Then I will bring you one.",
        a: "Do. And I will make a verse of it, so the hall remembers it longer than you live.",
        ms: 1.72,
      },
    ],
  },
  {
    heading: "HRAFN · SMITH",
    label: "HRAFN · SMITH",
    turns: [
      {
        q: "Who burned the longhouse?",
        a: "Not my trade, asking. Whoever it was left good iron in the ruin, and the rain will have it before you do.",
        ms: 1.61,
      },
      {
        q: "Would you know them again?",
        a: "I would know their nails. Southern forge, cold-set, lazy work. Bring me a hinge from that door and I will name the smith.",
        ms: 2.34,
      },
      {
        q: "Then I will bring you one.",
        a: "Bring two. One for the answer, one for the trouble the answer buys you.",
        ms: 1.55,
      },
    ],
  },
  {
    heading: "BROR · WATCH",
    label: "BROR · WATCH",
    turns: [
      {
        q: "Who burned the longhouse?",
        a: "That is the jarl's question, not yours. But I stood the night watch, and no horn was sounded. Think on what that means.",
        ms: 1.93,
      },
      {
        q: "Who opened the gate, then?",
        a: "I did not say a gate was opened. Ask me again when we are not standing in the open.",
        ms: 2.07,
      },
      {
        q: "Where should we stand?",
        a: "The boathouse, after the second bell. Come alone, or do not come.",
        ms: 1.68,
      },
    ],
  },
];
