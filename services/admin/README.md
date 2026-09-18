# admin — console d'administration

`admin.nidalheim.com`. Next.js 16 App Router, accès réservé aux comptes dont le
rôle est `admin`.

## Ce que la console fait

| Page | Contenu |
|------|---------|
| Vue d'ensemble | Sondes de santé des quatre services, population, activité sur 14 jours, résumé hôte et certificats |
| Joueurs | Recherche et filtres, fiche détaillée (profil, quêtes, dialogues PNJ, sessions), modération |
| Infrastructure | Conteneurs, disques, mémoire, paquets apt en attente, dépendances en retard, certificats, PNJ configurés |
| Journal | Toutes les écritures passées par la console, avec auteur, cible, motif et IP |

## Ce que la console ne fait pas

Elle **n'exécute aucune commande sur le VPS**. Pas de socket Docker, pas de
sudo, pas de SSH : le conteneur ne monte qu'un fichier JSON en lecture seule,
écrit par le collecteur systemd de l'hôte (voir `infra/ops/README.md`).

Les mises à jour — `apt upgrade`, `docker compose up`, montée de version des
dépendances — restent des opérations SSH ou un déclenchement du workflow de
déploiement. La console les *constate*, elle ne les *déclenche* pas.

## Modération disponible

Suspension temporaire (avec échéance qui se lève d'elle-même), bannissement,
réactivation, révocation des sessions, réinitialisation du mot de passe,
promotion ou rétrogradation d'administrateur, suppression RGPD.

Garde-fous appliqués côté `api-auth`, pas seulement dans l'interface :

- aucune action sur son propre compte ;
- refus de sanctionner, rétrograder ou supprimer le dernier admin actif ;
- toute sanction coupe immédiatement les sessions, sinon l'access token resterait
  valide jusqu'à quinze minutes ;
- le rôle est relu en base à chaque requête, le JWT ne suffit pas.

La suppression RGPD conserve la ligne `users` — la supprimer emporterait quêtes
et historique en cascade — mais écrase identifiants et mot de passe et efface
les dialogues. La confirmation exige de saisir le pseudo exact.

## Architecture

```
navigateur ──▶ nginx ──▶ nidalheim-admin (Next.js, :3005)
                              │
                              ├──▶ api-auth /admin/*   (bearer de session)
                              ├──▶ sondes HTTP internes des services
                              └──▶ /var/lib/nidalheim/ops/host.json (:ro)
```

Le dashboard n'ouvre jamais de connexion directe à PostgreSQL : toute lecture
comme toute écriture repasse par `api-auth`, qui revalide le rôle et journalise.

La session NextAuth dure plus longtemps que l'access token (15 min) : le
callback `jwt` fait tourner le refresh token une minute avant l'échéance. Si la
rotation échoue — compte sanctionné, sessions révoquées — la console l'affiche
et invite à se reconnecter.

## Développement

```bash
pnpm install
pnpm dev     # :3005
pnpm build
pnpm lint
```

Créer un `.env.local` :

```
AUTH_SECRET=<openssl rand -base64 48>
AUTH_API_URL=http://localhost:3001
HOST_SNAPSHOT_PATH=./host.json          # un JSON d'exemple suffit
PROBE_API_AUTH_URL=http://localhost:3001/health
PROBE_API_GAME_URL=http://localhost:3002/health
PROBE_SITE_URL=http://localhost:3000/
PROBE_DOCS_URL=http://localhost:3004/login
```

Sans `HOST_SNAPSHOT_PATH` valide, la page Infrastructure affiche simplement
l'absence d'instantané — elle ne casse pas.

## Variables en production

| Variable | Rôle |
|----------|------|
| `ADMIN_AUTH_SECRET` | Secret NextAuth, **distinct** de celui des docs : un cookie de session documentation ne doit pas ouvrir la console |
| `AUTH_API_URL` | `http://nidalheim-api-auth:3001` |
| `AUTH_URL` | `https://admin.nidalheim.com` |
| `HOST_SNAPSHOT_PATH` | `/var/lib/nidalheim/ops/host.json` |
| `PROBE_*_URL` | Surcharge des cibles de sonde, sinon noms du réseau Docker |
