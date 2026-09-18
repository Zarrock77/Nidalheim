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
