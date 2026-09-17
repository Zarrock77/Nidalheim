# Changelog

Toutes les évolutions notables de ce dépôt sont consignées ici.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le
versionnage suit [SemVer](https://semver.org/lang/fr/) : `MAJEUR.MINEUR.CORRECTIF`.

Ce dépôt est un monorepo : une version décrit l'état de **l'ensemble** des
services à un instant donné, pas chaque service séparément. Un tag `vX.Y.Z` sur
`main` correspond aux images GHCR construites à partir du même commit.

Ce que chaque incrément signifie ici :

- **MAJEUR** — rupture du protocole partagé avec le client UE5 (format JWT,
  endpoints `/device/*`, paramètres WebSocket, table `npcs`). Le client doit
  être mis à jour en même temps, sinon il ne se connecte plus.
- **MINEUR** — nouvelle fonctionnalité rétrocompatible.
- **CORRECTIF** — correction de bug, sans changement d'interface.

## [Non publié]

### Ajouté
- `CONTRIBUTING.md`, `SECURITY.md`, gabarits d'issue et de pull request.
- Workflow `ci.yml` : typecheck, tests, lint et build sur chaque pull request.
- `.env.example` pour `api-game`, `db`, `site` et `docs`.
- Ce changelog.

### Modifié
- **Licence** : passage d'Apache-2.0 à propriétaire, tous droits réservés
  (2026-09-17). L'Apache-2.0 reste applicable aux copies obtenues entre le
  24/04/2026 et cette date.
- Déploiement sans registre : les images sont buildées en CI puis transférées
  directement au VPS par SSH. Plus de dépendance à GHCR. Le VPS conserve les
  10 dernières versions de chaque service.

### Sécurité
- Scan de secrets gitleaks : hook `pre-commit` et rescan de tout l'historique en CI.

<!--
Gabarit pour une nouvelle version. Catégories, dans cet ordre :
Ajouté · Modifié · Déprécié · Retiré · Corrigé · Sécurité

## [0.1.0] — AAAA-MM-JJ

### Ajouté
- …
-->
