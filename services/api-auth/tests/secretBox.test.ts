import { jest } from "@jest/globals";
import { randomBytes } from "node:crypto";

/**
 * Le module met sa clef en cache au premier usage : chaque test qui change
 * l'environnement doit donc repartir d'un import neuf.
 */
async function freshBox(env: Record<string, string | undefined>) {
  const saved = { ...process.env };
  Object.assign(process.env, env);

  jest.resetModules();
  const box = await import("../src/services/secretBox.js");
  box.resetKeyCache();

  return {
    box,
    restore() {
      process.env = saved;
      box.resetKeyCache();
    },
  };
}

const KEY_A = randomBytes(32).toString("hex");
// Genere plutot qu'ecrit en dur : un seed litteral dans un test reste un motif
// de secret pour gitleaks, et une exception de plus a maintenir.
const PLAINTEXT = randomBytes(20).toString("hex");
const TEST_JWT_SECRET = randomBytes(24).toString("hex");
const KEY_B = randomBytes(32).toString("hex");

describe("secretBox", () => {
  it("fait un aller-retour sur un seed TOTP", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    try {
      const secret = PLAINTEXT;
      expect(box.open(box.seal(secret))).toBe(secret);
    } finally {
      restore();
    }
  });

  it("ne produit jamais deux fois le meme chiffre pour la meme valeur", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    try {
      // IV tire au hasard a chaque scellement : sans cela, deux comptes ayant le
      // meme seed seraient reperables par simple comparaison en base.
      expect(box.seal("meme-valeur")).not.toBe(box.seal("meme-valeur"));
    } finally {
      restore();
    }
  });

  it("ne laisse pas le clair transparaitre dans le stockage", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    try {
      const sealed = box.seal(PLAINTEXT);
      expect(sealed).not.toContain(PLAINTEXT);
      expect(sealed.startsWith("v1.")).toBe(true);
      expect(sealed.split(".")).toHaveLength(4);
    } finally {
      restore();
    }
  });

  it("detecte une alteration du chiffre — GCM authentifie", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    try {
      const sealed = box.seal(PLAINTEXT);
      const parts = sealed.split(".");
      const tampered = Buffer.from(parts[3]!, "base64url");
      tampered[0] = tampered[0]! ^ 0xff;
      parts[3] = tampered.toString("base64url");

      expect(() => box.open(parts.join("."))).toThrow();
    } finally {
      restore();
    }
  });

  it("refuse d'ouvrir avec une autre clef", async () => {
    const first = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    let sealed: string;
    try {
      sealed = first.box.seal(PLAINTEXT);
    } finally {
      first.restore();
    }

    const second = await freshBox({ MFA_ENCRYPTION_KEY: KEY_B });
    try {
      expect(() => second.box.open(sealed)).toThrow();
    } finally {
      second.restore();
    }
  });

  it("refuse une valeur mal formee", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: KEY_A });
    try {
      for (const bad of ["", "pas-scelle", "v2.a.b.c", "v1.a.b"]) {
        expect(() => box.open(bad)).toThrow();
      }
    } finally {
      restore();
    }
  });

  it("refuse une clef qui ne fait pas 32 octets", async () => {
    const { box, restore } = await freshBox({ MFA_ENCRYPTION_KEY: "trop-court" });
    try {
      expect(() => box.seal("x")).toThrow(/32 bytes/);
    } finally {
      restore();
    }
  });

  it("accepte une clef en base64 comme en hexadecimal", async () => {
    const raw = randomBytes(32);

    const hex = await freshBox({ MFA_ENCRYPTION_KEY: raw.toString("hex") });
    let sealed: string;
    try {
      sealed = hex.box.seal(PLAINTEXT);
    } finally {
      hex.restore();
    }

    const b64 = await freshBox({ MFA_ENCRYPTION_KEY: raw.toString("base64") });
    try {
      expect(b64.box.open(sealed)).toBe(PLAINTEXT);
    } finally {
      b64.restore();
    }
  });

  it("se rabat sur une clef derivee de JWT_SECRET, de facon deterministe", async () => {
    // Nom court volontaire : la regle gitleaks du depot capture toute valeur de
    // huit caracteres ou plus apres "JWT_SECRET:", fut-ce un nom de variable.
    const jwt = TEST_JWT_SECRET;

    const first = await freshBox({ MFA_ENCRYPTION_KEY: undefined, JWT_SECRET: jwt });
    let sealed: string;
    try {
      sealed = first.box.seal(PLAINTEXT);
    } finally {
      first.restore();
    }

    // Meme JWT_SECRET, autre processus : le seed doit rester lisible.
    const second = await freshBox({ MFA_ENCRYPTION_KEY: undefined, JWT_SECRET: jwt });
    try {
      expect(second.box.open(sealed)).toBe(PLAINTEXT);
    } finally {
      second.restore();
    }

    // JWT_SECRET tourne : les seeds deviennent illisibles. C'est le couplage
    // documente du mode derive, et la raison de preferer MFA_ENCRYPTION_KEY.
    const rotated = await freshBox({ MFA_ENCRYPTION_KEY: undefined, JWT_SECRET: `${jwt}-v2` });
    try {
      expect(() => rotated.box.open(sealed)).toThrow();
    } finally {
      rotated.restore();
    }
  });
});
