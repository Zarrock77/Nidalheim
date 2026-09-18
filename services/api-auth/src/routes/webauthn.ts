import { Router, Request, Response } from 'express';
import { requireUser } from '../middleware/requireUser.js';
import { rateLimit, byIp } from '../middleware/rateLimit.js';
import { issueSession } from '../services/sessions.js';
import { getUserById, AccountBlockedError } from '../services/user.js';
import {
  deleteCredential,
  finishAuthentication,
  finishRegistration,
  listCredentials,
  renameCredential,
  startAuthentication,
  startRegistration,
  toSummary,
} from '../services/webauthn.js';

const router = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const loginLimiter = rateLimit({
  windowMs: 5 * 60_000,
  max: 40,
  key: byIp('webauthn-login'),
  message: 'Too many passkey attempts, try again later',
});

// ------------------------------------------------------------- enrôlement

router.post('/webauthn/register/options', requireUser, async (req: Request, res: Response) => {
  try {
    const { options, challengeId } = await startRegistration(req.authUser!);
    res.json({ options, challengeId });
  } catch (err) {
    console.error('[webauthn] register options failed', err);
    res.status(500).json({ error: 'Failed to start passkey registration' });
  }
});

router.post('/webauthn/register/verify', requireUser, async (req: Request, res: Response) => {
  const { challengeId, response, name } = req.body ?? {};

  if (typeof challengeId !== 'string' || typeof response !== 'object' || response === null) {
    res.status(400).json({ error: 'Missing required fields: challengeId, response' });
    return;
  }

  try {
    const credential = await finishRegistration(
      req.authUser!.id,
      challengeId,
      response,
      typeof name === 'string' ? name : 'Passkey',
    );
    res.status(201).json({ credential });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Passkey registration failed';
    console.warn('[webauthn] register verify rejected', message);
    res.status(400).json({ error: message });
  }
});

// --------------------------------------------------------- connexion

/**
 * Aucune authentification ici, et aucun identifiant demandé : le navigateur
 * propose les passkeys qu'il détient pour ce domaine. C'est aussi ce qui évite
 * de répondre à un visiteur anonyme si tel compte possède une passkey.
 */
router.post('/webauthn/login/options', loginLimiter, async (_req: Request, res: Response) => {
  try {
    const { options, challengeId } = await startAuthentication();
    res.json({ options, challengeId });
  } catch (err) {
    console.error('[webauthn] login options failed', err);
    res.status(500).json({ error: 'Failed to start passkey authentication' });
  }
});

/**
 * Une passkey vérifiée ouvre directement la session, sans réclamer le TOTP même
 * si le compte en a un.
 *
 * Ce n'est pas un contournement du second facteur : l'enrôlement impose
 * `userVerification: required`, donc l'assertion prouve à la fois la possession
 * de l'authentificateur et une vérification locale — biométrie ou code. Deux
 * facteurs, et de surcroît liés à l'origine, donc insensibles au hameçonnage
 * auquel un code à six chiffres reste exposé.
 */
router.post('/webauthn/login/verify', loginLimiter, async (req: Request, res: Response) => {
  const { challengeId, response } = req.body ?? {};

  if (typeof challengeId !== 'string' || typeof response !== 'object' || response === null) {
    res.status(400).json({ error: 'Missing required fields: challengeId, response' });
    return;
  }

  let userId: string;
  try {
    ({ userId } = await finishAuthentication(challengeId, response));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Passkey authentication failed';
    console.warn('[webauthn] login verify rejected', message);
    res.status(401).json({ error: 'Passkey authentication failed' });
    return;
  }

  try {
    const user = await getUserById(userId);
    const tokens = await issueSession(user);
    res.json({ user, ...tokens, method: 'passkey' });
  } catch (err) {
    if (err instanceof AccountBlockedError) {
      res.status(403).json({
        error: err.message,
        status: err.status,
        suspendedUntil: err.until?.toISOString() ?? null,
      });
      return;
    }
    res.status(401).json({ error: 'Passkey authentication failed' });
  }
});

// ------------------------------------------------------------------ gestion

router.get('/webauthn/credentials', requireUser, async (req: Request, res: Response) => {
  const rows = await listCredentials(req.authUser!.id);
  res.json({ credentials: rows.map(toSummary) });
});

router.patch('/webauthn/credentials/:id', requireUser, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const { name } = req.body ?? {};

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid credential id' });
    return;
  }
  if (typeof name !== 'string' || name.trim().length === 0) {
    res.status(400).json({ error: 'Missing required field: name' });
    return;
  }

  const credential = await renameCredential(req.authUser!.id, id, name);
  if (!credential) {
    res.status(404).json({ error: 'Passkey not found' });
    return;
  }

  res.json({ credential });
});

/**
 * Pas de garde-fou « dernière passkey » : le mot de passe reste un chemin de
 * connexion valide, retirer toutes ses passkeys n'enferme donc personne dehors.
 */
router.delete('/webauthn/credentials/:id', requireUser, async (req: Request, res: Response) => {
  const id = String(req.params.id);

  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid credential id' });
    return;
  }

  const deleted = await deleteCredential(req.authUser!.id, id);
  if (!deleted) {
    res.status(404).json({ error: 'Passkey not found' });
    return;
  }

  res.json({ deleted: true });
});

export default router;
