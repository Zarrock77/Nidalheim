import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import pool from './db.js';

const BCRYPT_ROUNDS = 12;

export const USER_STATUSES = ['active', 'suspended', 'banned'] as const;
export const USER_ROLES = ['player', 'admin'] as const;

export type UserStatus = (typeof USER_STATUSES)[number];
export type UserRole = (typeof USER_ROLES)[number];

export interface AdminUserRow {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  status_reason: string | null;
  status_changed_at: Date | null;
  suspended_until: Date | null;
  last_login_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
}

const USER_COLUMNS = `id, username, email, role, status, status_reason, status_changed_at,
            suspended_until, last_login_at, deleted_at, created_at`;

export interface ListUsersParams {
  search?: string;
  status?: string;
  role?: string;
  includeDeleted?: boolean;
  limit: number;
  offset: number;
}

export async function listUsers(params: ListUsersParams): Promise<{ users: AdminUserRow[]; total: number }> {
  const clauses: string[] = [];
  const values: unknown[] = [];

  if (!params.includeDeleted) {
    clauses.push('deleted_at IS NULL');
  }

  if (params.search) {
    values.push(`%${params.search}%`);
    clauses.push(`(username ILIKE $${values.length} OR email ILIKE $${values.length})`);
  }

  if (params.status) {
    values.push(params.status);
    clauses.push(`status = $${values.length}`);
  }

  if (params.role) {
    values.push(params.role);
    clauses.push(`role = $${values.length}`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const { rows: countRows } = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM users ${where}`,
    values,
  );

  values.push(params.limit, params.offset);

  const { rows } = await pool.query<AdminUserRow>(
    `SELECT ${USER_COLUMNS}
       FROM users ${where}
      ORDER BY created_at DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );

  return { users: rows, total: Number(countRows[0]?.count ?? 0) };
}

export interface AdminUserDetail extends AdminUserRow {
  profile: {
    xp: number;
    level: number;
    faction: string | null;
    reputation: Record<string, unknown>;
    quests_done: unknown[];
    updated_at: Date;
  } | null;
  counts: {
    quests: number;
    questsCompleted: number;
    chatMessages: number;
    activeSessions: number;
  };
  recentQuests: Array<{ quest_id: string; status: string; created_at: Date; completed_at: Date | null }>;
  recentMessages: Array<{ npc_id: string; role: string; content: string; channel: string | null; created_at: Date }>;
  /**
   * Facteurs forts du compte. Ni le seed TOTP ni les clés publiques ne
   * remontent : la console n'en a aucun usage, et un écran d'administration est
   * un endroit d'autant plus exposé qu'il est consulté par plusieurs personnes.
   */
  factors: {
    totpEnabled: boolean;
    totpConfirmedAt: Date | null;
    backupCodesRemaining: number;
    passkeys: Array<{
      id: string;
      name: string;
      device_type: string | null;
      backed_up: boolean;
      created_at: Date;
      last_used_at: Date | null;
    }>;
  };
}

export async function getUserDetail(id: string): Promise<AdminUserDetail | null> {
  const { rows } = await pool.query<AdminUserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
    [id],
  );

  const user = rows[0];
  if (!user) return null;

  const [profile, counts, quests, messages, totp, passkeys] = await Promise.all([
    pool.query(
      `SELECT xp, level, faction, reputation, quests_done, updated_at
         FROM player_profiles WHERE user_id = $1`,
      [id],
    ),
    pool.query<{
      quests: string;
      quests_completed: string;
      chat_messages: string;
      active_sessions: string;
      backup_codes: string;
    }>(
      `SELECT
         (SELECT COUNT(*)::text FROM quests WHERE user_id = $1) AS quests,
         (SELECT COUNT(*)::text FROM quests WHERE user_id = $1 AND status = 'completed') AS quests_completed,
         (SELECT COUNT(*)::text FROM chat_messages WHERE user_id = $1) AS chat_messages,
         (SELECT COUNT(*)::text FROM refresh_tokens WHERE user_id = $1 AND expires_at > NOW()) AS active_sessions,
         (SELECT COUNT(*)::text FROM mfa_backup_codes WHERE user_id = $1 AND used_at IS NULL) AS backup_codes`,
      [id],
    ),
    pool.query(
      `SELECT quest_id, status, created_at, completed_at
         FROM quests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [id],
    ),
    pool.query(
      `SELECT npc_id, role, content, channel, created_at
         FROM chat_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [id],
    ),
    pool.query<{ totp_confirmed_at: Date | null }>(
      'SELECT totp_confirmed_at FROM user_mfa WHERE user_id = $1',
      [id],
    ),
    pool.query(
      `SELECT id, name, device_type, backed_up, created_at, last_used_at
         FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at ASC`,
      [id],
    ),
  ]);

  const c = counts.rows[0];
  const totpConfirmedAt = totp.rows[0]?.totp_confirmed_at ?? null;

  return {
    ...user,
    profile: profile.rows[0] ?? null,
    counts: {
      quests: Number(c?.quests ?? 0),
      questsCompleted: Number(c?.quests_completed ?? 0),
      chatMessages: Number(c?.chat_messages ?? 0),
      activeSessions: Number(c?.active_sessions ?? 0),
    },
    recentQuests: quests.rows,
    recentMessages: messages.rows,
    factors: {
      totpEnabled: totpConfirmedAt !== null,
      totpConfirmedAt,
      backupCodesRemaining: Number(c?.backup_codes ?? 0),
      passkeys: passkeys.rows,
    },
  };
}

export async function setUserRole(id: string, role: UserRole): Promise<AdminUserRow | null> {
  const { rows } = await pool.query<AdminUserRow>(
    `UPDATE users SET role = $2 WHERE id = $1 AND deleted_at IS NULL
     RETURNING ${USER_COLUMNS}`,
    [id, role],
  );
  return rows[0] ?? null;
}

export async function setUserStatus(
  id: string,
  status: UserStatus,
  reason: string | null,
  suspendedUntil: Date | null,
  actorId: string,
): Promise<AdminUserRow | null> {
  const { rows } = await pool.query<AdminUserRow>(
    `UPDATE users
        SET status = $2,
            status_reason = $3,
            suspended_until = $4,
            status_changed_at = NOW(),
            status_changed_by = $5
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING ${USER_COLUMNS}`,
    [id, status, reason, suspendedUntil, actorId],
  );

  // Une sanction n'a d'effet immediat que si les sessions en cours tombent :
  // sans ca l'access token deja emis reste valide jusqu'a 15 minutes.
  if (rows[0] && status !== 'active') {
    await pool.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
  }

  return rows[0] ?? null;
}

export async function revokeSessions(id: string): Promise<number> {
  const res = await pool.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
  return res.rowCount ?? 0;
}

/**
 * Reinitialise le mot de passe avec une valeur aleatoire a usage unique et
 * coupe toutes les sessions. Le secret genere n'est retourne qu'ici : il n'est
 * jamais stocke en clair ni journalise dans l'audit.
 */
export async function resetPassword(id: string): Promise<string | null> {
  const temporary = randomBytes(18).toString('base64url');
  const hash = await bcrypt.hash(temporary, BCRYPT_ROUNDS);

  const res = await pool.query(
    'UPDATE users SET password_hash = $2 WHERE id = $1 AND deleted_at IS NULL',
    [id, hash],
  );

  if ((res.rowCount ?? 0) === 0) return null;

  await pool.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
  return temporary;
}

/**
 * Suppression RGPD. La ligne users est conservee — la supprimer emporterait en
 * cascade quetes et historique, et donc les statistiques agregees — mais toutes
 * les donnees personnelles sont ecrasees de facon irreversible.
 */
export async function anonymizeUser(id: string): Promise<{ username: string } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{ username: string }>(
      'SELECT username FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [id],
    );
    const existing = rows[0];
    if (!existing) {
      await client.query('ROLLBACK');
      return null;
    }

    const suffix = randomBytes(6).toString('hex');
    await client.query(
      `UPDATE users
          SET username = $2,
              email = $3,
              password_hash = '!deleted',
              status = 'banned',
              status_reason = 'account deleted',
              suspended_until = NULL,
              deleted_at = NOW()
        WHERE id = $1`,
      [id, `deleted_${suffix}`, `deleted_${suffix}@deleted.invalid`],
    );

    await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
    await client.query('DELETE FROM chat_messages WHERE user_id = $1', [id]);

    // Les facteurs forts partent aussi. Leur `ON DELETE CASCADE` ne joue pas
    // ici : la ligne `users` survit à l'anonymisation, il faut donc les retirer
    // à la main. Une passkey identifie un appareil, elle n'a rien à faire dans
    // un compte effacé.
    await client.query('DELETE FROM user_mfa WHERE user_id = $1', [id]);
    await client.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [id]);
    await client.query('DELETE FROM mfa_challenges WHERE user_id = $1', [id]);
    await client.query('DELETE FROM webauthn_credentials WHERE user_id = $1', [id]);
    await client.query('DELETE FROM webauthn_challenges WHERE user_id = $1', [id]);

    await client.query('COMMIT');
    return { username: existing.username };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface AdminStats {
  users: { total: number; active: number; suspended: number; banned: number; deleted: number; admins: number };
  signups: { last24h: number; last7d: number };
  activity: { activeSessions: number; messages24h: number; questsCreated24h: number; questsCompleted24h: number };
  content: { npcs: number; quests: number; chatMessages: number };
}

export async function getStats(): Promise<AdminStats> {
  const { rows } = await pool.query<Record<string, string>>(`
    SELECT
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL) AS users_total,
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL AND status = 'active') AS users_active,
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL AND status = 'suspended') AS users_suspended,
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL AND status = 'banned') AS users_banned,
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NOT NULL) AS users_deleted,
      (SELECT COUNT(*)::text FROM users WHERE deleted_at IS NULL AND role = 'admin') AS users_admins,
      (SELECT COUNT(*)::text FROM users WHERE created_at > NOW() - interval '24 hours') AS signups_24h,
      (SELECT COUNT(*)::text FROM users WHERE created_at > NOW() - interval '7 days') AS signups_7d,
      (SELECT COUNT(*)::text FROM refresh_tokens WHERE expires_at > NOW()) AS active_sessions,
      (SELECT COUNT(*)::text FROM chat_messages WHERE created_at > NOW() - interval '24 hours') AS messages_24h,
      (SELECT COUNT(*)::text FROM quests WHERE created_at > NOW() - interval '24 hours') AS quests_24h,
      (SELECT COUNT(*)::text FROM quests WHERE completed_at > NOW() - interval '24 hours') AS quests_done_24h,
      (SELECT COUNT(*)::text FROM npcs) AS npcs_total,
      (SELECT COUNT(*)::text FROM quests) AS quests_total,
      (SELECT COUNT(*)::text FROM chat_messages) AS messages_total
  `);

  const r = rows[0] ?? {};
  const n = (k: string) => Number(r[k] ?? 0);

  return {
    users: {
      total: n('users_total'),
      active: n('users_active'),
      suspended: n('users_suspended'),
      banned: n('users_banned'),
      deleted: n('users_deleted'),
      admins: n('users_admins'),
    },
    signups: { last24h: n('signups_24h'), last7d: n('signups_7d') },
    activity: {
      activeSessions: n('active_sessions'),
      messages24h: n('messages_24h'),
      questsCreated24h: n('quests_24h'),
      questsCompleted24h: n('quests_done_24h'),
    },
    content: { npcs: n('npcs_total'), quests: n('quests_total'), chatMessages: n('messages_total') },
  };
}

export interface ActivityPoint {
  day: string;
  signups: number;
  messages: number;
  quests: number;
}

export async function getActivitySeries(days: number): Promise<ActivityPoint[]> {
  const { rows } = await pool.query<{ day: string; signups: string; messages: string; quests: string }>(
    `WITH span AS (
       SELECT generate_series(
         date_trunc('day', NOW()) - (($1::int - 1) * interval '1 day'),
         date_trunc('day', NOW()),
         interval '1 day'
       ) AS day
     )
     SELECT to_char(s.day, 'YYYY-MM-DD') AS day,
            (SELECT COUNT(*)::text FROM users u
              WHERE u.created_at >= s.day AND u.created_at < s.day + interval '1 day') AS signups,
            (SELECT COUNT(*)::text FROM chat_messages m
              WHERE m.created_at >= s.day AND m.created_at < s.day + interval '1 day') AS messages,
            (SELECT COUNT(*)::text FROM quests q
              WHERE q.created_at >= s.day AND q.created_at < s.day + interval '1 day') AS quests
       FROM span s
      ORDER BY s.day`,
    [days],
  );

  return rows.map((row) => ({
    day: row.day,
    signups: Number(row.signups),
    messages: Number(row.messages),
    quests: Number(row.quests),
  }));
}

export interface NpcRow {
  id: string;
  name: string;
  voice_id: string | null;
  llm_model: string | null;
  tts_model: string | null;
  updated_at: Date;
  message_count: number;
}

export async function listNpcs(): Promise<NpcRow[]> {
  const { rows } = await pool.query<Omit<NpcRow, 'message_count'> & { message_count: string }>(
    `SELECT n.id, n.name, n.voice_id, n.llm_model, n.tts_model, n.updated_at,
            (SELECT COUNT(*)::text FROM chat_messages c WHERE c.npc_id = n.id) AS message_count
       FROM npcs n
      ORDER BY n.id`,
  );

  return rows.map((row) => ({ ...row, message_count: Number(row.message_count) }));
}
