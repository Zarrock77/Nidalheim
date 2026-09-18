import { pgTable, uuid, text, varchar, boolean, bigint, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

// Facteurs d'authentification forts : passkeys (WebAuthn) et TOTP.
//
// Tout est en cascade sur users : contrairement aux quêtes et à l'historique,
// un facteur n'a aucune valeur historique une fois le compte parti. La route
// d'anonymisation RGPD les supprime donc explicitement (voir services/admin.ts).

/**
 * Une passkey enrôlée. `credential_id` et `public_key` sont en base64url, la
 * représentation que @simplewebauthn manipule côté serveur.
 *
 * `counter` est le compteur de signature de l'authentificateur : il ne doit
 * jamais régresser, sinon l'assertion est rejouée. Les passkeys synchronisées
 * le laissent souvent à 0 en permanence — c'est légitime et prévu.
 */
export const webauthnCredentials = pgTable(
  'webauthn_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialId: text('credential_id').unique().notNull(),
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).default(0).notNull(),
    transports: jsonb('transports').$type<string[]>(),
    deviceType: varchar('device_type', { length: 16 }),
    backedUp: boolean('backed_up').default(false).notNull(),
    aaguid: varchar('aaguid', { length: 36 }),
    name: varchar('name', { length: 80 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('idx_webauthn_credentials_user').on(t.userId)],
);

/**
 * Challenge WebAuthn en cours. Éphémère (~5 min), purgé via expires_at — même
 * mécanique que device_codes, qui a remplacé Redis.
 *
 * `user_id` est nul pour une connexion par passkey découvrable : à l'émission
 * du challenge on ignore encore qui se connecte, c'est l'assertion qui le dira.
 */
export const webauthnChallenges = pgTable(
  'webauthn_challenges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    challenge: text('challenge').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).notNull(), // 'registration' | 'authentication'
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('idx_webauthn_challenges_expires').on(t.expiresAt)],
);

/**
 * État TOTP d'un compte. `totp_secret` est chiffré en AES-256-GCM avant
 * insertion (services/secretBox.ts côté api-auth) : une fuite en lecture de la
 * base ne doit pas suffire à générer des codes valides.
 *
 * La ligne existe dès le début de l'enrôlement, `totp_confirmed_at` ne se
 * remplit qu'après un premier code vérifié — un secret généré puis abandonné ne
 * doit pas bloquer la connexion.
 */
export const userMfa = pgTable('user_mfa', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  totpSecret: text('totp_secret'),
  totpConfirmedAt: timestamp('totp_confirmed_at', { withTimezone: true }),
  // Dernier pas de temps consommé. RFC 6238 §5.2 : un code déjà accepté ne doit
  // pas l'être une seconde fois, sinon il reste rejouable pendant sa fenêtre.
  lastTotpCounter: bigint('last_totp_counter', { mode: 'number' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Codes de secours à usage unique, hachés en bcrypt comme un mot de passe. */
export const mfaBackupCodes = pgTable(
  'mfa_backup_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_mfa_backup_codes_user').on(t.userId)],
);

/**
 * Jeton intermédiaire du login en deux temps : émis quand le mot de passe est
 * bon mais qu'il manque le second facteur. On ne stocke que son SHA-256 — il
 * vaut la moitié d'une session, il n'a pas à être lisible en base.
 */
export const mfaChallenges = pgTable(
  'mfa_challenges',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    attempts: bigint('attempts', { mode: 'number' }).default(0).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_mfa_challenges_expires').on(t.expiresAt)],
);
