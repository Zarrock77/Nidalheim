import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { recordAudit, listAudit } from '../services/audit.js';
import {
  USER_ROLES,
  USER_STATUSES,
  type UserRole,
  type UserStatus,
  listUsers,
  getUserDetail,
  setUserRole,
  setUserStatus,
  revokeSessions,
  resetPassword,
  anonymizeUser,
  getStats,
  getActivitySeries,
  listNpcs,
} from '../services/admin.js';
import { clearAllFactors, getMfaState } from '../services/mfa.js';
import pool from '../services/db.js';

const router = Router();

router.use('/admin', requireAdmin);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseIntParam(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/** Refuse de retirer le dernier admin : sans ce garde-fou le dashboard devient inaccessible. */
async function isLastAdmin(userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND id <> $1",
    [userId],
  );
  return Number(rows[0]?.count ?? 0) === 0;
}

// ---------------------------------------------------------------- lecture

/**
 * Sentinelle de la console : la route la moins coûteuse qui passe par
 * `requireAdmin`. La console l'appelle en premier pour savoir si elle a le
 * droit d'afficher un tableau de bord, ou si elle doit réclamer un second
 * facteur — sans avoir à interpréter l'échec de chaque page.
 */
router.get('/admin/me', async (req: Request, res: Response) => {
  const actor = req.admin!;
  try {
    res.json({ ...actor, factors: await getMfaState(actor.id) });
  } catch (err) {
    console.error('[admin] me failed', err);
    res.status(500).json({ error: 'Failed to load current admin' });
  }
});

router.get('/admin/stats', async (_req: Request, res: Response) => {
  try {
    const [stats, series] = await Promise.all([getStats(), getActivitySeries(14)]);
    res.json({ ...stats, series });
  } catch (err) {
    console.error('[admin] stats failed', err);
    res.status(500).json({ error: 'Failed to load stats' });
  }
});

router.get('/admin/users', async (req: Request, res: Response) => {
  const limit = parseIntParam(req.query.limit, 25, 1, 100);
  const offset = parseIntParam(req.query.offset, 0, 0, 1_000_000);

  const status = typeof req.query.status === 'string' && USER_STATUSES.includes(req.query.status as UserStatus)
    ? req.query.status
    : undefined;
  const role = typeof req.query.role === 'string' && USER_ROLES.includes(req.query.role as UserRole)
    ? req.query.role
    : undefined;
  const search = typeof req.query.search === 'string' && req.query.search.trim().length > 0
    ? req.query.search.trim().slice(0, 100)
    : undefined;

  try {
    const result = await listUsers({
      search,
      status,
      role,
      includeDeleted: req.query.includeDeleted === 'true',
      limit,
      offset,
    });
    res.json({ ...result, limit, offset });
  } catch (err) {
    console.error('[admin] listUsers failed', err);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

router.get('/admin/users/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }

  try {
    const detail = await getUserDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json(detail);
  } catch (err) {
    console.error('[admin] getUserDetail failed', err);
    res.status(500).json({ error: 'Failed to load user' });
  }
});

router.get('/admin/npcs', async (_req: Request, res: Response) => {
  try {
    res.json({ npcs: await listNpcs() });
  } catch (err) {
    console.error('[admin] listNpcs failed', err);
    res.status(500).json({ error: 'Failed to list npcs' });
  }
});

router.get('/admin/audit', async (req: Request, res: Response) => {
  const limit = parseIntParam(req.query.limit, 50, 1, 200);
  const offset = parseIntParam(req.query.offset, 0, 0, 1_000_000);

  try {
    const result = await listAudit(limit, offset);
    res.json({ ...result, limit, offset });
  } catch (err) {
    console.error('[admin] listAudit failed', err);
    res.status(500).json({ error: 'Failed to load audit log' });
  }
});

// ------------------------------------------------------------- moderation

router.patch('/admin/users/:id/role', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);
  const { role } = req.body ?? {};

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  if (!USER_ROLES.includes(role)) {
    res.status(400).json({ error: `role must be one of ${USER_ROLES.join(', ')}` });
    return;
  }
  if (id === actor.id) {
    res.status(409).json({ error: 'Refusing to change your own role' });
    return;
  }
  if (role !== 'admin' && (await isLastAdmin(id))) {
    res.status(409).json({ error: 'Refusing to remove the last active admin' });
    return;
  }

  try {
    const user = await setUserRole(id, role);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    await recordAudit(req, actor, {
      action: 'user.role.set',
      targetType: 'user',
      targetId: id,
      targetLabel: user.username,
      metadata: { role },
    });

    res.json({ user });
  } catch (err) {
    console.error('[admin] setUserRole failed', err);
    res.status(500).json({ error: 'Failed to update role' });
  }
});

router.patch('/admin/users/:id/status', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);
  const { status, reason, suspendedUntil } = req.body ?? {};

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  if (!USER_STATUSES.includes(status)) {
    res.status(400).json({ error: `status must be one of ${USER_STATUSES.join(', ')}` });
    return;
  }
  if (id === actor.id) {
    res.status(409).json({ error: 'Refusing to change your own status' });
    return;
  }
  if (status !== 'active' && (await isLastAdmin(id))) {
    res.status(409).json({ error: 'Refusing to sanction the last active admin' });
    return;
  }

  let until: Date | null = null;
  if (status === 'suspended' && suspendedUntil) {
    const parsed = new Date(String(suspendedUntil));
    if (Number.isNaN(parsed.getTime())) {
      res.status(400).json({ error: 'suspendedUntil must be an ISO date' });
      return;
    }
    if (parsed.getTime() <= Date.now()) {
      res.status(400).json({ error: 'suspendedUntil must be in the future' });
      return;
    }
    until = parsed;
  }

  const trimmedReason = typeof reason === 'string' && reason.trim().length > 0
    ? reason.trim().slice(0, 500)
    : null;

  try {
    const user = await setUserStatus(id, status as UserStatus, trimmedReason, until, actor.id);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    await recordAudit(req, actor, {
      action: `user.status.${status}`,
      targetType: 'user',
      targetId: id,
      targetLabel: user.username,
      metadata: { status, reason: trimmedReason, suspendedUntil: until?.toISOString() ?? null },
    });

    res.json({ user });
  } catch (err) {
    console.error('[admin] setUserStatus failed', err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

router.post('/admin/users/:id/sessions/revoke', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }

  try {
    const revoked = await revokeSessions(id);

    await recordAudit(req, actor, {
      action: 'user.sessions.revoke',
      targetType: 'user',
      targetId: id,
      metadata: { revoked },
    });

    res.json({ revoked });
  } catch (err) {
    console.error('[admin] revokeSessions failed', err);
    res.status(500).json({ error: 'Failed to revoke sessions' });
  }
});

router.post('/admin/users/:id/password-reset', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  if (id === actor.id) {
    res.status(409).json({ error: 'Use the normal password flow for your own account' });
    return;
  }

  try {
    const temporaryPassword = await resetPassword(id);
    if (!temporaryPassword) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Le mot de passe temporaire n'entre jamais dans l'audit.
    await recordAudit(req, actor, {
      action: 'user.password.reset',
      targetType: 'user',
      targetId: id,
    });

    res.json({ temporaryPassword });
  } catch (err) {
    console.error('[admin] resetPassword failed', err);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

/**
 * Retire les facteurs forts d'un compte : TOTP, codes de secours, passkeys.
 *
 * Le cas d'usage est le joueur qui a perdu son téléphone et épuisé ses codes de
 * secours — sans cette porte, son compte serait définitivement clos. C'est donc
 * aussi, par construction, la manœuvre qui abaisse le plus la sécurité d'un
 * compte depuis la console : d'où le refus de l'exercer sur soi-même (un admin
 * passe par `/mfa/totp/disable`, qui redemande son mot de passe), la coupure
 * des sessions dans la foulée si le compte était compromis, et la trace en
 * journal.
 */
router.delete('/admin/users/:id/mfa', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  if (id === actor.id) {
    res.status(409).json({ error: 'Use the normal MFA flow for your own account' });
    return;
  }

  try {
    const { rows } = await pool.query<{ username: string }>('SELECT username FROM users WHERE id = $1', [id]);
    const target = rows[0];
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const removed = await clearAllFactors(id);
    const revoked = await revokeSessions(id);

    await recordAudit(req, actor, {
      action: 'user.mfa.revoke',
      targetType: 'user',
      targetId: id,
      targetLabel: target.username,
      metadata: { totp: removed.totp, passkeys: removed.passkeys, sessionsRevoked: revoked },
    });

    res.json({ ...removed, sessionsRevoked: revoked });
  } catch (err) {
    console.error('[admin] clearAllFactors failed', err);
    res.status(500).json({ error: 'Failed to revoke authentication factors' });
  }
});

router.delete('/admin/users/:id', async (req: Request, res: Response) => {
  const actor = req.admin!;
  const id = String(req.params.id);

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid user id' });
    return;
  }
  if (id === actor.id) {
    res.status(409).json({ error: 'Refusing to delete your own account' });
    return;
  }
  if (await isLastAdmin(id)) {
    res.status(409).json({ error: 'Refusing to delete the last active admin' });
    return;
  }

  try {
    const deleted = await anonymizeUser(id);
    if (!deleted) {
      res.status(404).json({ error: 'User not found or already deleted' });
      return;
    }

    await recordAudit(req, actor, {
      action: 'user.delete',
      targetType: 'user',
      targetId: id,
      targetLabel: deleted.username,
      metadata: { mode: 'anonymized' },
    });

    res.json({ deleted: true });
  } catch (err) {
    console.error('[admin] anonymizeUser failed', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

export default router;
