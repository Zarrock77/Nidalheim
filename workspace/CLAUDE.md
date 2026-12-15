# CLAUDE.md

Ce fichier guide Claude Code (claude.ai/code) à la racine du workspace **Nidalheim** : jeu action-aventure semi-open world nordique sur UE5, dont le cœur est une IA cloud qui génère quêtes contextuelles et dialogues PNJ vocalisés en temps réel (EIP Epitech, 2025/2026).

## Architecture du workspace

Le workspace se résume à **deux sous-projets**, chacun avec son propre `CLAUDE.md` exhaustif. Ce fichier ne les duplique pas.

**Règle obligatoire (session ouverte depuis la racine)** : avant toute lecture, recherche ou modification dans `client/`, lire d'abord `client/CLAUDE.md` en entier, puis le `CLAUDE.md` du dossier touché (son index dit lequel : `Source/Nidalheim/`, `Source/Nidalheim/Village/`, `Tools/Environment/PCG/`…) ; idem pour `backend/` avec `backend/CLAUDE.md`. Une tâche qui touche les deux (protocole partagé) exige de lire les deux. Ne pas se fier au chargement automatique : il est paresseux pour les sous-dossiers. Si le fichier a déjà été lu dans la session, ne pas le relire.

```
client/    Jeu UE5 (C++/Blueprint)             → Perforce Helix Core   → client/CLAUDE.md
backend/   Monorepo services + infra (Node/TS) → dépôt Git GitHub      → backend/CLAUDE.md
```

| Sous-projet | Versionning | Particularités |
|---|---|---|
| `client/` | **Perforce** (assets binaires UE5). Pas de `.git`. | Fichiers read-only tant que `p4 edit <file>` n'a pas été lancé. |
| `backend/` | **Git** (dépôt GitHub, branche `main` en auto-deploy). | Branches `feat/…` → PR vers `staging` → PR vers `main`. |

**Ne jamais lancer de commande `git` depuis `client/` ni `p4` depuis `backend/`.**

Question sur le gameplay UE5, les PNJ, le GAS, l'auth client ou le chat WebSocket → `client/CLAUDE.md`. Question sur `api-auth`, `api-game`, `db`, `site`, `docs`, `admin`, Docker, CI/CD, déploiement → `backend/CLAUDE.md`.

## Couplage client ↔ backend

Toute modification du protocole partagé exige une coordination des deux côtés, dans la même unité de travail :

- **JWT HS256** signé avec un `JWT_SECRET` partagé entre `api-auth` et `api-game`.
- **Device Authorization Grant (RFC 8628)** : endpoints `/device/*` de `api-auth`, consommés par `UNidalheimAuthSubsystem`.
- **WebSocket PNJ** : `wss://api-game.nidalheim.com/{text,audio}?token=<JWT>&npc=<id>`, consommé par `ANidalheimNPCCharacter`.
- **Table `npcs`** (Postgres, schéma `services/db`) : `system_prompt` / `voice_id` / `llm_model` par PNJ. Un nouveau PNJ = un INSERT côté DB + le même `NpcId` côté `ANidalheimInGameNPC`.

Pour pointer le client vers un backend local : `client/Config/DefaultGame.ini`, section `[Nidalheim]` (voir `client/CLAUDE.md`).

## Gestion des tâches : le GitHub Project

**Toute la gestion des tâches passe par le GitHub Project de l'équipe**, rattaché au dépôt Epitech `EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz` (le tracker : il couvre client **et** backend). Pas de liste de tâches ailleurs (fichiers, notes, TODO dans le code).

Le tracker, ses règles et leurs sources de vérité :

- **Le GitHub Project « Nidalheim » #1988** (https://github.com/orgs/EpitechPromo2027/projects/1988) est le **seul tracker**, client et backend, rattaché au dépôt `EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz`.
- **Le `CONTRIBUTING.md` du dépôt Epitech** (https://github.com/EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz/blob/main/CONTRIBUTING.md) **fait foi** pour la norme du tracker. `client/CONTRIBUTING.md` et `backend/CONTRIBUTING.md` la reprennent à l'identique et n'ajoutent que ce qui est propre à leur dépôt (Perforce pour le client ; branches, commits, PR et qualité pour le backend). Ne pas la réinventer.
- **Formulaires d'issue** : ceux du dépôt Epitech (`.github/ISSUE_TEMPLATE/`, issues vierges désactivées). **Gabarit de PR** du backend : `backend/.github/PULL_REQUEST_TEMPLATE.md`, à remplir à chaque PR.

### Le cycle d'une tâche

1. **Avant de commencer** : créer l'issue avec le formulaire du tracker (problème, proposition, services touchés, impact, « Done when » vérifiable), `ScrumType` = Task, **et la rattacher en sous-issue à une `US:` du sprint en cours** (champ `Sprint` du Project, itération qui contient la date du jour), elle-même sous-issue d'une `Epic:`. Pas de story du sprint en cours qui convienne → la créer (Type Feature, `ScrumType` User-Story, `Sprint` = sprint en cours, « En tant que… je veux… afin de… » + critères d'acceptation = ses tâches) sous l'epic existante la plus proche, ou sous une nouvelle `Epic:` si aucune ne convient. Ne pas rattacher à une story sans sprint ou d'un sprint passé. Quand toutes ses tâches sont closes, fermer la story (Done).
2. **Pendant** : commenter uniquement ce qui change la donne (hypothèse invalidée, mesure qui oriente la solution, blocage). L'issue porte le **pourquoi** et les alternatives écartées ; le commit porte le **quoi** et le **comment**.
3. **À la fin** : fermer par la PR ou le commit. Côté `backend/`, un commit ferme l'issue du tracker avec `Closes EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#N`. Côté `client/` (Perforce), il n'y a pas de fermeture automatique : fermer à la main en citant le numéro de changelist.

### Norme du tracker (résumé)

- **Toute tâche a son issue**, créée avec un formulaire du tracker (issues vierges désactivées) **avant** de commencer.
- **Méthode Scrum (depuis le 2026-10-28)** : champ de Project `ScrumType` (Epic, User-Story, Task, Bug) et sous-issues natives Epic → User-Story → Task. Une epic regroupe des user stories (« En tant que… je veux… afin de… » + critères d'acceptation) ; **chaque story est découpée en une liste de tâches**. Titres préfixés `Epic:` et `US:` (exception à la règle du titre impératif) ; le Type natif d'une epic ou d'une story est Feature.
- **Sprints de 2 semaines, jeudi à jeudi**, champ `Sprint` du Project (Sprint 1 = 16–30 oct 2025 ; Sprint 28 = 29 oct–12 nov 2026). Le `Sprint` se pose sur la **story**, pas sur ses tâches, et **une story tient dans un seul sprint**. Point d'équipe chaque jeudi.
- **Jeudi à jeudi** : une issue commence un jeudi et finit un jeudi (une semaine ou un multiple). Une date externe qui n'est pas un jeudi → échéance interne le jeudi d'avant.
- **Board** : Backlog → To Do (= cette semaine, assigné et dates obligatoires) → In Progress → In Review → Done. **Pas de milestones.** Une seule Priority (Urgent, High, Medium, Low), celle de l'issue ; Priority, Effort et dates sont des champs natifs de l'issue.
- **Un Type natif** (Feature, Bug ou Task ; `docs` et `research` sont des labels posés sur une Task) + **au moins un label `area:`** (gameplay, world, ui, art, voice, ai, backend, infra, web, project). Drapeaux : `security`, `extension`, `blocked`.
- **Titre** en anglais, à l'impératif, sans emoji ni préfixe de périmètre, 70 caractères au plus ; un « Done when » vérifiable.
- **Clôture** : backend = PR relue par un autre membre, avec `Closes EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz#N` ; client (Perforce) = aucune fermeture automatique, l'URL de l'issue va dans la description du changelist et l'issue se ferme à la main avec le numéro de CL (`CL 347`).
- **Issues closes : archivées, jamais supprimées.** Failles de sécurité : jamais dans une issue, voir `SECURITY.md`.

### Où créer l'issue

Le dépôt Epitech (`EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz`) est le tracker de l'équipe pour **client et backend**. Le dépôt de code du backend (`Zarrock77/Nidalheim`) ne garde que ce qui le concerne seul et vit dans une PR. GitHub ne transfère pas une issue entre deux propriétaires différents (compte personnel vs organisation) : **créer l'issue au bon endroit du premier coup**, sinon il faut la recréer à la main. En cas de doute, le tracker fait foi.

### Failles de sécurité

Jamais dans une issue publique. Voir `backend/SECURITY.md`.

## Périmètre fonctionnel (beta, F01–F24)

| Bloc | IDs | Thème |
|------|-----|-------|
| Onboarding & navigation | F01–F03 | Spawn village, déplacements, exploration |
| Interaction & quêtes IA (**cœur**) | F04–F11 | PNJ, génération de quête contextuelle, TTS, journal, validation |
| Combat (GAS) | F12–F18 | Mêlée, capacités, esquive, IA ennemie (détection 15 m, patrouille) |
| Survie | F19–F24 | Jauges faim/soif/santé, debuffs, consommables, repos |

Cibles mesurables : **F05** ≥ 80 % de quêtes pertinentes sur 10 générations ; **F06** latence de bout en bout < 3 s (P95) ; F01/F04 0 échec sur 10 essais ; F13–F14 0 échec sur 20 activations ; F16 rayon de détection 15 m ; F11 100 % des récompenses validées.

**Hors scope beta : refuser ces demandes** — biomes additionnels, météo dynamique, cycle jour/nuit, types de quêtes additionnels (escorte, livraison, investigation), crafting, sauvegarde/chargement, types d'ennemis multiples, alliés/compagnons, polish final.

## Règles architecturales (constantes)

- **Logique HTTP / IA → C++ uniquement**, jamais dans un Blueprint.
- **Blueprints** : callbacks, configuration visuelle, animations. Pont C++ → BP via `UFUNCTION`.
- **Tous les appels réseau sont asynchrones** : ne jamais bloquer le Game Thread.
- Naming UE5 standard (`A*` Actors, `U*` UObjects/Components, `F*` structs, `E*` enums, `BP_*`, `WBP_*`). Préfixe projet `Nidalheim` partout côté code de production (l'ancienne variante `Base*` est supprimée : voir `client/Source/Nidalheim/CLAUDE.md`).

## Documentation : toujours à jour, dans la même unité de travail

**Toute modification de code, d'asset ou de protocole met la documentation à jour DANS LA MÊME UNITÉ DE TRAVAIL** que le
changement : même changelist Perforce côté `client/`, même commit ou même PR côté `backend/`. Une tâche n'est pas terminée tant
que la doc ne dit pas la vérité ; ne pas la remettre « à plus tard ».

- **Où** : le `CLAUDE.md` du sous-projet touché (`client/CLAUDE.md`, `backend/CLAUDE.md`) ; côté client, celui du dossier du domaine (index dans `client/CLAUDE.md`) — layout, flux, « Tâches courantes »,
  avertissements. Ce fichier-ci aussi si le périmètre ou le protocole partagé change. Un changement qui touche les deux
  côtés met à jour les deux.
- **Quoi** : ce qui ne se devine pas en lisant le code — pièges, décisions et leur raison, divergences de scope, procédures
  (comment ajouter une recette, un PNJ, un effet), contraintes. Pas ce que le code dit déjà : pas de paraphrase des signatures.
- **Corriger, pas seulement ajouter** : une modification qui rend un passage faux oblige à le corriger ou à le retirer. Une
  doc fausse est pire qu'une doc absente.
- **Divergence de scope** : toute fonctionnalité hors périmètre beta (voir ci-dessus) se signale comme telle dans la doc,
  jamais comme du périmètre validé.
- **Vérifier avant d'affirmer** : ne documenter que ce qui a été constaté (code lu, test passé, comportement observé) ; marquer
  explicitement ce qui reste à vérifier en jeu plutôt que de le présenter comme acquis.

## Tests : tout changement de comportement ajoute ou met à jour ses tests

**Toute modification qui change un comportement livre ses tests DANS LA MÊME UNITÉ DE TRAVAIL** (même changelist côté `client/`,
même commit ou PR côté `backend/`), comme la documentation. Pas de « les tests viendront après ».

- **Où et comment** : voir la section « Tests » de `client/CLAUDE.md` (fichiers `*Tests.cpp`, préfixe `Nidalheim.<Domaine>`) et
  les suites Jest de `backend/CLAUDE.md`. Ne pas réinventer.
- **Concevoir pour tester** : sortir la règle dans une fonction ou une structure pure (sans monde, sans composant), testée seule ;
  le composant ne fait que la coller au jeu. Exemples : `NidalheimCrafting::TryApply`, `FNidalheimCookSession`, `FNidalheimBuffTimers`.
- **Une correction de bug commence par un test qui échoue**, puis le correctif le fait passer.
- **Ne jamais faire jouer le vrai joueur dans un test** : son `BeginPlay` réécrit la sauvegarde réelle. Technique sûre : acteur nu,
  composants sans `BeginPlay`, tableaux privés par réflexion (détail dans `client/CLAUDE.md`).
- **Rapporter honnêtement** : un test écrit mais pas lancé est « écrit, non lancé », jamais « passe ». Claude ne peut pas lancer les
  tests UE tant que l'éditeur est ouvert : c'est l'utilisateur qui les lance et colle la sortie. Côté `client/`, ne soumettre qu'une
  fois les tests verts.
- **Ce qui ne se teste pas** (rendu, placement d'un widget, ressenti en jeu) se dit tel quel dans la doc et l'issue : « vérifié en
  jeu » ou « à vérifier en jeu », jamais présenté comme couvert.

## Implémentation réelle des PNJ IA

`ANidalheimNPCCharacter` (client) se connecte en **WebSocket** (`/text` et `/audio`) au service `backend/services/api-game`, qui orchestre le LLM (OpenAI en primaire, Groq en secours pour le chat ; Groq pour le générateur de quêtes), Deepgram (STT) et Cartesia (TTS). Le pipeline vocal est dans le package externe `nidalheim-voice-turn-pipeline` (voir `backend/CLAUDE.md`). Il n'y a pas d'appel REST direct d'UE5 vers un LLM ou un TTS : tout passe par `api-game`.

