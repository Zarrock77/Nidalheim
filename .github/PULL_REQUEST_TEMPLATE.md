## Ce que change cette PR

<!-- Une à trois phrases. Le quoi et le pourquoi, pas le comment. -->

Issue liée : <!-- #123, ou "aucune" si c'est un changement mineur -->

## Type

- [ ] `feat` — nouvelle fonctionnalité
- [ ] `fix` — correction de bug
- [ ] `refactor` — réorganisation sans changement de comportement
- [ ] `docs` — documentation seule
- [ ] `chore` / `test` / `perf` / `style`

## Services touchés

- [ ] `api-auth`
- [ ] `api-game`
- [ ] `db` (schéma / migrations)
- [ ] `site`
- [ ] `docs`
- [ ] `infra`

## Ce qui a été testé

<!-- Commandes lancées, scénarios vérifiés à la main, captures si l'UI change. -->

- [ ] La CI est verte (typecheck, tests, lint, build, scan de secrets)
- [ ] Testé en local
- [ ] Testé sur staging

## Relecture

<!-- Une approbation sans commentaire n'est pas une relecture. Voir CONTRIBUTING.md. -->

- [ ] Relue par un membre **autre que l'auteur** (nom : …), avec au moins un commentaire
- [ ] Les changements demandés en relecture sont faits ou discutés dans la PR

## Points de vigilance

- [ ] **Protocole partagé client ↔ backend modifié** (JWT, `/device/*`, paramètres
      WebSocket, table `npcs`) — une PR coordonnée côté client UE5 est nécessaire
- [ ] **Migration de base** générée et commitée (`pnpm generate`)
- [ ] **Nouvelle variable d'environnement** — ajoutée au `.env.example` du service
      *et* au workflow de déploiement
- [ ] **Documentation mise à jour** (`services/docs`)
- [ ] Aucun secret, aucune donnée réelle dans le diff
