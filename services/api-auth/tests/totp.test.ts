import {
  base32Decode,
  base32Encode,
  codeAt,
  counterAt,
  generateSecret,
  otpauthUri,
  verify,
} from "../src/services/totp.js";
import { randomBytes } from "node:crypto";

/**
 * Le seed des vecteurs de la RFC 6238 (Appendix B) est la chaine ASCII
 * "12345678901234567890" ; notre API parle base32, on l'y convertit.
 */
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "utf8"));

describe("base32", () => {
  it("encode le seed de la RFC comme attendu", () => {
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("fait un aller-retour sans perte sur des octets aleatoires", () => {
    for (let i = 0; i < 50; i++) {
      const raw = randomBytes(1 + Math.floor(Math.random() * 40));
      expect(base32Decode(base32Encode(raw))).toEqual(raw);
    }
  });

  it("tolere les espaces et la casse, comme un secret recopie a la main", () => {
    const raw = randomBytes(20);
    const encoded = base32Encode(raw);
    const messy = `${encoded.slice(0, 4)} ${encoded.slice(4)}`.toLowerCase();
    expect(base32Decode(messy)).toEqual(raw);
  });

  it("refuse un caractere hors alphabet", () => {
    expect(() => base32Decode("ABC1")).toThrow();
  });
});

describe("codes TOTP — vecteurs de la RFC 6238", () => {
  // Les vecteurs publient huit chiffres ; on compare sur les six de droite,
  // puisque la troncature ne depend pas du nombre de chiffres conserves.
  const VECTORS: Array<[number, string]> = [
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ];

  it.each(VECTORS)("t=%i donne %s", (unixSeconds, expected) => {
    expect(codeAt(RFC_SECRET, unixSeconds * 1000)).toBe(expected);
  });
});

describe("verification", () => {
  it("accepte le code du pas courant", () => {
    expect(verify(RFC_SECRET, "287082", { atMs: 59_000 })).toEqual({
      valid: true,
      counter: counterAt(59_000),
    });
  });

  it("tolere une derive d'horloge d'un pas dans chaque sens", () => {
    expect(verify(RFC_SECRET, "287082", { atMs: 59_000 + 30_000 }).valid).toBe(true);
    expect(verify(RFC_SECRET, "287082", { atMs: 59_000 - 30_000 }).valid).toBe(true);
  });

  it("refuse au-dela de la fenetre", () => {
    expect(verify(RFC_SECRET, "287082", { atMs: 59_000 + 120_000 }).valid).toBe(false);
  });

  it("refuse un pas deja consomme — pas de rejeu (RFC 6238 §5.2)", () => {
    const first = verify(RFC_SECRET, "287082", { atMs: 59_000 });
    expect(first.valid).toBe(true);

    const replay = verify(RFC_SECRET, "287082", { atMs: 59_000, lastCounter: first.counter! });
    expect(replay.valid).toBe(false);
  });

  it("refuse aussi un pas anterieur au dernier consomme", () => {
    const current = counterAt(59_000);
    // Le code du pas precedent est encore dans la fenetre, mais il est perime
    // des lors qu'un pas ulterieur a servi.
    const previousCode = codeAt(RFC_SECRET, 59_000 - 30_000);
    expect(verify(RFC_SECRET, previousCode, { atMs: 59_000, lastCounter: current }).valid).toBe(false);
  });

  it("refuse ce qui n'est pas six chiffres", () => {
    for (const bad of ["", "12345", "1234567", "abcdef", "12 34 56", "287082x"]) {
      expect(verify(RFC_SECRET, bad, { atMs: 59_000 }).valid).toBe(false);
    }
  });

  it("refuse un secret illisible plutot que de lever", () => {
    expect(verify("pas-du-base32!", "287082", { atMs: 59_000 }).valid).toBe(false);
  });
});

describe("generation de secret", () => {
  it("produit 160 bits, la taille recommandee par la RFC 4226", () => {
    expect(base32Decode(generateSecret())).toHaveLength(20);
  });

  it("ne produit pas deux fois le meme", () => {
    const seen = new Set(Array.from({ length: 100 }, generateSecret));
    expect(seen.size).toBe(100);
  });
});

describe("URI otpauth", () => {
  const uri = otpauthUri("JBSWY3DPEHPK3PXP", "eirik@nidalheim.com", "Nidalheim");

  it("porte le schema, l'emetteur et le compte", () => {
    expect(uri.startsWith("otpauth://totp/Nidalheim:eirik%40nidalheim.com?")).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(params.get("issuer")).toBe("Nidalheim");
    expect(params.get("algorithm")).toBe("SHA1");
    expect(params.get("digits")).toBe("6");
    expect(params.get("period")).toBe("30");
  });
});
