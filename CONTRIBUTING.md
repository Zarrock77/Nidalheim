# Contribuer à Nidalheim (backend)

Ce dépôt est le monorepo backend de **Nidalheim**, projet EIP Epitech (promo 2027).
Le code est **propriétaire, tous droits réservés** ([LICENSE](LICENSE.md)) : le
développement est porté par l'équipe projet et les contributions externes ne sont
pas sollicitées. Toute contribution acceptée le serait sous ce même régime.

Ces règles valent pour toute l'équipe, y compris les mainteneurs.

## Statut et niveau de support

| | |
|---|---|
| Maturité | Beta — périmètre Greenlight F01–F24 |
| Support garanti | Aucun. Pas de SLA, pas d'engagement de réponse |
| Contributions externes | Non sollicitées — projet propriétaire, voir [LICENSE](LICENSE.md). Une issue reste la bienvenue |
| Mainteneurs | *à compléter — 1 à 2 noms, avec leur handle GitHub* |

## Mise en route

Le démarrage complet est décrit dans le [README](README.md#démarrage-rapide).
Deux choses à faire **une seule fois** après le clone :

```bash
./scripts/install-git-hooks.sh          # hook pre-commit gitleaks (obligatoire)
cp infra/.env.example infra/.env        # puis remplir les valeurs
```

Chaque service a son propre `.env.example`. Aucun `.env` réel ne doit être
versionné : `.gitignore` les exclut, le hook `pre-commit` refuse le commit s'il
détecte un secret, et la CI rescanne tout l'historique.

## Branches

| Branche | Rôle |
|---|---|
| `main` | Production. Tout push déclenche build GHCR + déploiement VPS |
| `staging` | Préproduction. Tout push met à jour `~/Nidalheim-staging` sur le VPS |
| `feat/…`, `fix/…`, `docs/…` | Branches de travail, ouvertes depuis `staging` |

**On ne pousse jamais directement sur `main`.** Le chemin est
`feat/ma-feature` → PR vers `staging` → validation → PR `staging` → `main`.

## Commits

Convention [Conventional Commits](https://www.conventionalcommits.org/) :

```
<type>(<portée>): <description à l'impératif, en minuscule>
```

Types utilisés : `feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `style`, `perf`.
Portée : le service touché (`api-game`, `api-auth`, `db`, `site`, `docs`, `infra`).

```
feat(api-game): pousser le niveau du joueur au contexte PNJ
fix(api-auth): rejeter un refresh token révoqué
docs(unreal): documenter les maladies
```

## Pull requests

Une PR est **petite, ciblée, testée et expliquée**. Concrètement :

1. Une issue ou une discussion précède tout changement structurant (schéma DB,
   protocole WebSocket, format JWT, architecture d'un service).
2. La CI doit être verte : typecheck, tests, lint, build, scan de secrets.
3. Un mainteneur relit avant fusion. On ne fusionne pas sa propre PR sans relecture.
4. Un changement qui modifie le comportement utilisateur met à jour la doc
   (`services/docs`) **dans la même PR**.
5. Une modification du protocole partagé client ↔ backend (JWT, endpoints
   `/device/*`, paramètres WebSocket, table `npcs`) exige une PR coordonnée
   côté client UE5 — le client vit sur Perforce, pas ici.

Remplir le [gabarit de PR](.github/PULL_REQUEST_TEMPLATE.md) : ce que ça change,
l'issue liée, ce qui a été testé, l'impact sur la doc.

## Qualité

Avant d'ouvrir une PR, faites tourner localement ce que la CI fera :

```bash
cd services/api-auth && npm ci   && npm test  && npm run build
cd services/api-game && pnpm i   && pnpm typecheck && pnpm test && pnpm build
cd services/site     && pnpm i   && pnpm lint && pnpm build
cd services/docs     && pnpm i   && pnpm lint && pnpm build
cd services/db       && pnpm i   && pnpm exec tsc --noEmit
```

Limites connues, à ne pas aggraver : ESLint ne couvre que `site` et `docs`,
il n'y a pas de Prettier, et les fins de ligne sont mixtes (LF/CRLF).

## Tests

- **Où** : `services/<service>/tests/<module>.test.ts`, un fichier par module testé
  (`chatEngine.test.ts` pour `src/providers/chatEngine.ts`). Jest avec ts-jest, en ESM.
- **Nommage** : `describe` = le module ou la route ; `it` = le comportement attendu, en une phrase
  (« refuse un compte banni »), pas le nom d'une fonction.
- **Quand** : toute modification de comportement apporte ses tests **dans la même PR**. Une correction de bug
  commence par un test qui échoue, puis le correctif le fait passer.
- **Quoi en premier** : le chemin critique, c'est-à-dire ce dont la panne rend le jeu injouable : la voie vocale
  (authentification du WebSocket, moteur de chat, pipeline STT puis LLM puis TTS) et le parcours d'authentification
  (inscription, connexion, refresh, déconnexion).
- **Sans réseau ni clé** : aucun test n'appelle OpenAI, Groq, Deepgram ou Cartesia. On injecte des clients factices,
  et un faux Postgres à état quand le test traverse plusieurs requêtes. Ce que ces faux ne couvrent pas (le SQL
  lui-même, un vrai aller-retour micro vers voix) se vérifie à la main, et la PR le dit.
- **Couverture** : `npm run test:coverage` ou `pnpm test:coverage`. Les **planchers** de `jest.config.cjs` (globaux,
  et par fichier pour le chemin critique) font échouer la CI s'ils ne sont plus tenus. Chacun est fixé au niveau mesuré
  le jour où il a été posé (date en commentaire) : on les **relève** quand on ajoute des tests, on ne les baisse jamais
  pour faire passer une PR.
  Le « global » de Jest ne compte pas les fichiers qui ont leur propre plancher.
- **Un test qui n'a jamais échoué ne prouve rien** : avant de le fusionner, casser volontairement le code qu'il
  protège et vérifier qu'il échoue.

Les objectifs de couverture et leur justification sont dans la note de politique de tests du dépôt Epitech
(`paperase/Objectifs/`) ; ce fichier ne garde que les règles que la CI applique.

## Migrations de base de données

Une modification de `services/db/src/schema.ts` s'accompagne **toujours** de la
migration générée, commitée dans la même PR :

```bash
cd services/db
pnpm generate    # génère la migration
pnpm migrate     # l'applique en local pour vérifier
```

`pnpm push` est réservé au développement local : il contourne les migrations et
ne doit jamais servir sur staging ni en production.

## Sécurité

Une faille ne se signale pas dans une issue publique.
Voir [SECURITY.md](SECURITY.md).

## Décisions

Les décisions techniques se tracent dans les issues et les PR, pas dans les
messages privés. Une feuille de route courte (Now / Next / Later) vit dans les
issues jalonnées.
