import { Router, Request, Response } from 'express';
import QRCode from 'qrcode';
import { requireUser } from '../middleware/requireUser.js';
import { rateLimit, byIp } from '../middleware/rateLimit.js';
import { issueSession } from '../services/sessions.js';
import { getUserById, verifyPassword } from '../services/user.js';
import {
  MFA_CHALLENGE_MAX_ATTEMPTS,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  consumeMfaChallenge,
  disableTotp,
  failMfaChallenge,
  getMfaState,
  loadMfaChallenge,
  regenerateBackupCodes,
  verifySecondFactor,
} from '../services/mfa.js';

const router = Router();

/**
 * Le challenge porte déjà son propre quota de cinq essais ; ce compteur-ci vise
 * l'autre angle, celui d'une source qui enchaînerait les challenges pour
 * balayer l'espace des codes à six chiffres.
 */
const verifyLimiter = rateLimit({
  windowMs: 5 * 60_000,
  max: 20,
  key: byIp('mfa-verify'),
  message: 'Too many verification attempts, try again later',
});

// ------------------------------------------------------------- deuxième temps

/**
 * Échange le `mfaToken` rendu par `/login` contre une vraie session.
 *
 * Route non authentifiée par construction : l'appelant n'a justement pas encore
 * de jeton d'accès. Ce qui l'autorise, c'est la détention du `mfaToken` — dont
 * seul le SHA-256 est en base — et un second facteur valide.
 */
router.post('/mfa/verify', verifyLimiter, async (req: Request, res: Response) => {
  const { mfaToken, code } = req.body ?? {};

  if (typeof mfaToken !== 'string' || typeof code !== 'string' || code.trim().length === 0) {
    res.status(400).json({ error: 'Missing required fields: mfaToken, code' });
    return;
  }

  const challenge = await loadMfaChallenge(mfaToken);
  if (!challenge) {
    res.status(401).json({ error: 'Invalid or expired MFA token' });
    return;
  }

  const method = await verifySecondFactor(challenge.userId, code.trim());

  if (!method) {
    const { attemptsLeft } = await failMfaChallenge(mfaToken);
    res.status(401).json({
      error: 'Invalid verification code',
      attemptsLeft,
      maxAttempts: MFA_CHALLENGE_MAX_ATTEMPTS,
    });
    return;
  }

  // Consommé avant d'émettre : même en cas d'erreur ensuite, le jeton
  // intermédiaire n'est pas rejouable.
  await consumeMfaChallenge(mfaToken);

  try {
    const user = await getUserById(challenge.userId);
    const tokens = await issueSession(user);
    res.json({ user, ...tokens, method });
  } catch {
    // Le compte a été sanctionné entre les deux temps de la connexion.
    res.status(403).json({ error: 'Account is not usable' });
  }
});

// ------------------------------------------------------------------ réglages

router.get('/mfa/status', requireUser, async (req: Request, res: Response) => {
  res.json(await getMfaState(req.authUser!.id));
});

/**
 * Premier temps de l'enrôlement : on rend le seed et son QR code, sans rien
 * activer. Tant que `/mfa/totp/activate` n'a pas reçu un code valide, la
 * connexion reste inchangée — sinon un enrôlement abandonné en cours de route
 * fermerait le compte à son propriétaire.
 */
router.post('/mfa/totp/setup', requireUser, async (req: Request, res: Response) => {
  const user = req.authUser!;

  try {
    const enrollment = await beginTotpEnrollment(user.id, user.email);
    const qrCodeDataUrl = await QRCode.toDataURL(enrollment.otpauthUri, { margin: 1, width: 240 });

    res.json({
      secret: enrollment.secret,
      otpauthUri: enrollment.otpauthUri,
      qrCodeDataUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to start TOTP enrollment';
    if (message === 'TOTP already enabled') {
      res.status(409).json({ error: message });
      return;
    }
    console.error('[mfa] setup failed', err);
    res.status(500).json({ error: 'Failed to start TOTP enrollment' });
  }
});

/** Second temps : le code prouve que l'application lit bien le même seed. */
router.post('/mfa/totp/activate', requireUser, async (req: Request, res: Response) => {
  const { code } = req.body ?? {};

  if (typeof code !== 'string' || code.trim().length === 0) {
    res.status(400).json({ error: 'Missing required field: code' });
    return;
  }

  try {
    const backupCodes = await confirmTotpEnrollment(req.authUser!.id, code.trim());
    // Les codes ne sont lisibles qu'ici : la base n'en garde que le condensat.
    res.json({ enabled: true, backupCodes });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to activate TOTP';
    if (message === 'Invalid code') {
      res.status(401).json({ error: message });
      return;
    }
    if (message === 'TOTP already enabled' || message === 'No TOTP enrollment in progress') {
      res.status(409).json({ error: message });
      return;
    }
    console.error('[mfa] activate failed', err);
    res.status(500).json({ error: 'Failed to activate TOTP' });
  }
});

/**
 * Couper le second facteur, comme refaire les codes de secours, demande le mot
 * de passe : ce sont les deux gestes qui abaissent la sécurité du compte, et un
 * jeton d'accès volé ne doit pas y donner droit.
 */
router.post('/mfa/totp/disable', requireUser, async (req: Request, res: Response) => {
  const { password } = req.body ?? {};

  if (typeof password !== 'string' || password.length === 0) {
    res.status(400).json({ error: 'Missing required field: password' });
    return;
  }

  if (!(await verifyPassword(req.authUser!.id, password))) {
    res.status(401).json({ error: 'Invalid password' });
    return;
  }

  await disableTotp(req.authUser!.id);
  res.json({ enabled: false });
});

router.post('/mfa/backup-codes', requireUser, async (req: Request, res: Response) => {
  const { password } = req.body ?? {};

  if (typeof password !== 'string' || password.length === 0) {
    res.status(400).json({ error: 'Missing required field: password' });
    return;
  }

  if (!(await verifyPassword(req.authUser!.id, password))) {
    res.status(401).json({ error: 'Invalid password' });
    return;
  }

  const state = await getMfaState(req.authUser!.id);
  if (!state.totpEnabled) {
    res.status(409).json({ error: 'TOTP is not enabled' });
    return;
  }

  res.json({ backupCodes: await regenerateBackupCodes(req.authUser!.id) });
});

export default router;
