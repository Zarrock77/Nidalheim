# Nidalheim

Backend monorepo du jeu **Nidalheim** (UE5, dark fantasy nordique) : authentification JWT, API WebSocket temps-réel avec PNJ IA (voice + text), site vitrine, documentation interne et infrastructure Docker.

## Statut

| | |
|---|---|
| Maturité | **Beta** — périmètre Greenlight F01–F24 |
| Support | Aucun engagement de délai ni de disponibilité |
| Contributions | Voir [CONTRIBUTING.md](CONTRIBUTING.md) |
| Sécurité | Signalement privé — [SECURITY.md](SECURITY.md) |
| Versions | [CHANGELOG.md](CHANGELOG.md) |

Projet étudiant (EIP Epitech, promo 2027). Les interfaces peuvent changer sans
préavis tant que la version `1.0.0` n'est pas publiée.

## Architecture

```
nidalheim/
├── services/
│   ├── api-auth/             # API REST d'authentification (Express 5, JWT HS256, Postgres, Redis)
│   ├── api-game/             # API WebSocket temps-réel (PNJ IA text + voice)
│   ├── db/                   # Schéma PostgreSQL et migrations (Drizzle ORM)
│   ├── site/                 # Site vitrine + register/login (Next.js 16, Tailwind 4)
│   ├── docs/                 # Documentation interne (Nextra 4, admin-only)
│   └── admin/                # Console d'administration (Next.js 16, admin-only)
└── infra/
    ├── docker-compose.yml
    ├── nginx/                # Reverse proxy (5 sous-domaines + TLS direct api-game)
    ├── ops/                  # Collecteur d'état de l'hôte (systemd) pour la console admin
    ├── init-letsencrypt.sh   # Bootstrap Let's Encrypt (1× sur le VPS)
    ├── p4d/                  # Serveur Perforce (assets UE5) — stack Docker séparé
    └── .env.example
```

## Stack

| Couche | Technologies |
|--------|--------------|
| Runtime | Node.js 22, TypeScript (api-auth, db, site, docs, admin), JavaScript ESM (api-game) |
| Backend | Express 5, `ws` (WebSocket) |
| Frontend | Next.js 16, React 19, Tailwind CSS 4, Nextra 4 (docs) |
| Observabilité | Sondes HTTP internes + collecteur systemd (`infra/ops`), lu en lecture seule par la console admin |
| Auth | JWT HS256, bcrypt 12 rounds, refresh tokens en Redis |
| Base de données | PostgreSQL 16 (via Drizzle ORM), Redis 7 |
| IA — text chat | OpenAI `gpt-5.4-mini` (primaire), Groq `openai/gpt-oss-120b` en secours |
| IA — voice chat | Deepgram (STT) → OpenAI `gpt-5.4-mini` (LLM, secours Groq `openai/gpt-oss-120b`) → Cartesia ou ElevenLabs (TTS) |
| Infra | Docker Compose, Nginx, GitHub Actions, GHCR |

## Démarrage rapide

### Prérequis

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [Node.js 22+](https://nodejs.org/)
- [pnpm 10+](https://pnpm.io/)
- `npm` (pour `services/api-auth` uniquement)

### 1 — Variables d'environnement

```bash
cp infra/.env.example infra/.env
# Remplir OPENAI_API_KEY, DEEPGRAM_API_KEY, LLM_API_KEY (Groq),
# CARTESIA_API_KEY + CARTESIA_VOICE_ID, POSTGRES_*, AUTH_SECRET, JWT_SECRET.
```

Génère un `JWT_SECRET` aléatoire :
```bash
openssl rand -base64 64
```

Chaque service a également son propre gabarit, à copier de la même façon :

| Service | Gabarit | Destination |
|---|---|---|
| `api-auth` | `services/api-auth/.env.example` | `.env` |
| `api-game` | `services/api-game/.env.example` | `.env` |
| `db` | `services/db/.env.example` | `.env` |
| `site` | `services/site/.env.example` | `.env.local` |
| `docs` | `services/docs/.env.example` | `.env.local` |
| `admin` | voir `services/admin/README.md` | `.env.local` |

Aucun `.env` réel ne doit être versionné.

### 2 — Infra locale

```bash
cd infra
docker compose up -d postgres redis
```

### 3 — Migrations DB

```bash
cd services/db
pnpm install
pnpm migrate
```

### 4 — Lancer les services (chacun dans son terminal)

```bash
cd services/api-auth  && npm install  && npm run dev    # :3001
cd services/api-game  && pnpm install && pnpm start     # :3002
cd services/site      && pnpm install && pnpm dev       # :3000
cd services/docs      && pnpm install && pnpm dev       # :3000 (ou premier port libre)
cd services/admin     && pnpm install && pnpm dev       # :3005
```

> `services/site` et `services/docs` veulent tous les deux le port `3000`. Lance le second avec `--port 3001` (attention au conflit avec `api-auth`) ou un port libre :
> ```bash
> cd services/docs && pnpm dev --port 3004
> ```

### 5 — S'enregistrer + devenir admin

1. Register sur http://localhost:3000/register (sur `services/site`)
2. Passer son user en admin pour accéder à `services/docs` et `services/admin` :
   ```sql
   UPDATE users SET role = 'admin' WHERE username = 'ton_username';
   ```
   (via `pnpm studio` dans `services/db` ou `docker compose exec postgres psql`)

## Domaines (production)

| Domaine | Service | Terminaison TLS |
|---------|---------|-----------------|
| `www.nidalheim.com` | Site vitrine | Cloudflare (proxied) |
| `docs.nidalheim.com` | Documentation interne (admin-only) | Cloudflare (proxied) |
| `admin.nidalheim.com` | Console d'administration (admin-only) | Cloudflare (proxied) |
| `api-auth.nidalheim.com` | API Auth (REST) | Cloudflare (proxied) |
| `api-game.nidalheim.com` | API Game (WebSocket) | **VPS direct (Let's Encrypt)** |

`api-game` bypass volontairement Cloudflare (DNS-only) pour éviter le cap WebSocket free. Cert auto-renouvelé par le service `certbot` du compose, bootstrap initial via `infra/init-letsencrypt.sh`. Détails : [docs/deploy](https://docs.nidalheim.com/docs/backend/deploy#reverse-proxy-nginx).

## Domaines (staging)

| Domaine | Service | Runtime |
|---------|---------|---------|
| `www-staging.nidalheim.com` | Site vitrine | Process host `pnpm dev` port `3013` |
| `docs-staging.nidalheim.com` | Documentation | Process host `pnpm dev` port `3014` |
| `api-auth-staging.nidalheim.com` | API Auth | Process host `npm run dev` port `3011` |
| `api-game-staging.nidalheim.com` | API Game | Process host `pnpm dev` port `3012`, TLS direct VPS |

La staging utilise un checkout VPS separe : `~/Nidalheim-staging`.
Les services staging sont lances manuellement via les scripts `start-staging.sh` et utilisent la base `${POSTGRES_DB}_staging`.

## CI/CD

Le workflow `.github/workflows/deploy.yml` :

- Push sur `main` : build des images Docker dans la CI, transfert direct vers le VPS
  par SSH (`docker save | gzip | docker load`), puis deploiement via `docker compose`.
  **Aucun registre** : ni GHCR, ni registre auto-heberge. Le VPS conserve les
  `KEEP_VERSIONS` dernieres versions de chaque service (10 par defaut), ce qui
  laisse de quoi revenir en arriere.
- Push sur `staging` : mise a jour de `~/Nidalheim-staging`, installation des deps, migration de la DB staging. Aucun restart automatique des scripts staging.

Rollback en une ligne, tant que le tag est encore sur le VPS
(`docker images --filter reference=nidalheim-site` pour voir ce qui reste) :
```bash
ssh vps "cd ~/Nidalheim/infra && IMAGE_TAG=<sha-antérieur> docker compose up -d"
```

Le workflow `.github/workflows/ci.yml` tourne sur **chaque pull request** et sur
les push vers `main` et `staging` :

| Job | Contrôles |
|---|---|
| `api-auth`, `api-game` | typecheck, tests Jest, build TypeScript |
| `site`, `docs` | ESLint, build Next.js |
| `db` | typecheck du schéma Drizzle |

Les builds y tournent avec des variables factices : si un build casse en CI mais
passe en local, c'est le signe qu'une valeur de production s'est glissée dans le code.

## Scan de secrets (gitleaks)

Aucune cle ne doit entrer dans l'historique Git. Deux filets :

- **Pre-commit** : le hook `.githooks/pre-commit` scanne l'index et refuse le commit.
  A activer une fois apres le clone :
  ```bash
  ./scripts/install-git-hooks.sh
  ```
  Il utilise le binaire `gitleaks` du PATH, sinon Docker. Sans ni l'un ni l'autre il
  avertit sans bloquer (`git config nidalheim.gitleaksRequired true` pour rendre
  l'absence bloquante).
- **CI** : `.github/workflows/gitleaks.yml` rescanne **tout l'historique** a chaque push,
  chaque PR et une fois par semaine. Les resultats remontent dans l'onglet *Security*
  (code scanning) et en artefact SARIF.

Regles et exclusions : `.gitleaks.toml` (regles par defaut + Groq, Cartesia, Deepgram,
ElevenLabs, secrets partages, chaines de connexion Postgres, tickets Perforce) et
`.gitleaksignore` (empreintes revues, une justification par entree).

Scans manuels :
```bash
gitleaks git   --config .gitleaks.toml -v            # historique complet
gitleaks dir . --config .gitleaks.toml -v            # arborescence, .env locaux inclus
gitleaks git   --config .gitleaks.toml --staged -v   # ce qui est sur le point d'etre commite
```

**Si un secret a deja ete pousse**, le retirer du code ne suffit pas : il reste dans
l'historique et le depot est public. Revoquer et faire tourner la cle chez le
fournisseur d'abord, reecrire l'historique ensuite (`git filter-repo`).

## Base de données

| Table | Description |
|-------|-------------|
| `users` | Comptes joueurs (id, username, email, password_hash, role) |
| `player_profiles` | Données de jeu (xp, level, faction, reputation, quests_done) |
| `chat_messages` | Historique NPC (user_id, role, content, channel) |

```bash
cd services/db
pnpm generate    # générer une migration après modif du schema
pnpm migrate     # appliquer les migrations
pnpm studio      # Drizzle Studio
pnpm push        # sync direct (dev uniquement)
```

## Documentation développeur

Une fois `services/docs` lancé et ton compte passé en `admin`, la doc complète (architecture, API, auth, voice pipeline, deploy) est sur http://localhost:3000/docs.

## Contribuer

Conventions de branche, format des commits, checklist de pull request et
procédure de migration : [CONTRIBUTING.md](CONTRIBUTING.md).

Après le clone, une étape obligatoire :

```bash
./scripts/install-git-hooks.sh
```

## Sécurité

Une vulnérabilité ne se signale pas dans une issue publique.
Canal privé et procédure en cas de fuite de secret : [SECURITY.md](SECURITY.md).

## Licence

**Propriétaire — tous droits réservés.** Voir [LICENSE](LICENSE.md).

Aucune permission d'utilisation, de copie, de modification ou de
redistribution n'est accordée sans autorisation écrite de l'équipe. Le code
est visible à des fins de consultation, d'évaluation pédagogique et de
démonstration ; cette visibilité n'emporte aucune cession de droits.

Le dépôt a été distribué sous Apache-2.0 du 24/04/2026 au 17/09/2026 : cette
licence reste valable pour les copies obtenues durant cette période. Les
dépendances tierces conservent leurs licences propres.
