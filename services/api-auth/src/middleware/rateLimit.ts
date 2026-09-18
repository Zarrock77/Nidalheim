import { Request, Response, NextFunction, RequestHandler } from 'express';
import { clientIp } from '../services/requestIp.js';

/**
 * Limitation de débit en mémoire de processus.
 *
 * Volontairement pas en base : un compteur qui écrit à chaque tentative
 * transformerait une attaque par force brute en charge PostgreSQL, ce qui est
 * exactement ce qu'on cherche à éviter. La contrepartie est qu'un redémarrage
 * remet les compteurs à zéro et que plusieurs instances ne les partagent pas —
 * acceptable ici, api-auth tourne en un seul processus. Le jour où il passe en
 * plusieurs répliques, ce module est le point à remplacer (Redis, ou la
 * limitation de nginx en amont).
 *
 * Les défenses qui, elles, ne dépendent pas de la mémoire du processus :
 * bcrypt sur les mots de passe, le quota d'essais porté par chaque challenge
 * MFA, et l'usage unique des codes de secours.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Sans balayage la map grossirait indéfiniment sous une attaque distribuée.
const SWEEP_INTERVAL_MS = 60_000;
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, SWEEP_INTERVAL_MS);
// Ne doit pas retenir le processus au moment de s'arrêter (ni les tests Jest).
sweeper.unref?.();

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Discriminant du compteur. Retourner `null` désactive la limite pour cette requête. */
  key: (req: Request) => string | null;
  message?: string;
}

export function rateLimit(options: RateLimitOptions): RequestHandler {
  const { windowMs, max, key, message = 'Too many attempts, slow down' } = options;

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const discriminant = key(req);
    if (discriminant === null) {
      next();
      return;
    }

    const now = Date.now();
    const bucket = buckets.get(discriminant);

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(discriminant, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: message, retryAfter });
      return;
    }

    next();
  };
}

/** Compteur par IP, préfixé pour que deux routes ne partagent pas le même seau. */
export function byIp(scope: string): (req: Request) => string | null {
  return (req) => `${scope}:ip:${clientIp(req) ?? 'unknown'}`;
}

/**
 * Compteur par (IP, identifiant visé).
 *
 * Compter sur le seul identifiant laisserait n'importe qui verrouiller le
 * compte d'un tiers en se trompant exprès ; compter sur la seule IP laisse
 * passer le balayage d'un mot de passe commun sur beaucoup de comptes. Les deux
 * ensemble ferment le cas courant sans offrir l'arme du déni de service.
 */
export function byIpAndField(scope: string, field: string): (req: Request) => string | null {
  return (req) => {
    const value = typeof req.body?.[field] === 'string' ? req.body[field].toLowerCase().slice(0, 120) : 'none';
    return `${scope}:ip+field:${clientIp(req) ?? 'unknown'}:${value}`;
  };
}

/** Réinitialise tous les compteurs — réservé aux tests. */
export function resetRateLimits(): void {
  buckets.clear();
}
