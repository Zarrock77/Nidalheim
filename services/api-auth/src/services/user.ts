import bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import pool from './db.js';

const BCRYPT_ROUNDS = 12;

export interface User {
  id: string;
  username: string;
  email: string;
  role: string;
}

interface UserRow {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  role: string;
  status: string;
  suspended_until: Date | null;
  deleted_at: Date | null;
}

/** Levée quand le compte existe mais que la modération en interdit l'usage. */
export class AccountBlockedError extends Error {
  constructor(public readonly status: string, public readonly until: Date | null) {
    super(status === 'suspended' ? 'Account suspended' : 'Account banned');
    this.name = 'AccountBlockedError';
  }
}

export async function createUser(
  username: string,
  email: string,
  password: string
): Promise<User> {
  const { rows: existing } = await pool.query(
    'SELECT id FROM users WHERE username = $1 OR email = $2',
    [username, email]
  );

  if (existing.length > 0) {
    throw new Error('Username or email already exists');
  }

  const id = uuidv4();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  await pool.query(
    'INSERT INTO users (id, username, email, password_hash) VALUES ($1, $2, $3, $4)',
    [id, username, email, passwordHash]
  );

  await pool.query(
    'INSERT INTO player_profiles (user_id) VALUES ($1)',
    [id]
  );

  return { id, username, email, role: 'player' };
}

/**
 * Vérifie qu'un compte peut ouvrir ou prolonger une session. Une suspension
 * dont l'échéance est passée se lève d'elle-même — sans ça il faudrait une
 * tâche planifiée juste pour rendre la main aux joueurs.
 */
async function assertUsable(row: Pick<UserRow, 'id' | 'status' | 'suspended_until' | 'deleted_at'>): Promise<void> {
  if (row.deleted_at) {
    throw new Error('Invalid credentials');
  }

  if (row.status === 'suspended' && row.suspended_until && row.suspended_until.getTime() <= Date.now()) {
    await pool.query(
      "UPDATE users SET status = 'active', suspended_until = NULL, status_changed_at = NOW() WHERE id = $1",
      [row.id],
    );
    return;
  }

  if (row.status !== 'active') {
    throw new AccountBlockedError(row.status, row.suspended_until);
  }
}

export async function authenticateUser(
  username: string,
  password: string
): Promise<User> {
  const { rows } = await pool.query<UserRow>(
    `SELECT id, username, email, password_hash, role, status, suspended_until, deleted_at
       FROM users WHERE username = $1 OR email = $1`,
    [username]
  );

  const user = rows[0];
  if (!user) {
    throw new Error('Invalid credentials');
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    throw new Error('Invalid credentials');
  }

  await assertUsable(user);

  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  return { id: user.id, username: user.username, email: user.email, role: user.role };
}

/**
 * Revérifie le mot de passe d'un compte déjà authentifié.
 *
 * Sert de confirmation avant un geste qui affaiblit la sécurité du compte :
 * couper le TOTP, refaire les codes de secours. Un jeton d'accès volé ne doit
 * pas suffire à démonter les défenses qu'il contourne déjà.
 *
 * Ne touche pas `last_login_at` : ce n'est pas une connexion.
 */
export async function verifyPassword(id: string, password: string): Promise<boolean> {
  const { rows } = await pool.query<Pick<UserRow, 'password_hash'>>(
    'SELECT password_hash FROM users WHERE id = $1 AND deleted_at IS NULL',
    [id]
  );

  const hash = rows[0]?.password_hash;
  if (!hash) return false;

  return bcrypt.compare(password, hash);
}

export async function getUserById(id: string): Promise<User> {
  const { rows } = await pool.query<UserRow>(
    `SELECT id, username, email, role, status, suspended_until, deleted_at
       FROM users WHERE id = $1`,
    [id]
  );

  const user = rows[0];
  if (!user) {
    throw new Error('User not found');
  }

  await assertUsable(user);

  return { id: user.id, username: user.username, email: user.email, role: user.role };
}
