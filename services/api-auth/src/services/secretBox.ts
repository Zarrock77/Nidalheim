import crypto from 'node:crypto';

/**
 * Chiffrement symétrique des secrets stockés en base — aujourd'hui les seeds
 * TOTP.
 *
 * Un seed TOTP n'est pas un mot de passe : on doit pouvoir le relire pour
 * recalculer le code, donc bcrypt ne s'applique pas. Le laisser en clair
 * signifierait qu'une simple lecture de la base (dump, sauvegarde qui fuite,
 * injection SQL en lecture) suffit à générer des codes valides indéfiniment.
 * AES-256-GCM coupe ce lien : il faut aussi la clé, qui vit dans
 * l'environnement du service et pas dans PostgreSQL.
 */

const ALGO = 'aes-256-gcm';
const IV_LEN = 12; // 96 bits, la taille recommandée pour GCM
const PREFIX = 'v1';

let cachedKey: Buffer | null = null;

/**
 * La clé vient de `MFA_ENCRYPTION_KEY` (32 octets en hex ou base64).
 *
 * À défaut on la dérive de `JWT_SECRET` par HKDF-SHA256 : ça garde le service
 * démarrable sans nouvelle variable d'environnement, au prix d'un couplage à
 * connaître — faire tourner `JWT_SECRET` rend alors les seeds TOTP illisibles
 * et force chaque joueur à ré-enrôler son authentificateur. En production,
 * renseigner `MFA_ENCRYPTION_KEY` (voir infra/.env.example).
 */
function loadKey(): Buffer {
  if (cachedKey) return cachedKey;

  const raw = process.env.MFA_ENCRYPTION_KEY?.trim();
  if (raw) {
    let key: Buffer;
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      key = Buffer.from(raw, 'hex');
    } else {
      key = Buffer.from(raw, 'base64');
    }
    if (key.length !== 32) {
      throw new Error('MFA_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or base64)');
    }
    cachedKey = key;
    return key;
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new Error('MFA_ENCRYPTION_KEY or JWT_SECRET is required to encrypt MFA secrets');
  }

  console.warn(
    '[secretBox] MFA_ENCRYPTION_KEY absent : clé dérivée de JWT_SECRET. ' +
      'Une rotation de JWT_SECRET invalidera tous les seeds TOTP enrôlés.',
  );

  cachedKey = Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(jwtSecret, 'utf8'), Buffer.alloc(0), Buffer.from('nidalheim-mfa-v1'), 32),
  );
  return cachedKey;
}

/** Sérialisé `v1.<iv>.<tag>.<ciphertext>`, chaque partie en base64url. */
export function seal(plaintext: string): string {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, loadKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [PREFIX, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

/** Lève si la clé a changé ou si le stockage a été altéré (GCM authentifie). */
export function open(sealed: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error('Malformed sealed value');
  }

  const [, ivB64, tagB64, ctB64] = parts;
  const decipher = crypto.createDecipheriv(ALGO, loadKey(), Buffer.from(ivB64!, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64url'));

  return Buffer.concat([decipher.update(Buffer.from(ctB64!, 'base64url')), decipher.final()]).toString('utf8');
}

/** Réinitialise le cache de clé — utilisé par les tests. */
export function resetKeyCache(): void {
  cachedKey = null;
}
