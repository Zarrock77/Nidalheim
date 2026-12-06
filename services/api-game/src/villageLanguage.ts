export const FRENCH_ONLY =
  "Tu parles francais, et seulement francais : tout ce que tu dis ou ecris est en francais, meme si l'on s'adresse a toi dans une autre langue.";

const ENGLISH = new Set(
  (
    "the and you your is are was were be been am this that these those with without not she it we they them him his her their our my i " +
    "of to at by from for have has had does did will would should shall what who where when why how here there then till until yes now let up " +
    "let's don't doesn't didn't isn't aren't wasn't won't can't it's that's what's who's there's she's i'm i'll we'll you'll you're we're they're"
  ).split(" "),
);

const FRENCH = new Set(
  (
    "le la les un une des du de au aux et ou est sont suis je tu il elle nous vous ils elles ne pas que qui ce cette ces mon ma mes tes ses " +
    "notre votre nos vos leur leurs avec sans dans sur sous en y ai ont se te lui moi toi mais donc oui non alors " +
    "à ça là où très déjà"
  ).split(" "),
);

const ELISIONS = new Set("l d j qu n c s m t jusqu lorsqu puisqu".split(" "));
const WORD = /[a-zà-ÿœ]+(?:'[a-zà-ÿœ]+)*/g;

// Les mots-outils trahissent la langue d'une phrase : aucun de ceux de l'anglais retenus ici n'existe en francais.
export function soundsEnglish(text: string): boolean {
  let english = 0;
  let french = 0;
  for (const word of text.toLowerCase().replace(/’/g, "'").match(WORD) ?? []) {
    if (ENGLISH.has(word)) {
      english++;
      continue;
    }
    const cut = word.indexOf("'");
    const elided = cut > 0 && ELISIONS.has(word.slice(0, cut));
    if (elided) french++;
    for (const part of (elided ? word.slice(cut + 1) : word).split("'")) {
      if (ENGLISH.has(part)) english++;
      else if (FRENCH.has(part)) french++;
    }
  }
  return english > 0 && english > french;
}
