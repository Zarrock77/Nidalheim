import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import pool from './db.js';

/**
 * Passkeys (WebAuthn niveau 2).
 *
 * Le client UE5 n'entre jamais ici : il n'a pas de navigateur et passe par le
 * Device Authorization Grant, dont la page d'approbation vit sur le site web.
 * C'est donc bien cette connexion web-là qu'il faut durcir pour durcir le jeu.
 */

const CHALLENGE_TTL_SEC = 5 * 60;

const RP_NAME = process.env.WEBAUTHN_RP_NAME || 'Nidalheim';

/**
 * Origines acceptées. Par défaut on reprend `CORS_ORIGINS` : c'est déjà la
 * liste des fronts autorisés à parler au service, la dupliquer ne ferait que
 * créer l'occasion d'un désaccord entre les deux.
 */
function allowedOrigins(): string[] {
  const raw =
    process.env.WEBAUTHN_ORIGINS ||
    process.env.CORS_ORIGINS ||
    'https://www.nidalheim.com,http://localhost:3000';
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

/**
 * Le RP ID est le domaine auquel la passkey est liée. Il doit être le domaine
 * de l'origine ou l'un de ses parents : `nidalheim.com` couvre donc aussi bien
 * `www.nidalheim.com` que d'éventuels sous-domaines à venir, là où `www.` les
 * exclurait. En dev, l'origine `http://localhost:3000` donne `localhost`.
 *
 * Attention : changer cette valeur invalide toutes les passkeys déjà enrôlées.
 */
function rpId(): string {
  const fromEnv = process.env.WEBAUTHN_RP_ID?.trim();
  if (fromEnv) return fromEnv;

  const first = allowedOrigins()[0];
  if (!first) return 'localhost';

  try {
    const host = new URL(first).hostname;
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return 'localhost';
  }
}

export interface StoredCredential {
  id: string;
  credential_id: string;
  public_key: string;
  counter: string | number;
  transports: string[] | null;
  device_type: string | null;
  backed_up: boolean;
  aaguid: string | null;
  name: string;
  created_at: Date;
  last_used_at: Date | null;
}

/** Vue publique d'une passkey : ni clé publique ni compteur, inutiles au client. */
export interface CredentialSummary {
  id: string;
  name: string;
  deviceType: string | null;
  backedUp: boolean;
  transports: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export function toSummary(row: StoredCredential): CredentialSummary {
  return {
    id: row.id,
    name: row.name,
    deviceType: row.device_type,
    backedUp: row.backed_up,
    transports: row.transports,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

export async function listCredentials(userId: string): Promise<StoredCredential[]> {
  const { rows } = await pool.query<StoredCredential>(
    `SELECT id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name, created_at, last_used_at
       FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at ASC`,
    [userId],
  );
  return rows;
}

export async function countCredentials(userId: string): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM webauthn_credentials WHERE user_id = $1',
    [userId],
  );
  return Number(rows[0]?.count ?? 0);
}

// ----------------------------------------------------------- challenges

async function storeChallenge(challenge: string, userId: string | null, kind: 'registration' | 'authentication'): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO webauthn_challenges (challenge, user_id, kind, expires_at)
     VALUES ($1, $2, $3, NOW() + ($4 * interval '1 second'))
     RETURNING id`,
    [challenge, userId, kind, CHALLENGE_TTL_SEC],
  );
  return rows[0]!.id;
}

/**
 * Lit puis supprime le challenge dans la même requête : un challenge WebAuthn
 * ne vaut que pour une tentative, le consommer ici ferme la porte au rejeu même
 * si la vérification qui suit échoue.
 */
async function consumeChallenge(
  id: string,
  kind: 'registration' | 'authentication',
): Promise<{ challenge: string; userId: string | null } | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return null;
  }

  const { rows } = await pool.query<{ challenge: string; user_id: string | null }>(
    `DELETE FROM webauthn_challenges
      WHERE id = $1 AND kind = $2 AND expires_at > NOW()
      RETURNING challenge, user_id`,
    [id, kind],
  );

  const row = rows[0];
  if (!row) return null;
  return { challenge: row.challenge, userId: row.user_id };
}

export async function purgeExpiredChallenges(): Promise<void> {
  await pool.query('DELETE FROM webauthn_challenges WHERE expires_at < NOW()');
}

// --------------------------------------------------------- enrôlement

export interface RegistrationStart {
  options: PublicKeyCredentialCreationOptionsJSON;
  challengeId: string;
}

/**
 * `residentKey: required` et `userVerification: required` ne sont pas du zèle :
 * la première rend la passkey découvrable, sans quoi il faudrait saisir un
 * identifiant avant de s'authentifier ; la seconde impose biométrie ou code au
 * moment de l'usage. Les deux réunies font de la passkey une preuve à deux
 * facteurs à elle seule — c'est ce qui justifie qu'elle dispense du TOTP.
 *
 * Contrepartie assumée : les vieilles clés FIDO2 sans écran ni mémoire
 * résidente sont écartées.
 */
export async function startRegistration(user: {
  id: string;
  username: string;
  email: string;
}): Promise<RegistrationStart> {
  const existing = await listCredentials(user.id);

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId(),
    userName: user.email,
    userDisplayName: user.username,
    // L'identifiant de compte doit rester stable : c'est lui qui permet à
    // l'authentificateur de remplacer une passkey existante au lieu d'en
    // empiler une seconde pour le même compte.
    userID: new TextEncoder().encode(user.id),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.credential_id,
      transports: c.transports ?? undefined,
    })),
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
  });

  const challengeId = await storeChallenge(options.challenge, user.id, 'registration');
  return { options, challengeId };
}

export async function finishRegistration(
  userId: string,
  challengeId: string,
  response: RegistrationResponseJSON,
  name: string,
): Promise<CredentialSummary> {
  const pending = await consumeChallenge(challengeId, 'registration');
  if (!pending) {
    throw new Error('Challenge expired or unknown');
  }
  if (pending.userId !== userId) {
    // Le challenge appartient à quelqu'un d'autre : on ne rattache pas une
    // passkey à un compte au vu du seul jeton porteur de la requête.
    throw new Error('Challenge does not belong to this user');
  }

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: allowedOrigins(),
    expectedRPID: rpId(),
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Registration verification failed');
  }

  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;

  const { rows } = await pool.query<StoredCredential>(
    `INSERT INTO webauthn_credentials
       (user_id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name, created_at, last_used_at`,
    [
      userId,
      credential.id,
      isoBase64URL.fromBuffer(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports ?? response.response.transports ?? []),
      credentialDeviceType,
      credentialBackedUp,
      aaguid,
      name.trim().slice(0, 80) || 'Passkey',
    ],
  );

  return toSummary(rows[0]!);
}

// -------------------------------------------------------- authentification

export interface AuthenticationStart {
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeId: string;
}

/**
 * Sans `userId`, aucun `allowCredentials` n'est envoyé : le navigateur propose
 * lui-même les passkeys qu'il connaît pour ce domaine. C'est le mode sans
 * identifiant, et c'est aussi ce qui évite de révéler à un visiteur anonyme
 * quels comptes possèdent une passkey.
 */
export async function startAuthentication(userId?: string): Promise<AuthenticationStart> {
  const allowCredentials = userId
    ? (await listCredentials(userId)).map((c) => ({
        id: c.credential_id,
        transports: c.transports ?? undefined,
      }))
    : undefined;

  const options = await generateAuthenticationOptions({
    rpID: rpId(),
    userVerification: 'required',
    allowCredentials,
  });

  const challengeId = await storeChallenge(options.challenge, userId ?? null, 'authentication');
  return { options, challengeId };
}

export interface AuthenticationResult {
  userId: string;
  credentialSummary: CredentialSummary;
}

export async function finishAuthentication(
  challengeId: string,
  response: AuthenticationResponseJSON,
): Promise<AuthenticationResult> {
  const pending = await consumeChallenge(challengeId, 'authentication');
  if (!pending) {
    throw new Error('Challenge expired or unknown');
  }

  const { rows } = await pool.query<StoredCredential & { user_id: string }>(
    `SELECT id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name, created_at, last_used_at
       FROM webauthn_credentials WHERE credential_id = $1`,
    [response.id],
  );

  const stored = rows[0];
  if (!stored) {
    throw new Error('Unknown credential');
  }

  // Challenge émis pour un compte précis (second facteur) : la passkey
  // présentée doit être une des siennes.
  if (pending.userId && pending.userId !== stored.user_id) {
    throw new Error('Credential does not belong to this user');
  }

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: allowedOrigins(),
    expectedRPID: rpId(),
    requireUserVerification: true,
    credential: {
      id: stored.credential_id,
      publicKey: isoBase64URL.toBuffer(stored.public_key),
      counter: Number(stored.counter),
      transports: (stored.transports ?? undefined) as never,
    },
  });

  if (!verification.verified) {
    throw new Error('Authentication verification failed');
  }

  await pool.query('UPDATE webauthn_credentials SET counter = $2, last_used_at = NOW() WHERE id = $1', [
    stored.id,
    verification.authenticationInfo.newCounter,
  ]);

  return { userId: stored.user_id, credentialSummary: toSummary(stored) };
}

// ------------------------------------------------------------- gestion

export async function renameCredential(userId: string, id: string, name: string): Promise<CredentialSummary | null> {
  const { rows } = await pool.query<StoredCredential>(
    `UPDATE webauthn_credentials SET name = $3 WHERE id = $1 AND user_id = $2
     RETURNING id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name, created_at, last_used_at`,
    [id, userId, name.trim().slice(0, 80) || 'Passkey'],
  );
  return rows[0] ? toSummary(rows[0]) : null;
}

export async function deleteCredential(userId: string, id: string): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  return (rowCount ?? 0) > 0;
}
