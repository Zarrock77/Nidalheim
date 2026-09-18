import crypto from 'node:crypto';
import pool from './db.js';
import { seal, open } from './secretBox.js';
import * as totp from './totp.js';

/**
 * Second facteur : TOTP et codes de secours.
 *
 * Le TOTP n'est actif qu'une fois `totp_confirmed_at` renseigné : on génère le
 * seed au début de l'enrôlement, mais tant que l'utilisateur n'a pas prouvé
 * qu'il sait lire son application, la connexion ne doit pas lui être fermée.
 */

const BACKUP_CODE_COUNT = 10;
const BACKUP_CODE_LENGTH = 10;
// Même alphabet que les user_code du device flow : ni 0/O ni 1/I/L, parce que
// ces codes sont recopiés à la main depuis un papier ou un gestionnaire.
const BACKUP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const MFA_CHALLENGE_TTL_SEC = 5 * 60;
/** Au-delà, le challenge est détruit : il faut repasser par le mot de passe. */
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;

const ISSUER = process.env.MFA_ISSUER || 'Nidalheim';

export interface MfaState {
  totpEnabled: boolean;
  backupCodesRemaining: number;
  passkeys: number;
}

interface MfaRow {
  user_id: string;
  totp_secret: string | null;
  totp_confirmed_at: Date | null;
  last_totp_counter: string | number | null;
}

function normalizeBackupCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Les codes de secours sont hachés en SHA-256, pas en bcrypt.
 *
 * bcrypt existe pour ralentir le cassage de secrets *devinables* ; un code tiré
 * ici porte ~49 bits d'entropie (10 caractères sur 31), hors de portée d'une
 * attaque hors ligne même avec un hachage instantané. En face, bcrypt coûterait
 * dix comparaisons lentes sur une route de connexion non authentifiée — soit un
 * levier de déni de service offert gratuitement.
 */
function hashBackupCode(code: string): string {
  return crypto.createHash('sha256').update(normalizeBackupCode(code), 'utf8').digest('hex');
}

function generateBackupCode(): string {
  let out = '';
  for (let i = 0; i < BACKUP_CODE_LENGTH; i++) {
    out += BACKUP_ALPHABET[crypto.randomInt(0, BACKUP_ALPHABET.length)];
  }
  // Présenté en deux groupes de cinq ; la normalisation retire le tiret.
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function loadMfaRow(userId: string): Promise<MfaRow | null> {
  const { rows } = await pool.query<MfaRow>(
    'SELECT user_id, totp_secret, totp_confirmed_at, last_totp_counter FROM user_mfa WHERE user_id = $1',
    [userId],
  );
  return rows[0] ?? null;
}

/** Vrai dès qu'un TOTP confirmé existe — ce qui rend le login en deux temps obligatoire. */
export async function isTotpEnabled(userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    'SELECT 1 FROM user_mfa WHERE user_id = $1 AND totp_confirmed_at IS NOT NULL LIMIT 1',
    [userId],
  );
  return rows.length > 0;
}

export async function getMfaState(userId: string): Promise<MfaState> {
  const { rows } = await pool.query<{ totp: string; backup: string; passkeys: string }>(
    `SELECT
       (SELECT COUNT(*)::text FROM user_mfa WHERE user_id = $1 AND totp_confirmed_at IS NOT NULL) AS totp,
       (SELECT COUNT(*)::text FROM mfa_backup_codes WHERE user_id = $1 AND used_at IS NULL) AS backup,
       (SELECT COUNT(*)::text FROM webauthn_credentials WHERE user_id = $1) AS passkeys`,
    [userId],
  );

  const row = rows[0];
  return {
    totpEnabled: Number(row?.totp ?? 0) > 0,
    backupCodesRemaining: Number(row?.backup ?? 0),
    passkeys: Number(row?.passkeys ?? 0),
  };
}

export interface TotpEnrollment {
  secret: string;
  otpauthUri: string;
}

/**
 * Prépare (ou remplace) un enrôlement en attente. Un enrôlement déjà confirmé
 * n'est jamais écrasé en silence : il faut le désactiver explicitement, sinon
 * une session volée suffirait à substituer l'authentificateur de la victime.
 */
export async function beginTotpEnrollment(userId: string, accountName: string): Promise<TotpEnrollment> {
  const existing = await loadMfaRow(userId);
  if (existing?.totp_confirmed_at) {
    throw new Error('TOTP already enabled');
  }

  const secret = totp.generateSecret();

  await pool.query(
    `INSERT INTO user_mfa (user_id, totp_secret, totp_confirmed_at, last_totp_counter, updated_at)
     VALUES ($1, $2, NULL, NULL, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET totp_secret = EXCLUDED.totp_secret,
           totp_confirmed_at = NULL,
           last_totp_counter = NULL,
           updated_at = NOW()`,
    [userId, seal(secret)],
  );

  return { secret, otpauthUri: totp.otpauthUri(secret, accountName, ISSUER) };
}

/** Confirme l'enrôlement et rend le jeu de codes de secours — montré une seule fois. */
export async function confirmTotpEnrollment(userId: string, code: string): Promise<string[]> {
  const row = await loadMfaRow(userId);
  if (!row?.totp_secret) {
    throw new Error('No TOTP enrollment in progress');
  }
  if (row.totp_confirmed_at) {
    throw new Error('TOTP already enabled');
  }

  const result = totp.verify(open(row.totp_secret), code);
  if (!result.valid) {
    throw new Error('Invalid code');
  }

  await pool.query(
    'UPDATE user_mfa SET totp_confirmed_at = NOW(), last_totp_counter = $2, updated_at = NOW() WHERE user_id = $1',
    [userId, result.counter ?? null],
  );

  return regenerateBackupCodes(userId);
}

export async function disableTotp(userId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM user_mfa WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM mfa_challenges WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Remplace l'intégralité du jeu : les anciens codes, utilisés ou non, disparaissent. */
export async function regenerateBackupCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: BACKUP_CODE_COUNT }, generateBackupCode);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
    for (const code of codes) {
      await client.query('INSERT INTO mfa_backup_codes (user_id, code_hash) VALUES ($1, $2)', [
        userId,
        hashBackupCode(code),
      ]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return codes;
}

export type SecondFactorMethod = 'totp' | 'backup_code';

/**
 * Vérifie un second facteur : le TOTP d'abord, les codes de secours à défaut.
 * Les deux formats ne peuvent pas se confondre — six chiffres contre dix
 * caractères alphanumériques.
 */
export async function verifySecondFactor(userId: string, code: string): Promise<SecondFactorMethod | null> {
  const row = await loadMfaRow(userId);
  if (!row?.totp_secret || !row.totp_confirmed_at) {
    return null;
  }

  const lastCounter = row.last_totp_counter === null ? null : Number(row.last_totp_counter);

  let secret: string;
  try {
    secret = open(row.totp_secret);
  } catch (err) {
    // Clé de chiffrement changée ou stockage altéré : refuser plutôt qu'ouvrir.
    console.error('[mfa] impossible de déchiffrer le seed TOTP', err);
    return null;
  }

  const result = totp.verify(secret, code, { lastCounter });
  if (result.valid) {
    await pool.query('UPDATE user_mfa SET last_totp_counter = $2, updated_at = NOW() WHERE user_id = $1', [
      userId,
      result.counter ?? null,
    ]);
    return 'totp';
  }

  if (await consumeBackupCode(userId, code)) {
    return 'backup_code';
  }

  return null;
}

/** Marque le code comme consommé — un code de secours ne sert qu'une fois. */
export async function consumeBackupCode(userId: string, code: string): Promise<boolean> {
  const normalized = normalizeBackupCode(code);
  if (normalized.length !== BACKUP_CODE_LENGTH) return false;

  const candidate = hashBackupCode(normalized);

  const { rows } = await pool.query<{ id: string; code_hash: string }>(
    'SELECT id, code_hash FROM mfa_backup_codes WHERE user_id = $1 AND used_at IS NULL',
    [userId],
  );

  let matchId: string | null = null;
  for (const row of rows) {
    if (timingSafeEqualStr(row.code_hash, candidate) && matchId === null) {
      matchId = row.id;
    }
  }

  if (!matchId) return false;

  // La clause "used_at IS NULL" fait office de verrou : de deux requêtes
  // concurrentes portant le même code, une seule repartira avec la ligne.
  const { rowCount } = await pool.query(
    'UPDATE mfa_backup_codes SET used_at = NOW() WHERE id = $1 AND used_at IS NULL',
    [matchId],
  );

  return (rowCount ?? 0) > 0;
}

// ------------------------------------------------- challenge de connexion

function hashChallengeToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Jeton remis quand le mot de passe est bon mais qu'il manque le second
 * facteur. Ce n'est délibérément pas un JWT : il ne doit rien autoriser, juste
 * désigner une vérification en cours, et rester révocable instantanément.
 */
export async function createMfaChallenge(userId: string): Promise<{ token: string; expiresIn: number }> {
  const token = crypto.randomBytes(32).toString('base64url');

  await pool.query(
    `INSERT INTO mfa_challenges (token_hash, user_id, expires_at)
     VALUES ($1, $2, NOW() + ($3 * interval '1 second'))`,
    [hashChallengeToken(token), userId, MFA_CHALLENGE_TTL_SEC],
  );

  return { token, expiresIn: MFA_CHALLENGE_TTL_SEC };
}

export interface LoadedChallenge {
  userId: string;
  attempts: number;
}

export async function loadMfaChallenge(token: string): Promise<LoadedChallenge | null> {
  const { rows } = await pool.query<{ user_id: string; attempts: string | number }>(
    'SELECT user_id, attempts FROM mfa_challenges WHERE token_hash = $1 AND expires_at > NOW()',
    [hashChallengeToken(token)],
  );

  const row = rows[0];
  if (!row) return null;
  return { userId: row.user_id, attempts: Number(row.attempts) };
}

/** Compte un échec, et détruit le challenge quand le quota est épuisé. */
export async function failMfaChallenge(token: string): Promise<{ attemptsLeft: number }> {
  const hash = hashChallengeToken(token);

  const { rows } = await pool.query<{ attempts: string | number }>(
    'UPDATE mfa_challenges SET attempts = attempts + 1 WHERE token_hash = $1 RETURNING attempts',
    [hash],
  );

  const attempts = Number(rows[0]?.attempts ?? MFA_CHALLENGE_MAX_ATTEMPTS);
  const attemptsLeft = Math.max(0, MFA_CHALLENGE_MAX_ATTEMPTS - attempts);

  if (attemptsLeft === 0) {
    await pool.query('DELETE FROM mfa_challenges WHERE token_hash = $1', [hash]);
  }

  return { attemptsLeft };
}

export async function consumeMfaChallenge(token: string): Promise<void> {
  await pool.query('DELETE FROM mfa_challenges WHERE token_hash = $1', [hashChallengeToken(token)]);
}

/** Purge les challenges périmés — même rôle que le TTL que Redis assurait. */
export async function purgeExpiredMfaChallenges(): Promise<void> {
  await pool.query('DELETE FROM mfa_challenges WHERE expires_at < NOW()');
}

/** Retire tous les facteurs d'un compte (anonymisation RGPD, révocation d'administration). */
export async function clearAllFactors(userId: string): Promise<{ totp: boolean; passkeys: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const totpRes = await client.query('DELETE FROM user_mfa WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM mfa_challenges WHERE user_id = $1', [userId]);
    const credRes = await client.query('DELETE FROM webauthn_credentials WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM webauthn_challenges WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
    return { totp: (totpRes.rowCount ?? 0) > 0, passkeys: credRes.rowCount ?? 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
