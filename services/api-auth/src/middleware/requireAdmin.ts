import { Request, Response, NextFunction } from 'express';
import { verifyToken, AccessTokenPayload } from '../services/jwt.js';
import pool from '../services/db.js';

export interface AdminActor {
  id: string;
  username: string;
  role: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      admin?: AdminActor;
    }
  }
}

/**
 * Garde des routes /admin/*.
 *
 * Le rôle porté par l'access token n'est pas une source de vérité suffisante :
 * il est figé pour 15 minutes, donc un admin rétrogradé garderait ses droits
 * jusqu'à expiration. On relit donc role/status en base à chaque requête.
 */
export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;

  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  let payload: AccessTokenPayload;
  try {
    payload = verifyToken<AccessTokenPayload>(header.slice(7));
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  const { rows } = await pool.query<{ id: string; username: string; role: string; status: string; deleted_at: Date | null }>(
    'SELECT id, username, role, status, deleted_at FROM users WHERE id = $1',
    [payload.sub],
  );

  const actor = rows[0];
  if (!actor || actor.deleted_at || actor.status !== 'active') {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  if (actor.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  req.admin = { id: actor.id, username: actor.username, role: actor.role };
  next();
}
