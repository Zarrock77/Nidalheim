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
cd services/db       && pnpm i   && pnpm exec tsc --noEmit
```

Limites connues, à ne pas aggraver : ESLint ne couvre que `site` et `docs`,
il n'y a pas de Prettier, et les fins de ligne sont mixtes (LF/CRLF).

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
