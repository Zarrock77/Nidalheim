import crypto from 'node:crypto';

/**
 * TOTP (RFC 6238) au-dessus de HOTP (RFC 4226), en HMAC-SHA1 sur 6 chiffres et
 * un pas de 30 secondes — le seul profil que lisent Google Authenticator,
 * Bitwarden, 1Password ou Aegis. Écrit ici plutôt que tiré d'une dépendance :
 * l'algorithme tient en quarante lignes et est intégralement couvert par les
 * vecteurs de test de la RFC (voir tests/totp.test.ts).
 */

const DIGITS = 6;
export const PERIOD_SEC = 30;

// RFC 4648 §6. Pas de padding : les URI otpauth n'en veulent pas.
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';

  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error('Invalid base32 character in TOTP secret');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(out);
}

/** 160 bits, la taille recommandée par la RFC 4226 §4 pour un seed HMAC-SHA1. */
export function generateSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** HOTP brut : HMAC-SHA1 du compteur big-endian sur 8 octets, puis troncature dynamique. */
export function hotp(secret: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const digest = crypto.createHmac('sha1', secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  return (binary % 10 ** DIGITS).toString().padStart(DIGITS, '0');
}

export function counterAt(atMs: number = Date.now()): number {
  return Math.floor(atMs / 1000 / PERIOD_SEC);
}

export function codeAt(secretBase32: string, atMs: number = Date.now()): string {
  return hotp(base32Decode(secretBase32), counterAt(atMs));
}

export interface VerifyOptions {
  /** Nombre de pas tolérés de part et d'autre — 1 = ±30 s, pour la dérive d'horloge. */
  window?: number;
  /** Pas de temps déjà consommé : tout compteur ≤ à cette valeur est refusé (RFC 6238 §5.2). */
  lastCounter?: number | null;
  atMs?: number;
}

export interface VerifyResult {
  valid: boolean;
  /** Pas de temps qui a validé le code, à persister pour bloquer le rejeu. */
  counter?: number;
}

/**
 * Compare en temps constant sur toute la fenêtre : on teste chaque pas sans
 * court-circuiter, pour ne pas laisser la durée de la réponse indiquer à quel
 * point le code soumis était proche du bon.
 */
export function verify(secretBase32: string, code: string, options: VerifyOptions = {}): VerifyResult {
  const { window = 1, lastCounter = null, atMs = Date.now() } = options;

  const submitted = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(submitted)) {
    return { valid: false };
  }

  let secret: Buffer;
  try {
    secret = base32Decode(secretBase32);
  } catch {
    return { valid: false };
  }

  const submittedBuf = Buffer.from(submitted, 'utf8');
  const current = counterAt(atMs);
  let matched: number | null = null;

  for (let offset = -window; offset <= window; offset++) {
    const counter = current + offset;
    if (counter < 0) continue;

    const expected = Buffer.from(hotp(secret, counter), 'utf8');
    if (crypto.timingSafeEqual(expected, submittedBuf) && matched === null) {
      matched = counter;
    }
  }

  if (matched === null) return { valid: false };
  if (lastCounter !== null && matched <= lastCounter) return { valid: false };

  return { valid: true, counter: matched };
}

/** URI `otpauth://` à encoder en QR code pour l'application d'authentification. */
export function otpauthUri(secretBase32: string, accountName: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(PERIOD_SEC),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
