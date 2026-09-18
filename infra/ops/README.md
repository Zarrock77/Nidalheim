# Collecteur d'état de l'hôte

Alimente la console `admin.nidalheim.com` en informations sur la machine :
conteneurs, disques, mémoire, paquets apt en attente, certificats TLS,
dépendances npm/pnpm en retard, version déployée.

## Pourquoi un collecteur plutôt qu'un accès direct

Le dashboard est un conteneur web exposé sur Internet. Lui donner de quoi
interroger l'hôte — socket Docker, sudo, SSH — reviendrait à faire de toute
faille de la console une prise de contrôle du serveur ; monter le socket Docker
« en lecture seule » n'y change rien, l'API Docker accepte les écritures sur un
socket monté `:ro`.

Le sens de circulation est donc inversé, et à sens unique :

```
hôte (systemd, root)                      conteneur admin (non-root)
  collect-host-snapshot.sh   ──écrit──▶   /var/lib/nidalheim/ops/host.json
                                               │
                                          lecture seule (montage :ro)
```

La console ne peut rien faire d'autre que lire ce fichier. Elle n'exécute
aucune commande sur le VPS — les mises à jour restent une opération SSH ou un
déclenchement du workflow de déploiement.

Le script lui-même ne modifie rien non plus : `apt-get update` y est désactivé
par défaut (`APT_REFRESH=0`), on se repose sur l'index que le timer `apt-daily`
d'Ubuntu entretient déjà.

## Installation (une fois, sur le VPS)

```bash
cd ~/Nidalheim
# `bash` explicite : le bit d'exécution peut ne pas survivre au clone selon la plateforme.
sudo bash ./infra/ops/install-collector.sh
```

Le script installe `jq` si besoin, crée `/var/lib/nidalheim/ops`, dépose les
quatre units dans `/etc/systemd/system`, active les timers et lance un premier
relevé.

## Cadence

| Unit | Fréquence | Contenu |
|------|-----------|---------|
| `nidalheim-ops-collector.timer` | 10 min | Tout sauf les dépendances (~1 s) |
| `nidalheim-ops-collector-full.timer` | quotidien, 4 h 30 | Ajoute `npm/pnpm outdated` |

Le relevé rapide reprend la dernière valeur connue des dépendances plutôt que
d'afficher un tableau vide trompeur. Au-delà de 25 minutes sans mise à jour, la
console signale l'instantané comme périmé.

## Relevé des dépendances

Les services de production tournent en conteneur : leurs `node_modules`
n'existent pas sur l'hôte. Le relevé se fait donc sur le checkout **staging**
(`DEPS_ROOT=/home/ubuntu/Nidalheim-staging`), où la CI lance un
`pnpm install --frozen-lockfile` à chaque déploiement. Les deux checkouts
suivent les mêmes lockfiles, les versions relevées valent pour la production.

Un service sans `node_modules` apparaît avec un message explicite plutôt qu'en
« tout est à jour ».

## Exploitation

```bash
systemctl list-timers 'nidalheim-ops-*'          # prochaine exécution
systemctl start nidalheim-ops-collector.service  # relevé immédiat
systemctl start nidalheim-ops-collector-full.service
journalctl -u nidalheim-ops-collector.service -n 50
jq . /var/lib/nidalheim/ops/host.json            # lire l'instantané
```

## Variables

| Variable | Défaut | Rôle |
|----------|--------|------|
| `NIDALHEIM_ROOT` | `/home/ubuntu/Nidalheim` | Checkout de production (certificats, git) |
| `DEPS_ROOT` | `$NIDALHEIM_ROOT` | Checkout où relever les dépendances |
| `OUTPUT_DIR` | `/var/lib/nidalheim/ops` | Destination du JSON |
| `CERT_ROOT` | `$NIDALHEIM_ROOT/infra/certbot/conf/live` | Certificats Let's Encrypt |
| `APT_REFRESH` | `0` | `1` pour rafraîchir l'index apt à chaque passage |

## Dépannage

**La console affiche « Aucun snapshot »** — le timer n'est pas actif, ou le
montage manque. Vérifier `systemctl status nidalheim-ops-collector.timer` puis
`docker inspect nidalheim-admin | jq '.[0].Mounts'`.

**Instantané périmé** — le timer est arrêté ou le script échoue :
`journalctl -u nidalheim-ops-collector.service`.

**Conteneurs vides** — le script n'a pas pu joindre le démon Docker ; il tourne
en root, vérifier que `docker.service` est démarré.

**Dépendances en erreur** — le checkout staging n'a pas ses `node_modules` ;
relancer un déploiement sur la branche `staging`.
