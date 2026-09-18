import { Request } from 'express';

/**
 * IP du client réel.
 *
 * Le service tourne derrière nginx, lui-même parfois derrière Cloudflare : sans
 * cette lecture, tout viendrait de l'IP du conteneur. La première entrée de
 * `X-Forwarded-For` est celle que nginx a écrite en tête de chaîne.
 *
 * C'est une donnée d'observation — journal d'audit, compteurs de limitation —
 * jamais un contrôle d'accès : l'en-tête est falsifiable par quiconque atteint
 * le service sans passer par le proxy.
 */
export function clientIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]!.trim().slice(0, 45);
  }

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.length > 0) {
    return realIp.trim().slice(0, 45);
  }

  return req.ip?.slice(0, 45) ?? null;
}
