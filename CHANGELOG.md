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
- **Habitants d'Eikstad, Skogby, Elvdal et Frosthaug** (`db`, `api-game`, extension
  hors périmètre bêta) : quatorze habitants de plus, avec l'IA et un grognement
  (`0024_village_residents`). La description de Hrafnborg ne cite plus ses statues,
  retirées du jeu, et le situe au sud-ouest de Nidalheim comme la boussole du jeu.
- **Habitants de Hrafnborg** (`api-game`, `db`, extension hors périmètre bêta) :
  le bourg des marchands a six habitants, qui répondent avec l'IA et grognent
  (`0023_hrafnborg`). `village_state` annonce désormais les habitants de tous les
  villages, et chacun ne connaît que les lieux et les gens du sien.
  Rétrocompatible : un client sans ces habitants les ignore.
- **Grognements des habitants secondaires** (`api-game`, `db`, extension hors
  périmètre bêta) : les neuf gardes de Nidalheim répondent toujours avec l'IA,
  mais un grognement remplace leur synthèse vocale (`npcs.grunt`, migration
  `0022_npc_grunts`). Olaf, Sigrid, Ragnvald et Gunnar gardent leur vraie voix.
  Rétrocompatible : le client n'a rien à changer.
- **Quêtes vers les donjons de montagne** (`api-game`) : nouveau message
  `dungeon_quest` sur `/text`. Le client donne le lieu, le LLM écrit la quête
  qu'un garde confiera ; une quête de secours prend le relais si le LLM échoue.
  Rétrocompatible : un ancien client ne l'envoie pas.
- **Remèdes de Sigrid** (`api-game`, `db`, extension hors périmètre bêta) :
  la sorcière devient villageoise (`0021_sigrid_villager`) et demande des plantes
  pour soigner un malade (`dungeon_quest` avec une `quantity`). Une mission peut
  porter un `giver` : elle n'est confiée et reprise que par ce PNJ, et reste
  ouverte à côté de celle des gardes. `mission_sync` accepte `objectiveQuantity` : une mission
  n'est validée que lorsque le compte y est (1 par défaut, comme avant).
- **Le malade de Sigrid a un nom** (`api-game`, extension hors périmètre bêta) :
  `dungeon_quest` et `mission_sync` acceptent un `patient`. La quête nomme ce
  villageois ; lui se sait alité puis guéri, les autres savent pourquoi son poste
  est vide. Rien en base, et un ancien client ne l'envoie pas.
- **`services/admin`** : console d'administration `admin.nidalheim.com`
  (Next.js 16, accès réservé au rôle `admin`). Santé des services, population
  et activité, fiche joueur, état de l'infrastructure, journal d'audit.
  La console est en **lecture seule sur l'infrastructure** : elle n'exécute
  aucune commande sur le VPS.
- **`infra/ops/`** : collecteur d'état de l'hôte piloté par systemd. Il écrit un
  instantané JSON que la console monte en lecture seule — conteneurs, disques,
  mémoire, paquets apt en attente, certificats TLS, dépendances en retard.
  Installation : `sudo bash ./infra/ops/install-collector.sh`.
- **Modération des comptes** dans `api-auth` (`/admin/*`, réservé au rôle
  `admin`, rôle relu en base à chaque requête) : suspension avec échéance,
  bannissement, révocation des sessions, réinitialisation de mot de passe,
  changement de rôle, suppression RGPD par anonymisation.
- Table `admin_audit_log` : toute écriture d'administration y est tracée.
- **Passkeys (WebAuthn)** sur `api-auth` et le site : connexion sans mot de
  passe ni identifiant, avec `residentKey` et `userVerification` à `required`.
  Liée à l'origine, donc insensible au hameçonnage. Enrôlement, renommage et
  révocation depuis `/settings/security`.
- **Double authentification TOTP** (RFC 6238) et dix codes de secours à usage
  unique. Seed chiffré en AES-256-GCM, anti-rejeu par mémorisation du dernier
  pas de temps accepté. Révocation possible depuis la console, journalisée.
- **Second facteur obligatoire pour les comptes `admin`** : sans TOTP confirmé ni
  passkey, les routes `/admin/*` répondent `403` et la console affiche un écran
  d'enrôlement au lieu du tableau de bord. La connexion, elle, reste ouverte —
  sans quoi un administrateur non équipé ne pourrait plus aller s'enrôler.
  `ADMIN_MFA_REQUIRED=false` lève l'exigence en cas d'urgence.
- **Limitation de débit** sur `/login`, `/mfa/verify` et `/webauthn/login/*`,
  jusqu'ici absente.
- Tables `webauthn_credentials`, `webauthn_challenges`, `user_mfa`,
  `mfa_backup_codes` et `mfa_challenges` (migration `0008`).
- Suites de tests `totp`, `secretBox`, `mfa-routes` et `webauthn-routes` :
  les six vecteurs de la RFC 6238, la détection d'altération du chiffre,
  l'anti-rejeu, l'usage unique des codes de secours et les gardes de routes.
- Suite de tests `admin-guard` : chacune des dix routes `/admin/*` est vérifiée
  sans jeton, avec un jeton invalide et avec un compte non admin ; un jeton
  portant `role: "admin"` est rejeté si le compte est banni ou supprimé en base.
- `CONTRIBUTING.md`, `SECURITY.md`, gabarits d'issue et de pull request.
- Workflow `ci.yml` : typecheck, tests, lint et build sur chaque pull request.
- `.env.example` pour `api-game`, `db`, `site` et `docs`.
- Ce changelog.

### Modifié
- **`POST /login` a désormais deux issues** : le couple de jetons habituel, ou
  `{ mfaRequired: true, mfaToken }` si le compte a un second facteur confirmé.
  Les comptes sans second facteur ne voient aucun changement, et le client UE5
  n'est pas concerné — il passe par le Device Authorization Grant.
- **Licence** : passage d'Apache-2.0 à propriétaire, tous droits réservés
  (2026-09-17). L'Apache-2.0 reste applicable aux copies obtenues entre le
  24/04/2026 et cette date.
- Déploiement sans registre : les images sont buildées en CI puis transférées
  directement au VPS par SSH. Plus de dépendance à GHCR. Le VPS conserve les
  10 dernières versions de chaque service.
- `POST /login` répond désormais `403` avec le statut du compte lorsque
  celui-ci est suspendu ou banni, au lieu de `401`. Une suspension arrivée à
  échéance se lève d'elle-même à la connexion suivante.
- `GET /health` d'`api-auth` vérifie la base et répond `503` si elle est
  injoignable, pour que la console distingue « service debout » de « service
  debout mais base morte ».

### Corrigé
- **Un villageois n'oublie plus le début d'une longue discussion** : au-delà de
  12 échanges sans pause, les premières répliques (le nom du joueur, par
  exemple) disparaissaient avant d'être notées dans son journal. Il note aussi
  bien plus sûrement ce que le joueur lui dit de lui-même.
- **Les villageois se souviennent plus longtemps du joueur** : ils relisent
  leurs 40 dernières notes de journal au lieu de 12 (extension).
- **Un PNJ n'oublie plus un échange quand la base de données flanche** : la
  réplique du joueur est enregistrée avant l'appel au LLM, celle du PNJ après,
  et une écriture qui échoue est retentée trois fois avant d'être abandonnée.

### Sécurité
- Scan de secrets gitleaks : hook `pre-commit` et rescan de tout l'historique en CI.

<!--
Gabarit pour une nouvelle version. Catégories, dans cet ordre :
Ajouté · Modifié · Déprécié · Retiré · Corrigé · Sécurité

## [0.1.0] — AAAA-MM-JJ

### Ajouté
- …
-->
