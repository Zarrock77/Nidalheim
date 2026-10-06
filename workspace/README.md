# workspace/

Copies versionnées des deux fichiers qui vivent à la **racine du dossier de travail** `Nidalheim/`
(le dossier qui contient `backend/` et `client/`). Cette racine n'est ni un dépôt Git ni un workspace
Perforce : sans ces copies, un nouvel arrivant n'aurait aucun moyen de les récupérer.

| Fichier | Rôle |
|---|---|
| `CLAUDE.md` | Règles du workspace lues par Claude Code à la racine : où lire en premier, Git côté `backend/`, Perforce côté `client/`, cycle d'une tâche, périmètre beta, documentation et tests. |
| `.mcp.json` | Déclare les deux serveurs MCP HTTP d'Unreal (`unreal-mcp` sur `127.0.0.1:8000`, `nwiro-integration-kit` sur `127.0.0.1:5353`). Ils ne répondent que si l'éditeur UE est ouvert avec les plugins chargés. Aucun secret. |

## Les poser

Depuis `Nidalheim/` (voir la page « Démarrage du workspace » de la doc interne) :

```bash
cp backend/workspace/CLAUDE.md CLAUDE.md
cp backend/workspace/.mcp.json .mcp.json
```

## Les garder à jour

La copie de travail est celle de la racine ; **ce dossier en est le miroir versionné**. Quand le fichier
de la racine change, mettre à jour la copie ici **dans la même PR**, sinon un nouvel arrivant récupère une
règle périmée. Une divergence est un défaut de doc : la corriger plutôt que de la laisser.

N'y mettre jamais de secret (clé d'API, jeton) : ce dossier est dans le dépôt.
