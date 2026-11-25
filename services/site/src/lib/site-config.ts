/**
 * Constantes editoriales du site vitrine.
 *
 * Les valeurs marquees TODO attendent un asset ou une URL reelle. Tant qu'elles
 * valent `null`, les composants affichent une solution de repli propre plutot
 * qu'un lien mort ou une image 404.
 */

/** URL du build Windows. `null` => le CTA renvoie vers la section telechargement. */
export const DOWNLOAD_URL: string | null =
  "https://www.nidalheim.com/downloads/Nidalheim_Setup_x64.msi";

/** Metadonnees du build affichees sous le CTA. */
export const BUILD = {
  platform: "win64",
  size: "1.65 GB",
  version: "0.4.2",
} as const;

/** Video du hero. `null` => le poster, puis le fond texture, servent de repli. */
export const HERO_VIDEO: { mp4: string; webm?: string; poster: string } | null =
  null; // TODO: /hero.mp4 + /hero-poster.jpg

export const DISCORD_URL = "https://discord.gg/yKyHQyANvm";
export const DOCS_URL = "https://docs.nidalheim.com";

/** Les notes de production ne sont visibles qu'en developpement. */
export const SHOW_ASSET_NOTES = process.env.NODE_ENV !== "production";
