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

## Suivi des tâches : le GitHub Project

Ces règles sont **les mêmes** dans le `CONTRIBUTING.md` du dépôt Epitech, de ce dépôt et du client. Celui du
dépôt Epitech (https://github.com/EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz/blob/main/CONTRIBUTING.md) fait foi ; ce dépôt n'ajoute que ce qui concerne le code (branches, commits, PR,
qualité). Le tracker est le **GitHub Project « Nidalheim »** (https://github.com/orgs/EpitechPromo2027/projects/1988) : **aucune issue ne se crée sur ce dépôt**.

- **Toute tâche a son issue**, créée avec un formulaire du tracker (issues vierges désactivées) **avant** de commencer.
- **Méthode Scrum (depuis le 2026-10-28)** : champ de Project `ScrumType` (Epic, User-Story, Task, Bug) et sous-issues natives Epic → User-Story → Task. Une epic regroupe des user stories (« En tant que… je veux… afin de… » + critères d'acceptation) ; **chaque story est découpée en une liste de tâches**. Titres préfixés `Epic:` et `US:` (exception à la règle du titre impératif) ; le Type natif d'une epic ou d'une story est Feature.
- **Sprints de 2 semaines, jeudi à jeudi**, champ `Sprint` du Project (Sprint 1 = 16–30 oct 2025 ; Sprint 28 = 29 oct–12 nov 2026). Le `Sprint` se pose sur la **story**, pas sur ses tâches, et **une story tient dans un seul sprint**. Point d'équipe chaque jeudi.
- **Une nouvelle tâche se range sous une story du sprint en cours**, elle-même sous une epic. Si aucune story du sprint en cours ne convient, la créer (Type Feature, `ScrumType` User-Story, `Sprint` = sprint en cours, la tâche dans ses critères d'acceptation) sous l'epic la plus proche, ou créer l'epic. Jamais sous une story sans sprint ou d'un sprint passé. La story se ferme quand toutes ses tâches sont closes.
- **Jeudi à jeudi** : une issue commence un jeudi et finit un jeudi (une semaine ou un multiple). Une date externe qui n'est pas un jeudi → échéance interne le jeudi d'avant.
- **Board** : Backlog → To Do (= cette semaine, assigné et dates obligatoires) → In Progress → In Review → Done. **Pas de milestones.** Une seule Priority (Urgent, High, Medium, Low), celle de l'issue ; Priority, Effort et dates sont des champs natifs de l'issue.
- **Un Type natif** (Feature, Bug ou Task ; `docs` et `research` sont des labels posés sur une Task) + **au moins un label `area:`** (gameplay, world, ui, art, voice, ai, backend, infra, web, project). Drapeaux : `security`, `extension`, `blocked`.
- **Titre** en anglais, à l'impératif, sans emoji ni préfixe de périmètre, 70 caractères au plus ; un « Done when » vérifiable.
- **Clôture** : backend = PR relue par un autre membre, avec `Closes EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#N` ; client (Perforce) = aucune fermeture automatique, l'URL de l'issue va dans la description du changelist et l'issue se ferme à la main avec le numéro de CL (`CL 347`).
- **Issues closes : archivées, jamais supprimées.** Failles de sécurité : jamais dans une issue, voir `SECURITY.md`.

## Branches

| Branche | Rôle |
|---|---|
| `main` | Production. Tout push déclenche le build des images (sans registre, envoyées au VPS par SSH) + déploiement VPS |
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

1. Une issue du tracker précède tout changement (créée avant de commencer) ; une discussion suffit en plus pour un changement structurant (schéma DB,
   protocole WebSocket, format JWT, architecture d'un service). La PR cite l'issue (`Closes EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#N`).
2. La CI doit être verte : typecheck, tests, lint, build, scan de secrets.
3. Un membre de l'équipe **autre que l'auteur** relit avant fusion, avec au moins un commentaire. On ne fusionne
   jamais sa propre PR sans relecture : voir « Relecture de code » ci-dessous.
4. Un changement qui modifie le comportement utilisateur met à jour la doc
   (`services/docs`) **dans la même PR**.
5. Une modification du protocole partagé client ↔ backend (JWT, endpoints
   `/device/*`, paramètres WebSocket, table `npcs`) exige une PR coordonnée
   côté client UE5 — le client vit sur Perforce, pas ici.

Remplir le [gabarit de PR](.github/PULL_REQUEST_TEMPLATE.md) : ce que ça change,
l'issue liée, ce qui a été testé, l'impact sur la doc.

## Relecture de code

Aucune PR n'est fusionnée sans relecture par un membre de l'équipe autre que son auteur. Une approbation sans le
moindre commentaire n'est pas une relecture : il faut dire ce qu'on a regardé, ce qui est bien, ce qui doit changer.

- **Le jeudi**, jour de la réunion d'équipe : relecture de toutes les PR ouvertes. Chaque relecteur laisse ses commentaires
  dans la PR ; l'auteur répond ou corrige ; la fusion se décide après, jamais avant. (Choix de l'équipe ; le mentor avait cité
  le mercredi.)
- **Qui relit** : un autre membre que l'auteur, à tour de rôle. Un rappel automatique est posté le jeudi matin sur
  les PR qui n'ont pas encore de relecteur (`.github/workflows/review-reminder.yml`).
- **Ce qui compte comme relu** : une approbation d'un autre membre, **sur le dernier commit**, **avec un commentaire**.
  La vérification « Relecture par un autre membre » (`.github/workflows/review-gate.yml`) le contrôle à chaque relecture et
  à chaque nouveau commit : un commit poussé après l'approbation exige une nouvelle relecture.
- **Ce que le relecteur regarde** : le comportement (les tests prouvent-ils ce que la PR affirme ?), le chemin critique
  touché, les secrets, la documentation mise à jour, et les tests qui échouent bien quand on casse le code.
- **Garder la trace** : les commentaires restent dans l'historique de la PR. Quand une relecture fait changer le code
  avant la fusion, le dire dans la PR : c'est la preuve qu'elle a servi.

> **Réglage de dépôt à décider par l'équipe** : la vérification « Relecture par un autre membre » n'empêche la fusion que
> si elle est ajoutée aux « Require status checks to pass » de la protection de branche (Settings, Branches, `main` et
> `staging`). Sans ce réglage, elle rend l'absence de relecture visible sans la bloquer. Il n'est pas activé : un mainteneur
> seul ne pourrait plus fusionner ses propres PR, il faut donc que les relecteurs aient accès au dépôt.

## Qualité

Avant d'ouvrir une PR, faites tourner localement ce que la CI fera :

```bash
cd services/api-auth && npm ci   && npm test  && npm run build
cd services/api-game && pnpm i   && pnpm typecheck && pnpm test && pnpm build
cd services/site     && pnpm i   && pnpm lint && pnpm build
cd services/docs     && pnpm i   && pnpm lint && pnpm build
cd services/admin    && pnpm i   && pnpm lint && pnpm build
cd services/db       && pnpm i   && pnpm exec tsc --noEmit
```

Limites connues, à ne pas aggraver : ESLint ne couvre que `site`, `docs` et `admin`,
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
messages privés. Le plan de travail vit dans les sprints du GitHub Project (voir « Suivi des tâches »).
