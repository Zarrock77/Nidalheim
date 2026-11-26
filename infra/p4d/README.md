# p4d — serveur Perforce (assets UE5)

Stack Docker séparée du reste de `infra/`. Le conteneur tourne en tant
qu'utilisateur système `perforce` (voir `Dockerfile`).

## Démarrage

```bash
cp .env.example .env   # puis renseigner DISCORD_WEBHOOK_URL
docker compose up -d --build
```

> Ce stack n'est **pas** couvert par `.github/workflows/deploy.yml` : le job
> `deploy-production` ne fait `docker compose up -d` que dans `infra/`. Toute
> modification ici doit être appliquée à la main sur la machine qui héberge p4d.

`--build` est nécessaire après toute modification du `Dockerfile` ou de
`scripts/` : le script de notification est **copié dans l'image**, il n'est plus
monté depuis l'hôte.

## Notification Discord sur submit

`scripts/notify_discord.sh` est copié dans l'image à `/opt/scripts/notify_discord.sh`
(mode `555`). Il lit `DISCORD_WEBHOOK_URL` dans l'environnement du conteneur —
les triggers héritent de l'environnement de `p4d`, qui est PID 1.

Le script sort toujours en `0` : une notification en échec ne bloque jamais un submit.

### Déclarer le trigger

La table des triggers n'est **pas** versionnée : elle vit dans la base p4d. À faire
une fois, en tant qu'utilisateur `super` :

```bash
docker exec -it p4d p4 -p ssl:1666 trust -y
docker exec -it p4d env P4EDITOR=/usr/bin/nano p4 -p ssl:1666 -u <super> triggers
```

Ligne à ajouter sous `Triggers:` (indentation par une tabulation ou des espaces) :

```
	discord-submit change-commit //... "/opt/scripts/notify_discord.sh %change% %user% %client%"
```

Vérifier ensuite :

```bash
docker exec p4d p4 -p ssl:1666 -u <super> triggers -o
```

### Tester sans submit

```bash
docker exec p4d /opt/scripts/notify_discord.sh 1234 testuser testworkspace
```

Un message doit apparaître dans le salon Discord. Sinon, l'erreur est imprimée sur
stderr (webhook absent, curl en échec).

### Diagnostic si le trigger ne part pas

```bash
docker exec p4d ls -l /opt/scripts/notify_discord.sh        # présent, exécutable ?
docker exec p4d printenv DISCORD_WEBHOOK_URL                # variable injectée ?
docker exec p4d p4 -p ssl:1666 -u <super> triggers -o       # trigger bien enregistré ?
docker logs p4d --tail 50                                   # stderr du trigger
```

Le `%change%` du type `change-commit` n'est disponible qu'après validation du
changelist ; un `change-submit` bloquerait le submit si le script échouait.

## Revue de code : P4 Code Review (Swarm)

Issue : `EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#456`. Swarm
(image `perforce/helix-swarm`, ex-Helix Swarm) donne aux changelists du client UE5
l'équivalent d'une pull request : on **shelve**, on ouvre une revue, un collègue
commente et approuve, puis on `p4 submit`. Il n'y a pas de licence Swarm ; la limite
gratuite (5 utilisateurs, 20 workspaces) est celle de Helix Core.

Deux services dans le même compose : `swarm` (tag figé `2026.4`) et `swarm-redis`.
Les secrets sont dans `.env.swarm`, **séparé de `.env`** : `p4d` charge tout son
`.env` dans son environnement, que ses triggers héritent.

### Mise en place (une fois)

1. Avoir un utilisateur `super` sur p4d (celui des triggers convient).
2. `cp .env.swarm.example .env.swarm`, puis renseigner `P4D_SUPER_PASSWD` et
   `SWARM_PASSWD`. `SWARM_USER` doit être admin ou super. Il vaut `super` par défaut,
   donc `SWARM_PASSWD` = `P4D_SUPER_PASSWD` : la licence gratuite (5 utilisateurs) est
   pleine, et le compte `swarm` que l'image crée sinon serait refusé (`over license
   quota`). Libérer une place ou passer à une licence payante permettrait un compte dédié.
3. `docker compose up -d --no-deps swarm swarm-redis` (pas de `--build` : l'image est tirée du Hub ; `--no-deps` évite de toucher à p4d, voir plus bas).
4. L'image installe l'extension Swarm dans p4d au premier démarrage. À vérifier :
   `docker logs p4d-swarm --tail 50`, puis `p4 extension --list --type extensions`.

### Accès

Swarm n'écoute que sur `127.0.0.1:8081` de la machine hôte, **sans TLS** : les
identifiants sont ceux de Perforce, ils ne doivent pas traverser Internet en clair.
Au choix, un tunnel `ssh -L 8081:127.0.0.1:8081 <hôte>` puis `http://localhost:8081`,
ou un reverse proxy TLS devant (non fourni : à ajouter dans le nginx de l'hôte).

### Workflow de revue

```bash
p4 shelve -c <CL>           # met les modifs de côté, sans submit
```

Dans Swarm : *New review* depuis le changelist shelvé, ajouter les relecteurs,
commenter sur le diff, approuver. Puis `p4 submit -c <CL>`.

### Ticket de Swarm : sans délai, sinon tout submit est refusé

Swarm ne garde pas le mot de passe de `SWARM_USER` mais un **ticket**, écrit dans `data/config.php`
au premier démarrage. Si ce compte n'appartient à aucun groupe à délai long, le ticket dure 12 h.
Passé ce délai, **chaque `p4 submit` de toute l'équipe est refusé** :

```
'swarm' validation failed: ChangeSubmit error: Swarm workflow validation failed. Contact your administrator.
```

Ce n'est pas une règle de revue : l'extension interroge Swarm à chaque submit, et Swarm ne peut plus
parler à p4d. C'est arrivé du 2026-11-20 20:58 UTC (12 h après la mise en service) au 2026-11-26.
Le journal d'installation l'annonçait (`configure-swarm.log` : « We recommend you add this user to a
group with a longer timeout »). L'image ne crée le groupe `swarm-group` que si elle crée elle-même le
compte, ce qui n'est pas le cas ici (`super` existant).

Diagnostic :

```bash
docker exec p4d-swarm grep -c 'session has expired' /opt/perforce/swarm/data/log
```

Correctif (appliqué le 2026-11-26) : groupe `swarm-group` à `Timeout: unlimited` contenant `super`,
nouveau ticket, rechargement. Le mot de passe est déjà dans l'environnement du conteneur : il n'est
ni saisi ni affiché.

```bash
docker exec p4d-swarm cp -p /opt/perforce/swarm/data/config.php /opt/perforce/swarm/data/config.php.bak
docker exec p4d-swarm bash -c '
P4="p4 -p $P4D_PORT -u super"
echo "$P4D_SUPER_PASSWD" | $P4 login >/dev/null
$P4 group -o swarm-group | sed "s/^Timeout:.*/Timeout:\tunlimited/" | awk "/^Users:/{print;print \"\tsuper\";next}1" | $P4 group -i
T=$(echo "$P4D_SUPER_PASSWD" | $P4 login -ap | grep -E "^[0-9A-F]{32}$")
sed -i "s/\(.password. => .\)[0-9A-F]*/\1$T/" /opt/perforce/swarm/data/config.php
rm -rf /opt/perforce/swarm/data/cache/*'
docker restart p4d-swarm   # Swarm garde l'ancienne config en mémoire ; ne touche pas à p4d
```

- **Redémarrer seul ne répare rien** : `data/` est un volume persistant et le script de démarrage
  saute le login quand `config.php` existe.
- `supervisorctl restart apache2` dans le conteneur laisse Apache hors de la surveillance de
  supervisor (`FATAL`) : préférer `docker restart p4d-swarm`.
- Conséquence assumée : comme `super` est aussi le compte de Swarm (licence pleine), **les tickets de
  `super` n'expirent plus**. Un compte `swarm` dédié, si une place se libère, permettrait de revenir
  à un délai normal pour `super`.

### Limites connues

- **Swarm tourne avec les droits super** (exigence de Swarm), ici ceux du compte `super` :
  quiconque accède au conteneur ou à `.env.swarm` les obtient.
- Le conteneur `p4d` en service date du 2026-09-13 et ne porte pas `DISCORD_WEBHOOK_URL`
  (constaté le 2026-11-19) : le compose actuel ne l'a jamais recréé. **Ne jamais lancer
  `docker compose up -d` sans nom de service ici** ; pour Swarm, utiliser
  `docker compose up -d --no-deps swarm swarm-redis`, qui laisse p4d tranquille.
- `SWARM_HOST=swarm` : p4d rappelle Swarm par ce nom, valable seulement sur le
  réseau du compose. Un p4d hors de ce compose exigerait un nom joignable.
- La page Docker Hub cite `P4_SUPER_PASSWD` dans son texte et `P4D_SUPER_PASSWD`
  dans son tableau ; le tableau et l'exemple `.env` font foi ici.
- **Non vérifié en conditions réelles** : le démarrage contre le p4d de production
  (version, SSL, extension), et l'accès réseau. Tester d'abord sur une copie.
