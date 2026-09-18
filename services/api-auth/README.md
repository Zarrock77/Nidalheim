# api-auth

Service d'authentification REST du projet Nidalheim : mot de passe, passkeys,
double authentification, et le Device Authorization Grant par lequel le client
UE5 obtient sa session.

## Stack

- **Express 5.1** — framework HTTP
- **jsonwebtoken** — JWT **HS256**, secret partagé avec `api-game`
- **bcrypt** — hachage des mots de passe (12 tours)
- **@simplewebauthn/server** — vérification des assertions WebAuthn
- **pg** — driver PostgreSQL ; l'état éphémère y vit aussi, Redis a été retiré
- **TypeScript** + **tsx**

## Endpoints

### Connexion

| Méthode | Route | Description |
|---------|-------|-------------|
| `POST` | `/register` | Inscription (username, email, password) |
| `POST` | `/login` | Mot de passe. Rend les jetons, **ou** un challenge si un second facteur est actif |
| `POST` | `/mfa/verify` | Deuxième temps : `mfaToken` + code TOTP ou code de secours → jetons |
| `POST` | `/webauthn/login/options` | Challenge d'assertion, sans authentification ni identifiant |
| `POST` | `/webauthn/login/verify` | Assertion vérifiée → jetons, sans mot de passe |
| `POST` | `/refresh` | Renouveler l'access token (rotation du refresh) |
| `POST` | `/logout` | Invalide le refresh token |
| `GET` | `/health` | Sonde ; `503` si la base est injoignable |

### Facteurs du compte (Bearer)

| Méthode | Route | Description |
|---------|-------|-------------|
| `GET` | `/mfa/status` | TOTP actif ?, codes de secours restants, nombre de passkeys |
| `POST` | `/mfa/totp/setup` | Génère un seed + son QR code. **N'active rien** |
| `POST` | `/mfa/totp/activate` | Confirme avec un code, rend les 10 codes de secours |
| `POST` | `/mfa/totp/disable` | Coupe le TOTP — **exige le mot de passe** |
| `POST` | `/mfa/backup-codes` | Régénère le jeu complet — **exige le mot de passe** |
| `POST` | `/webauthn/register/options` | Challenge d'enrôlement d'une passkey |
| `POST` | `/webauthn/register/verify` | Enregistre la passkey |
| `GET` | `/webauthn/credentials` | Liste les passkeys du compte |
| `PATCH` | `/webauthn/credentials/:id` | Renomme |
| `DELETE` | `/webauthn/credentials/:id` | Révoque |

### Device Authorization Grant (RFC 8628) — client UE5

`POST /device/authorize`, `/device/token` (sans auth), `/device/lookup`,
`/device/approve`, `/device/deny` (Bearer).

### Administration (`role: admin`, relu en base à chaque requête)

Lecture `/admin/{stats,users,users/:id,npcs,audit}` ; écritures
`/admin/users/:id/{role,status,sessions/revoke,password-reset,mfa}` et
`DELETE /admin/users/:id` (anonymisation RGPD). Toute écriture est journalisée
dans `admin_audit_log`.

## Le login en deux temps

`POST /login` ne rend plus systématiquement une session. Quand le compte a un
TOTP confirmé :

```jsonc
// 200 OK — ce n'est pas une session
{ "mfaRequired": true, "mfaToken": "…", "expiresIn": 300, "methods": ["totp", "backup_code"] }
```

Le `mfaToken` n'autorise rien : il désigne une connexion en cours. Seul son
SHA-256 est en base, il expire en cinq minutes et ne survit pas à cinq codes
erronés. `POST /mfa/verify` l'échange contre le couple de jetons habituel.

Les comptes sans second facteur ne voient aucun changement.

**Une passkey ne déclenche pas ce deuxième temps**, et ce n'est pas un oubli :
l'enrôlement impose `residentKey: required` et `userVerification: required`,
donc l'assertion prouve à la fois la possession de l'appareil et une
vérification locale — biométrie ou code. Deux facteurs, liés à l'origine, donc
insensibles au hameçonnage auquel un code à six chiffres reste exposé.

## Choix de conception

- **Le seed TOTP est chiffré** (AES-256-GCM, `services/secretBox.ts`) : on doit
  pouvoir le relire pour recalculer un code, donc bcrypt ne s'applique pas, et
  le laisser en clair ferait d'une lecture de la base une usine à codes valides.
- **Anti-rejeu TOTP** : le dernier pas de temps accepté est mémorisé
  (`user_mfa.last_totp_counter`), comme l'exige la RFC 6238 §5.2.
- **Les codes de secours sont en SHA-256**, pas en bcrypt : ~49 bits d'entropie
  les mettent hors de portée d'une attaque hors ligne, tandis que dix
  comparaisons bcrypt sur une route non authentifiée offriraient un levier de
  déni de service.
- **Limitation de débit en mémoire de processus** (`middleware/rateLimit.ts`) :
  compter en base transformerait une attaque en charge PostgreSQL. À remplacer
  le jour où le service tournera en plusieurs répliques.
- **Un compte `admin` sans facteur fort n'ouvre plus la console** : `requireAdmin`
  exige un TOTP confirmé ou une passkey, et répond sinon `403` avec
  `code: "admin_mfa_required"`. Le blocage porte sur `/admin/*`, jamais sur la
  connexion — sans quoi un admin non équipé ne pourrait plus aller s'enrôler.
  `ADMIN_MFA_REQUIRED=false` lève l'exigence en cas d'urgence.
- **Rien n'expire tout seul** depuis l'abandon de Redis : les lectures filtrent
  sur `expires_at`, et `index.ts` balaie les lignes périmées toutes les dix
  minutes.

## Lancer en dev

```bash
# Pré-requis : PostgreSQL en cours d'exécution, migrations appliquées
npm install
npm run dev
```

Le serveur démarre sur le port `3001`. Les variables sont lues depuis
`infra/.env` (voir `infra/.env.example`).

## Variables d'environnement

| Variable | Description | Défaut |
|----------|-------------|--------|
| `PORT` | Port du serveur | `3001` |
| `JWT_SECRET` | Secret HS256, **partagé avec api-game** | requis |
| `JWT_ACCESS_TOKEN_EXPIRY` | Durée de l'access token | `15m` |
| `JWT_REFRESH_TOKEN_EXPIRY` | Durée du refresh token | `7d` |
| `DATABASE_URL` | URL PostgreSQL | — |
| `CORS_ORIGINS` | Origines autorisées, séparées par des virgules | `https://www.nidalheim.com,http://localhost:3000` |
| `DEVICE_VERIFICATION_BASE_URL` | Base de la page d'approbation `/device` | déduit de `X-Forwarded-Host` |
| `MFA_ENCRYPTION_KEY` | 32 octets (hex ou base64) pour chiffrer les seeds TOTP | dérivé de `JWT_SECRET` |
| `MFA_ISSUER` | Nom affiché dans l'application d'authentification | `Nidalheim` |
| `ADMIN_MFA_REQUIRED` | Exige un facteur fort des comptes `admin` | `true` |
| `WEBAUTHN_RP_ID` | Domaine auquel les passkeys sont liées | déduit de la première origine |
| `WEBAUTHN_RP_NAME` | Nom présenté à l'authentificateur | `Nidalheim` |
| `WEBAUTHN_ORIGINS` | Origines autorisées à présenter une passkey | `CORS_ORIGINS` |

Deux valeurs sont **destructrices à changer** : `WEBAUTHN_RP_ID` invalide toutes
les passkeys enrôlées, et faire tourner `JWT_SECRET` sans `MFA_ENCRYPTION_KEY`
rend illisibles tous les seeds TOTP.

## Scripts

```bash
npm run dev      # Dev avec hot-reload (tsx watch)
npm run build    # Compilation TypeScript
npm start        # Production (node dist/)
npm test         # Jest
```

## Architecture

```
src/
├── index.ts               # Express, montage des routes, balayage des états expirés
├── middleware/
│   ├── requireAdmin.ts    # Garde /admin — relit rôle et statut en base
│   ├── requireUser.ts     # Garde des routes agissant sur son propre compte
│   └── rateLimit.ts       # Compteurs par IP et par (IP, identifiant)
├── routes/
│   ├── register.ts  login.ts  refresh.ts  logout.ts
│   ├── mfa.ts             # TOTP, codes de secours, deuxième temps du login
│   ├── webauthn.ts        # Passkeys : enrôlement, connexion, gestion
│   ├── device.ts          # Device Authorization Grant (RFC 8628)
│   └── admin.ts           # Console d'administration
└── services/
    ├── db.ts              # Pool PostgreSQL
    ├── user.ts            # Comptes, bcrypt, statut de modération
    ├── jwt.ts             # Signature/vérification HS256
    ├── sessions.ts        # Refresh tokens + émission d'une session
    ├── devices.ts         # État du device flow
    ├── mfa.ts             # TOTP, codes de secours, challenges
    ├── totp.ts            # RFC 6238 — sans dépendance, couvert par ses vecteurs
    ├── webauthn.ts        # Enveloppe @simplewebauthn + stockage
    ├── secretBox.ts       # AES-256-GCM pour les seeds TOTP
    ├── requestIp.ts       # IP réelle derrière nginx/Cloudflare
    ├── admin.ts           # Requêtes de la console
    └── audit.ts           # Journal des écritures d'administration
```

## Tests

```bash
npm test
```

Six suites. `totp.test.ts` rejoue les vecteurs de la RFC 6238,
`secretBox.test.ts` vérifie le chiffrement et la détection d'altération, les
suites de routes couvrent les gardes, l'anti-rejeu et la limitation de débit.

Les suites WebAuthn ne signent pas d'assertion — cela demanderait un navigateur.
Elles couvrent ce qui porte le risque et se teste sans lui : jeton exigé,
challenge à usage unique, challenge lié au bon compte, cadence limitée. Le
chemin nominal d'une passkey se vérifie à la main dans un navigateur.
