import { Request, Response, NextFunction } from 'express';
import { verifyToken, AccessTokenPayload } from '../services/jwt.js';
import pool from '../services/db.js';

export interface AdminActor {
  id: string;
  username: string;
  role: string;
}

/**
 * Code rendu avec le 403 quand un admin n'a pas de facteur fort. La console le
 * compare pour distinguer « ce compte n'est pas admin » de « ce compte est
 * admin mais doit d'abord s'équiper » — deux refus qui n'appellent pas du tout
 * le même écran.
 */
export const ADMIN_MFA_ERROR_CODE = 'admin_mfa_required';

/**
 * Interrupteur de secours. L'exigence est active par défaut ; la passer à
 * `false` la lève sans redéploiement de code, pour le jour où plus aucun
 * administrateur ne peut s'enrôler — site en panne, par exemple.
 *
 * Lu une seule fois au chargement : c'est une décision d'exploitation, pas un
 * réglage qu'on veut voir changer en cours de vie du processus.
 */
export const ADMIN_MFA_REQUIRED = !['false', '0', 'no'].includes(
  (process.env.ADMIN_MFA_REQUIRED ?? 'true').trim().toLowerCase(),
);

if (!ADMIN_MFA_REQUIRED) {
  console.warn(
    "[requireAdmin] ADMIN_MFA_REQUIRED=false : la console d'administration " +
      "s'ouvre avec un simple mot de passe. À ne laisser que le temps de rétablir la situation.",
  );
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

  const { rows } = await pool.query<{
    id: string;
    username: string;
    role: string;
    status: string;
    deleted_at: Date | null;
    strong_factors: string;
  }>(
    `SELECT u.id, u.username, u.role, u.status, u.deleted_at,
            ( (SELECT COUNT(*) FROM user_mfa m
                WHERE m.user_id = u.id AND m.totp_confirmed_at IS NOT NULL)
            + (SELECT COUNT(*) FROM webauthn_credentials w WHERE w.user_id = u.id)
            )::text AS strong_factors
       FROM users u WHERE u.id = $1`,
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

  /**
   * Un compte d'administration sans facteur fort n'ouvre plus la console.
   *
   * Ce sont ces comptes qui bannissent, réinitialisent des mots de passe et
   * lisent les échanges des joueurs : le mot de passe seul n'y suffit plus.
   * Une passkey compte autant qu'un TOTP — elle prouve déjà possession et
   * vérification locale.
   *
   * Le blocage porte sur /admin/*, jamais sur la connexion : un admin doit
   * pouvoir se connecter au site pour aller justement enrôler son facteur.
   * Personne n'est donc enfermé dehors, l'enrôlement est la porte de sortie.
   */
  if (ADMIN_MFA_REQUIRED && Number(actor.strong_factors) === 0) {
    res.status(403).json({
      error: 'Admin accounts must enable a second factor before using the console',
      code: ADMIN_MFA_ERROR_CODE,
    });
    return;
  }

  req.admin = { id: actor.id, username: actor.username, role: actor.role };
  next();
}
