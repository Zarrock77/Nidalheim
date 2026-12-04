# CLAUDE.md

## Projet

Nidalheim — monorepo backend pour un jeu UE5 (dark fantasy nordique). Auth JWT HS256, API WebSocket temps-réel avec PNJ IA (text + voice), site vitrine Next.js, docs Nextra admin-only, console d'administration admin-only.

Versionné sous **Git** (dépôt GitHub). Son jumeau, le client UE5, vit dans `../client/` sous **Perforce** et a son propre `CLAUDE.md` : toute modification du protocole partagé (JWT, endpoints `/device/*`, paramètres WebSocket, table `npcs`) se coordonne des deux côtés. Ne jamais lancer de commande `p4` depuis ce dossier.

## Structure

```
services/api-auth/   # API REST auth (Express 5, JWT HS256, bcrypt, passkeys, TOTP, PostgreSQL)
services/api-game/   # API WebSocket temps-réel (ws, TypeScript, OpenAI LLM + Groq en secours, Deepgram STT, Cartesia TTS)
services/db/         # Schéma + migrations PostgreSQL (Drizzle ORM)
services/site/       # Site vitrine + register/login (Next.js 16, React 19, Tailwind 4)
services/docs/       # Documentation interne (Nextra 4, admin-only)
services/admin/      # Console d'administration (Next.js 16, admin-only, lecture seule infra)
infra/               # Docker Compose, Nginx reverse proxy, .env
infra/p4d/           # Serveur Perforce (assets UE5) — stack Docker séparé
workspace/           # Copies versionnées de CLAUDE.md et .mcp.json de la RACINE du workspace (voir workspace/README.md)
```

## Commandes

```bash
# Infra locale
cd infra && docker compose up -d postgres redis

# Migrations
cd services/db && pnpm migrate

# Dev services
cd services/api-auth && npm run dev     # :3001
cd services/api-game && pnpm dev        # :3002 (tsx watch ; `pnpm start` exige `pnpm build`)
cd services/site && pnpm dev            # :3000
cd services/docs && pnpm dev --port 3004 # :3000 conflict avec site, utiliser un autre port
cd services/admin && pnpm dev           # :3005

# DB
cd services/db
pnpm generate    # générer migration après modif schema
pnpm migrate     # appliquer migrations
pnpm studio      # interface Drizzle Studio
pnpm push        # sync direct (dev uniquement, bypass migrations)

# Lint (web uniquement)
cd services/site && pnpm lint
cd services/docs && pnpm lint
cd services/admin && pnpm lint

# Build
cd services/api-auth && npm run build
cd services/site && pnpm build
cd services/docs && pnpm build   # génère aussi l'index pagefind via postbuild
cd services/admin && pnpm build
```

## Conventions de code

- **Quotes** : double quotes (`"`)
- **Semicolons** : oui, toujours
- **Indentation** : 2 espaces
- **TypeScript strict** : activé partout, `services/api-game` compris (migré depuis le JavaScript ESM ; `tsc` vers `dist/`)
- **Imports backend** : relatifs avec extension `.js` (`import foo from './routes/register.js'`)
- **Imports frontend** : alias `@/` vers `src/` (`import { X } from "@/components/X"`)
- **Composants React** : PascalCase, server components par défaut, `"use client"` si nécessaire
- **Variables/fonctions** : camelCase
- **Fichiers schema DB** : kebab-case (`player-profiles.ts`)

## Package managers

- **pnpm** : `services/site`, `services/docs`, `services/admin`, `services/api-game`, `services/db`
- **npm** : `services/api-auth`

Pas de workspace racine. Chaque service gère ses deps indépendamment.

## Git

Règles complètes dans `CONTRIBUTING.md` (qui fait foi) ; gabarit de PR : `.github/PULL_REQUEST_TEMPLATE.md`.

- Branche `main` : auto-deploy production. **Ne jamais pousser directement dessus.**
- Branche `staging` : auto-deploy staging uniquement (`~/Nidalheim-staging`, scripts lances manuellement)
- Branches de travail `feat/…`, `fix/…`, `docs/…` ouvertes depuis `staging` ; chemin : PR vers `staging` → validation → PR `staging` → `main`. CI verte et relecture d'un mainteneur avant fusion.
- Commits : conventional commits `<type>(<portée>): <description à l'impératif, en minuscule>` (`feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `style`, `perf` ; portée = le service touché)
- Ne pas committer : `.env`, `keys/`, `node_modules/`, `dist/`, `.next/`, `.claude/`
- Ne jamais committer de secret : le hook `.githooks/pre-commit` (gitleaks) refuse le commit,
  et `.github/workflows/gitleaks.yml` rescanne tout l'historique en CI. Activer le hook :
  `./scripts/install-git-hooks.sh`. Regles : `.gitleaks.toml` ; exclusions justifiees :
  `.gitleaksignore`. Le depot est **prive depuis le 2026-09-18**, mais il a ete public du
  2026-04-24 a cette date : un secret pousse pendant cette periode doit etre revoque, pas
  seulement supprime. L'upload SARIF vers l'onglet Security ne fonctionne plus en prive
  (il exige Code Security) ; l'etape est en `continue-on-error` et le `exit 1` sur
  detection reste actif.

## Suivi du travail — GitHub Project, une issue par tâche

Règle complète dans le `CLAUDE.md` de la racine du workspace. **Toute la gestion des tâches
passe par le GitHub Project de l'équipe.** Toute tâche a son issue, créée avant de commencer,
fermée par le commit ou la PR.

**Les issues vivent sur le dépôt Epitech, pas ici.** Le tracker de l'équipe est
`EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz` ; il couvre client **et** backend
(les tâches d'infra du backend y sont, #129 à #140 depuis le 2026-09-18).
`Zarrock77/Nidalheim` ne porte que le code, la CI et les pull requests.

Les règles de contribution sont **déjà définies dans ce dépôt** et font foi : `CONTRIBUTING.md`
(branches, commits, PR, norme du tracker), formulaires d'issue dans `.github/ISSUE_TEMPLATE/`
(blank issues désactivées), gabarit de PR. Norme du tracker : un Type natif (Feature, Bug, Task)
+ au moins un label `area:`, une seule Priority, dates en jeudis, pas de milestones ni de
sous-issues, titre en anglais à l'impératif.

Une issue ouverte ici n'est pas vue par l'équipe, et **ne pourra pas être déplacée** :
GitHub refuse le transfert entre un compte personnel et une organisation. Il faudrait la
recréer à la main. Donc : vérifier le dépôt avant de créer.

Pour fermer une issue du tracker depuis un commit de ce dépôt :
`Closes EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#N`.

Failles de sécurité : jamais en issue publique, voir `SECURITY.md`.

## Variables d'environnement

Source de vérité : `infra/.env` (copié depuis `infra/.env.example`, gitignored). Les services `api-auth`, `api-game` et `db` chargent ce fichier via `config({ path: "../../infra/.env" })`.

| Variable | Utilisateur | Description |
|----------|-------------|-------------|
| `POSTGRES_USER` / `PASSWORD` / `DB` | postgres, services | Credentials DB |
| `DATABASE_URL` | api-auth, api-game, db-migrate | Connexion Postgres (construit depuis `POSTGRES_*` dans le compose) |
| `REDIS_URL` | api-auth | Connexion Redis (default `redis://localhost:6379`) |
| `JWT_SECRET` | api-auth, api-game | Secret HS256 partagé entre les deux services |
| `JWT_ACCESS_TOKEN_EXPIRY` / `REFRESH_TOKEN_EXPIRY` | api-auth | Durées tokens (`15m` / `7d` par défaut) |
| `CORS_ORIGINS` | api-auth | Liste séparée par virgules (default `https://www.nidalheim.com,http://localhost:3000`) |
| `MFA_ENCRYPTION_KEY` | api-auth | 32 octets (hex ou base64) chiffrant les seeds TOTP. **À défaut, dérivée de `JWT_SECRET`** : une rotation du JWT rendrait alors tous les seeds illisibles |
| `MFA_ISSUER` | api-auth | Nom affiché dans l'application d'authentification (default `Nidalheim`) |
| `ADMIN_MFA_REQUIRED` | api-auth | Exige un facteur fort des comptes `admin` (default `true`). Interrupteur de secours, voir plus bas |
| `SITE_URL` | services/admin | Où renvoyer un admin qui doit s'équiper (default `https://www.nidalheim.com`) |
| `WEBAUTHN_RP_ID` | api-auth | Domaine auquel les passkeys sont liées. **Le changer les invalide toutes** (default : déduit de la première origine) |
| `WEBAUTHN_RP_NAME` | api-auth | Nom présenté à l'authentificateur (default `Nidalheim`) |
| `WEBAUTHN_ORIGINS` | api-auth | Origines autorisées à présenter une passkey (default : `CORS_ORIGINS`) |
| `AUTH_SECRET` | services/docs | Secret NextAuth |
| `ADMIN_AUTH_SECRET` | services/admin | Secret NextAuth **distinct** de celui des docs : un cookie de session documentation ne doit pas ouvrir la console d'administration |
| `AUTH_API_URL` | services/docs, services/admin | URL de api-auth (default `http://localhost:3001`) |
| `HOST_SNAPSHOT_PATH` | services/admin | Instantané de l'hôte, monté en lecture seule (default `/var/lib/nidalheim/ops/host.json`) |
| `PROBE_*_URL` | services/admin | Surcharge des cibles de sonde de santé (default : noms du réseau Docker) |
| `NEXT_PUBLIC_API_AUTH_URL` | services/site | URL de api-auth, inliné au build (default fallback `https://api-auth.nidalheim.com`) |
| `OPENAI_API_KEY` | api-game | Clé OpenAI — **provider primaire** du chat PNJ et de l'extension de donjon |
| `DEEPGRAM_API_KEY` | api-game | Speech-to-text (voice pipeline) |
| `LLM_API_KEY` | api-game | Clé Groq — provider de **secours** du chat, primaire du générateur de quêtes |
| `LLM_BASE_URL` | api-game | Endpoint du provider principal (default `https://api.groq.com/openai/v1`) |
| `LLM_MODEL` | api-game | Modèle du **générateur de quêtes** uniquement (default `openai/gpt-oss-20b`) — ne touche pas au chat |
| `CHAT_LLM_MODEL` | api-game | Modèle **Groq** de secours du chat PNJ (default `openai/gpt-oss-120b`) |
| `OPENAI_FALLBACK_MODEL` | api-game | **Nom trompeur** : modèle OpenAI *primaire*, chat et donjon (default `gpt-5.4-mini`) |
| `QUEST_LLM_API_KEY` / `QUEST_LLM_BASE_URL` / `QUEST_LLM_MODEL` | api-game | Surcharges du générateur de quêtes, sinon retombe sur les `LLM_*` |
| `DUNGEON_LLM_MODEL` | api-game | Modèle Groq de secours pour l'extension de donjon |
| `IKHDEV_API_KEY` / `IKHDEV_BASE_URL` | api-game | Clé et adresse d'ikhdev.net, revendeur compatible OpenAI (default `https://api.ikhdev.net/v1`) : troisième fournisseur, après Groq. **Pas transmis par `docker-compose`** : développement local seulement |
| `IKHDEV_CHAT_MODEL` / `IKHDEV_VILLAGE_MODEL` | api-game | Modèles demandés à ikhdev pour le chat et pour les décisions du village (default : les mêmes noms que chez OpenAI). ikhdev ne sert pas `gpt-5.4-mini` (catalogue lu le 2026-12-04) : sans `IKHDEV_CHAT_MODEL`, chaque réplique y échoue avant de passer au fournisseur suivant |
| `LLM_PROVIDER_ORDER` | api-game | Fournisseurs à essayer en premier (`openai`, `groq`, `ikhdev`, séparés par des virgules) ; les autres suivent dans l'ordre par défaut. `ikhdev` en développement local, **jamais posé en production** |
| `VILLAGE_DECISIONS` | api-game | `0` coupe tous les appels LLM du village (default : activé) |
| `VILLAGE_DECISIONS_PER_DAY` | api-game | Plafond d'appels LLM du village par jour de jeu et par joueur (default `60`) |
| `VILLAGE_FLOOR_CALLS_PER_DAY` | api-game | Plafond des appels de l'arbitre de parole (qui répond, qui intervient) par jour de jeu et par joueur (default `80`) |
| `VILLAGE_LLM_MODEL` | api-game | Modèle OpenAI des décisions du village (default : celui de `resolveChatModels`) |
| `VILLAGE_LLM_REASONING` | api-game | Effort de raisonnement du modèle des décisions (`low`, `medium`, `high`) ; vide : température 0 et graine fixe |
| `VILLAGE_LLM_SERVICE_TIER` | api-game | `priority` : mode rapide d'OpenAI pour les décisions, environ deux fois plus vite pour deux fois le prix |
| `TTS_PROVIDER` | api-game | `cartesia` (default) ou `elevenlabs` |
| `CARTESIA_API_KEY` / `CARTESIA_VOICE_ID` / `CARTESIA_MODEL` | api-game | Provider TTS principal |
| `ELEVENLABS_API_KEY` / `ELEVENLABS_VOICE_ID` | api-game | Provider TTS fallback (optionnel) |
| `TTS_LANGUAGE_CODE` | api-game | Default `fr` |

Connexion locale par défaut : `postgresql://nidalheim:<password>@localhost:5432/nidalheim`.

## Architecture des services

### api-auth (Express 5 + TypeScript + npm)
- Routes REST classiques : `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /health`
- Routes d'administration `/admin/*`, réservées au rôle `admin` — consommées par `services/admin` :
  - lecture : `GET /admin/stats`, `/admin/users`, `/admin/users/:id`, `/admin/npcs`, `/admin/audit`
  - modération : `PATCH /admin/users/:id/role`, `PATCH /admin/users/:id/status`,
    `POST /admin/users/:id/sessions/revoke`, `POST /admin/users/:id/password-reset`,
    `DELETE /admin/users/:id` (anonymisation RGPD)
  - Le middleware `requireAdmin` **relit rôle et statut en base** à chaque requête :
    le `role` du JWT est figé 15 min, il ne fait pas autorité
  - Il exige aussi un **facteur fort** (TOTP confirmé **ou** passkey) : sans lui, toutes
    les routes `/admin/*` répondent `403` avec `code: "admin_mfa_required"`, que la
    console distingue d'un simple refus de rôle pour afficher le bon écran
  - Le blocage porte sur `/admin/*`, **jamais sur la connexion** — un admin non équipé
    doit pouvoir se connecter au site pour aller justement s'enrôler. Personne n'est
    enfermé dehors : l'enrôlement est la porte de sortie
  - Soupape : `ADMIN_MFA_REQUIRED=false` lève l'exigence sans redéploiement de code,
    pour le jour où plus aucun administrateur ne peut s'enrôler (site en panne). Elle
    est lue une fois au démarrage et ne désarme que cette vérification, pas le rôle
  - `GET /admin/me` : sentinelle appelée par la console pour savoir si elle peut
    afficher un tableau de bord ou doit réclamer un second facteur
  - Garde-fous : pas d'action sur soi-même, refus de toucher au dernier admin actif,
    toute sanction coupe les sessions, toute écriture est inscrite dans `admin_audit_log`
- `GET /health` teste la base et répond `503` si elle est injoignable
- `POST /login` répond `403` (et non `401`) pour un compte suspendu ou banni ;
  une suspension arrivée à échéance se lève d'elle-même à la connexion suivante
- Routes Device Authorization Grant (RFC 8628) pour le client UE5 :
  - `POST /device/authorize` (no auth) → `{ device_code, user_code, verification_uri, ... }`
  - `POST /device/lookup` (Bearer auth) → metadata pour la page d'approbation
  - `POST /device/approve` (Bearer auth) → mint un nouveau couple de tokens pour le device
  - `POST /device/deny` (Bearer auth) → refuse l'autorisation
  - `POST /device/token` (no auth) → poll, retourne tokens si approved
  - State Redis avec TTL 10 min, user_code 8 chars sur alphabet sans I/O/0/1
- Routes de facteurs forts — passkeys et TOTP :
  - `POST /mfa/verify` (no auth) → deuxième temps du login : `mfaToken` + code → tokens
  - `GET /mfa/status`, `POST /mfa/totp/{setup,activate,disable}`, `POST /mfa/backup-codes` (Bearer)
  - `POST /webauthn/login/{options,verify}` (no auth) → connexion par passkey, sans mot de passe
  - `POST /webauthn/register/{options,verify}`, `GET|PATCH|DELETE /webauthn/credentials` (Bearer)
  - `DELETE /admin/users/:id/mfa` → révocation par un admin, journalisée, coupe les sessions
- **`POST /login` a deux issues** : le couple de tokens habituel, ou, si le compte a un TOTP
  confirmé, `{ mfaRequired: true, mfaToken, expiresIn, methods }`. Le `mfaToken` n'autorise
  rien — seul son SHA-256 est en base, il vit 5 min et meurt à la 5ᵉ erreur. Les comptes
  sans second facteur ne voient aucun changement
- Une **passkey ne déclenche pas** ce deuxième temps : l'enrôlement impose `residentKey` et
  `userVerification` à `required`, donc l'assertion vaut déjà possession + vérification
  locale, et elle est liée à l'origine (insensible au hameçonnage). Choix délibéré, pas un trou
- Seed TOTP **chiffré en AES-256-GCM** (`services/secretBox.ts`) ; anti-rejeu par mémorisation
  du dernier pas de temps (RFC 6238 §5.2) ; codes de secours en SHA-256 (haute entropie : bcrypt
  n'apporterait rien et offrirait un levier de déni de service sur une route non authentifiée)
- **Limitation de débit en mémoire de processus** (`middleware/rateLimit.ts`) sur `/login`,
  `/mfa/verify` et `/webauthn/login/*`. Point à remplacer si le service passe en plusieurs répliques
- Le client UE5 **n'est pas impacté** : sans navigateur, il reste sur le device flow, et c'est la
  page web `/device` qui exige désormais une connexion forte
- Login accepte **username ou email** comme identifiant
- JWT **HS256** avec `JWT_SECRET` partagé (le endpoint JWKS a été retiré)
- Refresh tokens stockés dans Redis avec rotation (TTL 7 jours)
- bcrypt 12 rounds
- Users et `player_profiles` dans PostgreSQL (schéma partagé avec `services/db`)

### api-game (WebSocket + TypeScript + pnpm)
- Endpoints WS : `/text` (chat LLM simple) et `/audio` (pipeline voice streaming)
- Auth par query param `?token=<JWT>` (vérif HS256 avec `JWT_SECRET`)
- Sélection du PNJ via query param `?npc=<id>` (fallback `default` si absent ou inconnu)
- Heartbeat ping/pong toutes les 30s
- **`/text`** : OpenAI `gpt-5.4-mini` par défaut, historique persistant (table `chat_messages` scopée par `(user_id, npc_id)`)
- **`/audio`** : Deepgram STT → OpenAI (streaming) → Cartesia TTS (streaming, persistent WS) ou ElevenLabs (per-turn), orchestré via le package externe **`nidalheim-voice-turn-pipeline`** (dépôt public MIT séparé, `Zarrock77/NidalheimVoiceTurnPipelineBackendNodejs`, installé en dépendance git). Le package est générique (aucune connaissance de `ChatEngine`/`ConversationStore`/quêtes) : `src/voicePipeline.ts` le câble avec la logique Nidalheim via un callback `onUtterance` unique (historique, `buildSystemPrompt`, actions de quête déterministes, appel `ChatEngine.respond`) et `onTurnComplete` (persistance du tour). Voir l'issue de suivi de l'extraction : `EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#152`
- **Un seul `ChatEngine`** pour le texte et le vocal (`providers/chatEngine.ts`) : **OpenAI en primaire, Groq en secours** si OpenAI manque, échoue ou rate-limit (tool-calling fiable, `temperature: 0` + seed supportés). En streaming, une bascule n'a plus lieu dès que du texte est parti — le TTS recevrait la réponse en double
- **La liste et l'ordre des fournisseurs viennent d'un seul module depuis le 2026-12-04** : `providers/llmProviders.ts` (`llmProviders()`), lu par le chat (`chatProviders(npc)` de `chatModels.ts`), les décisions du village (`defaultProviders()`) et l'extension de donjon. Ordre par défaut : OpenAI, Groq, ikhdev ; `LLM_PROVIDER_ORDER` met en tête ceux qu'il nomme et un fournisseur sans clé est ignoré. Le serveur journalise l'ordre retenu (`[llm] fournisseurs, dans l'ordre : …`). Le générateur de quêtes garde son client à part (`QUEST_LLM_*`). ikhdev.net est un revendeur sans société ni juridiction déclarées, qui choisit lui-même la route vers le modèle et peut garder les requêtes en diagnostic : développement seulement, la production ne reçoit ni sa clé ni `LLM_PROVIDER_ORDER`
- ⚠️ **L'ordre des fournisseurs reçus par `ChatEngine` fait foi**, pas le nom de `OPENAI_FALLBACK_MODEL`, qui désigne le modèle *primaire*. Les commentaires de `index.ts` et le docblock de `ChatEngine` ont dit l'inverse (« Groq en primaire ») de `f1cebb3` — qui a inversé l'ordre sans les toucher — jusqu'à leur correction le 2026-09-18
- **Les deux canaux résolvent leur modèle par la MÊME fonction depuis le 2026-10-24** : `resolveChatModels(npc)` (`src/chatModels.ts`), appelée par `index.ts` pour `/text` et pour `/audio`. Le vocal et l'écrit partagent donc l'historique ET le modèle, par construction et non par coïncidence de valeurs. Avant le 2026-10-15 `/text` tournait sur `gpt-4o-mini` et `/audio` sur `gpt-5.4-mini`
- **La colonne `llm_model` de la table `npcs` pilote le modèle PRIMAIRE du PNJ** (2026-10-24, #247) : `resolveChatModels(npc)` la lit pour le modèle OpenAI (et pour celui d'ikhdev, qui sert les mêmes noms) du `ChatEngine` des deux canaux. Renseignée, elle prime sur `OPENAI_FALLBACK_MODEL` ; à NULL, le PNJ prend le défaut, ce qui est le cas des trois PNJ actuels. Elle ne touche PAS au modèle Groq de secours, qui reste piloté par `CHAT_LLM_MODEL` : un nom de modèle Groq posé dans cette colonne serait envoyé à OpenAI et échouerait
- **Trois usages LLM distincts, ne pas les confondre** : le chat PNJ (**OpenAI** primaire, Groq secours), le générateur de quêtes (`questGenerator.ts`, `LLM_MODEL`, default `openai/gpt-oss-20b` — donc Groq) et l'extension de donjon (`dungeonExpansion.ts`, **OpenAI `gpt-5.4-mini`** primaire, Groq secours)
- Client envoie `audio_config` pour régler le sample rate STT, `COMMIT` pour finaliser une utterance
- Historique conversationnel par PNJ partagé entre `/text` et `/audio` via `ConversationStore` (Postgres)
- Chaque PNJ a son propre `system_prompt` + `voice_id` + `llm_model` dans la table `npcs` (cache mémoire process via `npcStore`)
- **Les trois PNJ sont seedés par migration depuis le 2026-10-25** (`0011_npc_voices`, #248) : `default` (Olaf, gardien du village, voix Antoine), `olaf` (Olaf le forgeron, voix Joris) et `sigrid` (Sigrid la sorcière, voix narratrice). `olaf` et `sigrid` avaient été **insérés à la main en base de production le 2026-04-25** et n'existaient dans aucune migration : une base reconstruite n'aurait eu que `default`. La migration les fige avec `ON CONFLICT DO NOTHING`, donc elle ne touche pas les lignes déjà en place. Depuis `0012_village_organisation`, `olaf` n'est plus forgeron : il est garde du village (même voix, nom « Olaf », fiche de glossaire réécrite), et onze autres villageois existent ; `default` et `sigrid` ne sont pas touchés
- **Sans `voice_id`, tous les PNJ parlent avec la même voix**, celle de `CARTESIA_VOICE_ID`. C'était le cas des trois jusqu'au 2026-10-25. Les identifiants de voix se prennent dans le catalogue live (`GET https://api.cartesia.ai/voices/?limit=100`, 77 voix françaises), jamais de mémoire, et se valident par un `POST /tts/bytes` avant d'être écrits dans une migration
- **Ajouter un PNJ** : une migration de données sur le modèle de `0011_npc_voices` (`INSERT ... ON CONFLICT DO NOTHING` puis `UPDATE` pour voix et codex), appliquée par `pnpm migrate`. ⚠️ L'horodatage `when` de l'entrée de journal doit être **postérieur à la dernière migration appliquée sur la base visée**, sinon drizzle la saute en silence en affichant quand même « Migrations complete ». Puis **redémarrer le service** : `npcStore` garde les PNJ en cache pour la vie du process
- **Glossaire en jeu** (extension, onglet Glossaire du client, page Personnages — issue #201) : le client envoie `{"type":"glossary_request"}`
  sur `/text` et reçoit `{"type":"glossary","entries":[{npcId,title,description,firstMetAt,lastReply,lastReplyAt}]}` (liste vide +
  `error` si la base échoue). Une entrée = un PNJ **rencontré** par ce joueur ET qui a une fiche (`npcs.codex_title` et
  `npcs.codex_description` non vides). `GlossaryStore` (`glossaryStore.ts`). Dates en ISO 8601 UTC formatées en SQL (`to_char`), en
  supposant Postgres en UTC.
  - **La rencontre s'enregistre dans `ConversationStore.appendTurn`**, dans la transaction du tour, par `INSERT ... SELECT ... FROM npcs
    WHERE id = $2 ... ON CONFLICT DO NOTHING` : texte et vocal passent tous deux par là, un id inconnu n'insère rien (pas de violation de
    clé étrangère, donc jamais de tour perdu), les tours suivants ne dupliquent rien.
  - **La clé est l'identifiant RÉSOLU** : `npcStore.getNpc` retombe sur la ligne `default` pour un id inconnu, et les migrations ne créent
    que `default` (= Olaf). Sans ligne `olaf` en base, les conversations de BP_Olaf sont rangées sous `default`. La base de production
    n'a pas été consultée pour confirmer.
  - Un PNJ sans fiche n'est jamais listé mais sa rencontre est enregistrée : écrire sa fiche plus tard le fait apparaître.
  - `clear_history` supprime aussi les rencontres du joueur (un reset repart d'un glossaire vide).
  - Texte de la fiche d'Olaf (migration `0010_olaf_codex`) : BROUILLON tiré de son prompt, à faire relire par l'équipe.
- **Organisation du village** (2026-11-28, branche `feat/village-organisation`, doc complète : `services/api-game/docs/village-organisation.md`).
  Douze villageois (`ragnvald` dirigeant, `gunnar` bras droit, dix gardes dont `olaf`) ont un planning, des consignes et une chaîne
  de commandement (`npcs.reports_to`), et décident eux-mêmes par LLM.
  - **Principe à ne pas enfreindre** : le code fournit des faits, des verbes, l'exécution et les limites du réel (autorité sur les
    subordonnés directs seulement, lieu existant, quelqu'un au treuil). Il ne contient aucune règle de gestion du type « si tel fait
    alors telle décision ». Ajouter un métier = des lignes de données (rôle, PNJ, gabarit), pas du code.
  - **Contrat avec le client UE5** sur `/text` : le client envoie `world_sync` (heure, porte, registre des lieux, position des PNJ,
    perception du PNJ adressé) et `village_event` (`day_started`, `night_started`, `villager_attacked`, `npc_killed`) ; le serveur
    envoie `village_state` (révision, jour, PNJ, créneaux, décision sur la porte) à chaque connexion texte, même pour `default`, et
    à chaque changement. Toute modification de ces formes se coordonne avec le client.
  - **Conversation de groupe** (2026-11-29, `villageConversation.ts`) : pas de PNJ central, une seule connexion par joueur. Le client
    envoie `say` (message tapé) ou `speech_target` (début du micro) avec `to` (celui qu'il regarde, ou `null`) et `hearers` ; le serveur
    fait répondre l'interlocuteur, ou laisse un arbitre LLM choisir, puis le même arbitre décide si un auditeur intervient (vraie
    raison seulement, valeurs du village dans `villages.customs`, migration `0014`). Chaque réplique revient en `npc_say` et est
    toujours dite à voix haute avec la voix de celui qui parle (`audio_start.speaker`), même pour un message tapé.
  - **Un villageois** = une ligne de `npcs` avec `village_id` ET `role`. Son prompt est généré (`villagePrompt.ts`) à partir des
    données ; `npcs.system_prompt` ne sert plus que de secours. Un PNJ hors village (`default`, `sigrid`) garde exactement le prompt
    d'avant : `tests/systemPrompt.test.ts` le compare à des sorties figées (`tests/fixtures/legacyPrompts.json`).
  - **État par joueur** : le seed (`user_id` à `NULL` dans `village_assignments` et `village_instructions`) est un gabarit, copié à la
    première connexion du joueur et par `clear_history`. Le monde décrit par le client et les mesures de présence en cours sont en
    mémoire du processus.
  - **Verbes** (`villageVerbs.ts`) : `say_to`, `assign`, `unassign`, `set_role`, `instruct`, `revoke_instruction`, `set_gate`, `note`.
    Quatre au plus par décision ; un refus revient au LLM avec sa raison, trois essais, jamais d'application forcée.
  - **Un LLM décide** après chaque tour d'un villageois (extraction, texte et voix, sans bloquer la réponse) et aux moments
    `day_started` (ceux qui commandent, du haut vers le bas) et `night_started` (comptes rendus des rôles `reports_daily`, puis
    décisions). Une file par joueur, un seul appel en vol.
  - **Épreuves du donjon** : l'état des missions est commun à tous les villageois d'un rôle `gives_missions` (clé
    `village:<village>:role:<rôle>` dans `missionState`). Un villageois d'un autre rôle ne confie et ne valide rien.
  - ⚠️ Jamais exécuté contre une vraie base ni un vrai modèle au 2026-11-28 : les tests simulent le pool et le client LLM, et le
    SQL de la migration n'a été que vérifié par l'analyseur de Postgres. `scripts/e2e-village.mjs` est écrit, pas encore lancé.

### db (Drizzle ORM + pnpm)
- Schéma dans `src/schema/` : `users.ts`, `player-profiles.ts`, `chat-messages.ts`, `npcs.ts`, `npc-discoveries.ts` (migration `0009`, glossaire : PNJ rencontrés par joueur, clé `(user_id, npc_id)`, cascade sur `users` et `npcs`), `quests.ts`, `auth-sessions.ts`, `admin-audit-log.ts`, `auth-factors.ts`
- `auth-factors.ts` (migration `0008`) porte les facteurs forts : `webauthn_credentials`,
  `webauthn_challenges`, `user_mfa`, `mfa_backup_codes`, `mfa_challenges`. Tous en cascade
  sur `users` — mais l'anonymisation RGPD ne supprimant pas la ligne `users`, elle les
  efface explicitement (voir `api-auth/src/services/admin.ts`)
- `users` porte les colonnes de modération : `status` (`active` / `suspended` / `banned`),
  `status_reason`, `status_changed_at`, `status_changed_by`, `suspended_until`,
  `last_login_at`, `deleted_at`
- Suppression RGPD = **anonymisation**, pas `DELETE` : les FK en cascade emporteraient
  quêtes et historique. La ligne survit, identifiants et mot de passe sont écrasés
- Migrations dans `migrations/` ; le seed du NPC `default` est inclus dans `0002_*` (INSERT ... ON CONFLICT DO NOTHING)
- `villages.ts` (`villages`, `village_roles`) et `village-organisation.ts` (`village_state`, `village_members`, `village_assignments`,
  `village_instructions`, `village_messages`, `village_facts`, `village_journal`) portent l'organisation du village (migration
  `0012_village_organisation`) ; `npcs` gagne `village_id`, `role`, `reports_to`, `display_name`, `persona`, `home`. La migration
  est générée puis rendue rejouable à la main (`IF NOT EXISTS`, blocs `DO`), et son seed fait d'`olaf` un garde. Elle tolère une base
  qui porte déjà les objets de l'ancienne tentative (`village_standing`, `directives`, `village_events`, `npcs.rank`, `npcs.title`),
  qu'elle laisse en place
- `pnpm generate` refusait de tourner : `0011_snapshot.json` était une copie de `0010` (même `id`). Corrigé le 2026-11-28 en lui
  donnant son propre `id` et `0010` pour parent. Une migration de données écrite à la main doit garder cette chaîne intacte
- Config : `drizzle.config.ts` (lit `../../infra/.env`)

### services/site (Next.js 16 App Router)
- Register, login, UI vitrine, framer-motion, MDX patch notes
- Connexion par passkey et saisie du second facteur dans `components/auth/AuthForm.tsx`
- Réglages de sécurité sur `/settings/security` : enrôler/révoquer une passkey, activer le
  TOTP, régénérer les codes de secours (`components/security/SecuritySettings.tsx`)
- `@simplewebauthn/browser` est chargé en import dynamique : le bundle ne part que pour qui s'en sert
- Appelle `api-auth` via `NEXT_PUBLIC_API_AUTH_URL` (inliné au build, fallback prod hardcodé)

### services/docs (Nextra 4.6 + NextAuth)
- Next 16 App Router avec catch-all route `src/app/docs/[[...mdxPath]]/page.tsx`
- Contenu MDX dans `content/` (racine du package docs)
- Proxy/middleware auth : refuse tout user dont `role !== "admin"`
- Le formulaire de connexion porte un champ « code » toujours visible, comme la console
  d'administration : sans lui, un mainteneur ayant armé son TOTP recevrait un challenge
  là où NextAuth attend une session, et serait enfermé hors de la documentation
- Search désactivée (nécessite build pagefind)

### services/admin (Next.js 16 + NextAuth) — console d'administration
- Même garde que les docs (`src/proxy.ts`, refus si `role !== "admin"`), mais
  **secret NextAuth distinct** (`ADMIN_AUTH_SECRET`)
- Le formulaire de connexion porte un champ « code » **toujours visible** : un provider
  Credentials NextAuth ne sait pas rendre un état intermédiaire sans le confondre avec un
  échec, et le détecter en amont coûterait un second bcrypt à chaque connexion
- La fiche d'un compte montre ses facteurs forts et permet de les révoquer (journalisé)
- Le callback `jwt` fait tourner le refresh token une minute avant expiration :
  sans ça la console tomberait en 401 au bout de 15 min
- N'ouvre **jamais** de connexion directe à Postgres : tout passe par `/admin/*`
  de `api-auth`, qui revalide le rôle et journalise
- Trois sources de données : les routes `/admin/*`, des sondes HTTP internes vers
  les quatre services, et `host.json` déposé par le collecteur de l'hôte

#### Lecture seule sur l'infrastructure — contrainte de conception
La console n'exécute **aucune commande sur le VPS** : pas de socket Docker, pas
de sudo, pas de SSH. Monter le socket Docker « en lecture seule » n'y changerait
rien — l'API Docker accepte les écritures sur un socket monté `:ro`, et ce
serait donner root sur l'hôte à un conteneur exposé sur Internet.

Le flux est donc inversé et à sens unique : `infra/ops/collect-host-snapshot.sh`
tourne sous systemd, en root, hors Docker, et écrit un instantané JSON que le
conteneur monte en `:ro`. La console constate l'état du serveur ; elle ne le
modifie pas. `apt upgrade`, `docker compose up` et les montées de version de
dépendances restent des opérations SSH ou un déclenchement du workflow.

Toute demande d'ajouter un bouton qui agit sur le VPS relève de ce choix
d'architecture, pas d'un oubli : voir `infra/ops/README.md`.

## Auth — flow complet

1. `services/site` → `POST /register` ou `POST /login` sur `api-auth`
2. `api-auth` renvoie `{ accessToken, refreshToken, user }`
3. Le client stocke les tokens (UE5 via `NidalheimAuthStorage`, web via NextAuth session)
4. UE5 connecte `api-game` via `wss://api-game.nidalheim.com/text?token=<accessToken>`
5. `api-game` vérifie le JWT avec `JWT_SECRET` (HS256) — même secret que `api-auth`
6. Refresh : `POST /refresh` avec le refresh token → rotation en base

Deux variantes depuis l'ajout des facteurs forts :

- **Second facteur** : l'étape 2 rend `{ mfaRequired: true, mfaToken }` au lieu des tokens ;
  le client enchaîne sur `POST /mfa/verify` avec le code TOTP ou un code de secours.
- **Passkey** : les étapes 1 et 2 sont remplacées par `POST /webauthn/login/{options,verify}` —
  ni mot de passe, ni second temps. La suite est identique.

## CI/CD — sans registre

Workflow `.github/workflows/deploy.yml` :

### Production (`main`)

1. **Job `build`** (matrix sur 5 services) :
   - `docker build` (load local) puis transfert SSH vers le VPS : `docker save | gzip | docker load`.
     Images nommees `nidalheim-<service>:{sha,latest}`, sans registre.
   - Cache GH Actions (`type=gha`) par service
2. **Job `deploy-production`** (apres build) :
   - SSH sur VPS via `appleboy/ssh-action`
   - met `~/Nidalheim` a jour sur `origin/main` en fast-forward
   - ecrit `infra/.env` depuis les GH Secrets, avec `IMAGE_TAG=<sha>`
   - `docker compose pull && up -d --remove-orphans`
   - `docker compose run --rm db-migrate`
   - `docker image prune -f`

### Staging (`staging`)

1. Pas de build Docker : staging tourne en process host pour iterer vite.
2. SSH VPS :
   - clone/fetch puis realigne `~/Nidalheim-staging` sur `origin/staging` si le worktree est propre
   - ecrit `~/Nidalheim-staging/infra/.env`
   - cree/migre la base `${POSTGRES_DB}_staging`
   - installe les deps des services staging
   - ne restart pas les process staging ; ils sont lances manuellement via `start-staging.sh`

### Secrets GH requis
- `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` — accès SSH
- `OPENAI_API_KEY`, `DEEPGRAM_API_KEY`, `LLM_API_KEY`, `CARTESIA_API_KEY`, `CARTESIA_VOICE_ID`
- `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` (optionnels, peuvent être vides)
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
- `AUTH_SECRET`, `JWT_SECRET`, `MFA_ENCRYPTION_KEY`

## Domaines (production)

- `www.nidalheim.com` → site (TLS via Cloudflare proxy)
- `docs.nidalheim.com` → docs admin-only (TLS via Cloudflare proxy)
- `admin.nidalheim.com` → console d'administration admin-only (TLS via Cloudflare proxy)
- `api-auth.nidalheim.com` → auth REST (TLS via Cloudflare proxy)
- `api-game.nidalheim.com` → game WebSocket — **TLS direct VPS via Let's Encrypt** (DNS-only Cloudflare). Nginx avec `listen 443 ssl`, redirect 80→443, `proxy_read_timeout 86400s`. Bypass Cloudflare pour éviter le cap WebSocket free (idle 100s, buffering audio). Cert renouvelé en boucle par le service `certbot` du compose. Bootstrap initial via `infra/init-letsencrypt.sh` (à lancer 1× sur le VPS).

## Domaines (staging)

- `www-staging.nidalheim.com` -> host process `localhost:3013`
- `docs-staging.nidalheim.com` -> host process `localhost:3014`
- `api-auth-staging.nidalheim.com` -> host process `localhost:3011`
- `api-game-staging.nidalheim.com` -> host process `localhost:3012`, TLS direct VPS via Let's Encrypt

Les process staging sont lances manuellement et lisent `~/Nidalheim-staging/infra/.env`.

## Points d'attention

- Tests Jest : `api-auth` (7 suites, 142 tests au 2026-10-07 : gardes `/admin`, interrupteur `ADMIN_MFA_REQUIRED`, JWT, vecteurs RFC 6238, chiffrement des seeds, routes MFA/WebAuthn) et `api-game` (17 suites, 205 tests au 2026-11-28, dont 8 suites pour l'organisation du village),
  `npm test` / `pnpm test`. Les tests `api-game` SIMULENT le pool Postgres : aucun test automatique n'exécute le SQL. Celui du glossaire a été vérifié UNE FOIS à la main le 2026-10-06
  (Postgres 16.13 jetable en Docker, les 11 migrations appliquées, le vrai `ConversationStore` et `GlossaryStore` rejoués sur 15 scénarios : découverte unique,
  PNJ sans fiche, id inconnu, réplique la plus récente, dates UTC, reset, cascades) ; ce n'est pas rejouable en CI.
  Aucun test sur `db`, `site`, `docs`
- ESLint sur `services/site`, `services/docs` et `services/admin`, pas sur les backends
- Pas de Prettier configuré
- Line endings mixtes (LF/CRLF)
- Le `NEXT_PUBLIC_API_AUTH_URL` de `services/site` n'est pas passé au build Docker (utilise le fallback prod hardcodé)
- `services/docs` utilise `src/proxy.ts` (renommé depuis `middleware.ts` en Next 16)
