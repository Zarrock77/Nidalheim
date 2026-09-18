import { Request, Response, NextFunction } from 'express';
import { verifyToken, AccessTokenPayload } from '../services/jwt.js';
import { getUserById, AccountBlockedError, type User } from '../services/user.js';

/**
 * Garde des routes qui agissent sur le compte de l'appelant (facteurs
 * d'authentification, passkeys).
 *
 * Comme `requireAdmin`, on relit le compte en base plutôt que de se fier au
 * seul JWT : celui-ci est figé quinze minutes, et un compte banni entre-temps
 * ne doit pas pouvoir continuer à manipuler ses moyens de connexion.
 */

/**
 * Ces deux chaînes sont interprétées par le client web pour déclencher son
 * renouvellement transparent (services/site/src/lib/auth/AuthContext.tsx) et
 * par `routes/device.ts`. Les reformuler casse le rafraîchissement silencieux.
 */
export const ERR_MISSING_AUTH = 'Missing or invalid Authorization header';
export const ERR_INVALID_TOKEN = 'Invalid or expired access token';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: User;
    }
  }
}

/** Extrait le sujet d'un jeton porteur, sans toucher à la base. */
export function bearerSubject(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  try {
    return verifyToken<AccessTokenPayload>(header.slice(7).trim()).sub;
  } catch {
    return null;
  }
}

export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.toLowerCase().startsWith('bearer ')) {
    res.status(401).json({ error: ERR_MISSING_AUTH });
    return;
  }

  let subject: string;
  try {
    subject = verifyToken<AccessTokenPayload>(header.slice(7).trim()).sub;
  } catch {
    res.status(401).json({ error: ERR_INVALID_TOKEN });
    return;
  }

  try {
    req.authUser = await getUserById(subject);
    next();
  } catch (err) {
    if (err instanceof AccountBlockedError) {
      res.status(403).json({ error: err.message, status: err.status });
      return;
    }
    res.status(401).json({ error: ERR_INVALID_TOKEN });
  }
}
