import { Router, Request, Response } from 'express';
import { authenticateUser, AccountBlockedError } from '../services/user.js';
import { issueSession } from '../services/sessions.js';
import { createMfaChallenge, getMfaState } from '../services/mfa.js';
import { rateLimit, byIp, byIpAndField } from '../middleware/rateLimit.js';

const router = Router();

/**
 * Deux compteurs superposés : l'un vise l'acharnement sur un compte précis,
 * l'autre le balayage d'un même mot de passe sur beaucoup de comptes depuis une
 * seule source. Voir middleware/rateLimit.ts pour le raisonnement.
 */
const perAccount = rateLimit({
  windowMs: 5 * 60_000,
  max: 10,
  key: byIpAndField('login', 'username'),
  message: 'Too many login attempts for this account, try again later',
});

const perSource = rateLimit({
  windowMs: 5 * 60_000,
  max: 30,
  key: byIp('login'),
  message: 'Too many login attempts, try again later',
});

router.post('/login', perSource, perAccount, async (req: Request, res: Response) => {
  const { username, password } = req.body;

  if (!username || !password) {
    res.status(400).json({ error: 'Missing required fields: username, password' });
    return;
  }

  try {
    const user = await authenticateUser(username, password);

    /**
     * Second facteur actif : le mot de passe ne suffit plus, on ne rend aucun
     * jeton ici. Le `mfaToken` ne vaut que pour finir cette connexion-là, il
     * expire en cinq minutes et ne survit pas à cinq erreurs.
     *
     * Seul un TOTP confirmé déclenche ce deuxième temps. Une passkey n'est pas
     * un second facteur du mot de passe : c'est un chemin de connexion distinct,
     * qui se passe du mot de passe au lieu de s'y ajouter.
     */
    const state = await getMfaState(user.id);
    if (state.totpEnabled) {
      const challenge = await createMfaChallenge(user.id);
      res.json({
        mfaRequired: true,
        mfaToken: challenge.token,
        expiresIn: challenge.expiresIn,
        methods: state.backupCodesRemaining > 0 ? ['totp', 'backup_code'] : ['totp'],
      });
      return;
    }

    const tokens = await issueSession(user);
    res.json({ user, ...tokens });
  } catch (err) {
    if (err instanceof AccountBlockedError) {
      res.status(403).json({
        error: err.message,
        status: err.status,
        suspendedUntil: err.until?.toISOString() ?? null,
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Login failed';
    if (message === 'Invalid credentials') {
      res.status(401).json({ error: message });
      return;
    }
    res.status(500).json({ error: message });
  }
});

export default router;
