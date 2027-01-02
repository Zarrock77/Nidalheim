# Organisation du village

Le village de Nidalheim est tenu par des PNJ joués par un LLM : un dirigeant, son bras droit et des gardes.
Ils ont un planning, des consignes, une chaîne de commandement, et ils prennent eux-mêmes les décisions
de gestion. Le client UE5 exécute le planning ; le serveur garde l'état, fabrique les prompts et applique
ce que les personnages décident.

## Principe

Le code ne juge jamais. Il fournit :

- des **faits** : ce qui s'est passé, mesuré (par exemple la part d'un créneau réellement passée au poste) ;
- des **verbes** génériques : ce qu'un personnage peut faire ;
- l'**exécution** de ces verbes ;
- les **limites du réel** : autorité, existence d'une personne ou d'un lieu, quelqu'un au treuil.

Toute décision de gestion (qui garde quoi, qui est muté, quoi dire à qui) est prise par un LLM qui joue
le personnage. Il n'existe aucune règle du type « si tel fait alors telle décision » dans le code, et il
ne faut pas en ajouter : si un fait manque au personnage pour décider, on le lui expose dans son prompt.

Ajouter un métier se fait par des lignes de données (voir « Ajouter un métier »), pas par du code.

## Modèle

| Notion | Où elle vit | Contenu |
|---|---|---|
| village | table `villages` | `nidalheim`, `hrafnborg`, `eikstad`, `skogby`, `elvdal`, `frosthaug` : nom, courte description, usages |
| rôle | table `village_roles` | id, libellé, description du métier (injectée dans le prompt), `gives_missions`, `reports_daily` |
| villageois | table `npcs` | `village_id`, `role`, `reports_to`, `display_name`, `persona`, `home` |
| lieu | mémoire du serveur | déclaré par le client dans `world_sync`, jamais en base |
| affectation | table `village_assignments` | un créneau de travail : villageois, lieu, heures entières, libellé |
| consigne | table `village_instructions` | un ordre en mots, permanent jusqu'à révocation, pour un villageois ou un rôle |
| message | table `village_messages` | parole d'un villageois à un autre, avec `handled_at` |
| fait | table `village_facts` | une mesure du jeu : `attendance`, `attacked`, `killed` |
| journal | table `village_journal` | notes qu'un villageois écrit lui-même, après 20 s de silence ou dès que ses répliques non notées sortent des 24 de la scène ; il relit ses 40 dernières |
| état | table `village_state` | par joueur : jour de jeu, décision sur la porte, révision |
| métier par joueur | table `village_members` | le rôle d'un villageois quand un personnage l'a muté pour ce joueur |

La hiérarchie est la chaîne `reports_to`. L'**autorité** ne porte que sur les subordonnés **directs** :
le dirigeant commande son bras droit, le bras droit commande les gardes, et le dirigeant ne peut pas
affecter un garde lui-même.

Un villageois est une ligne de `npcs` qui a à la fois `village_id` et `role`. Tout autre PNJ (`default`,
`sigrid`) se comporte exactement comme avant : même prompt, même état de missions, aucune extraction.

### Plusieurs villages

Hrafnborg (`0023_hrafnborg`, extension hors périmètre bêta) est le premier village habité après Nidalheim. Ses six habitants n'ont
ni supérieur ni épreuve, et grognent (`npcs.grunt`). `0024_village_residents` fait de même pour Eikstad (quatre pêcheurs), Skogby (quatre
bûcherons), Elvdal (trois fermiers) et Frosthaug (trois gardiens du cercle de pierres). Les directions données dans `lore` suivent la boussole
du jeu (+X au nord, +Y à l'est), pas les noms internes du client (`Village_Est` est au nord-ouest de Nidalheim).

- `village_state` contient les habitants et les créneaux de **tous** les villages ; `village`, `day`, `gate` et `revision` restent ceux
  de Nidalheim. Un client qui n'a pas ces habitants dans son niveau les ignore.
- Un lieu d'un autre village porte le tag `village:<id>` ; sans ce tag, il appartient à Nidalheim. Chacun ne connaît que les lieux du
  sien. La porte et les zones décrites par le client sont celles de Nidalheim : les autres n'en savent rien.
- Attaque, mort, rencontre, arrivée : le fait appartient au village du PNJ, pas à celui de la connexion.
- Un nouveau jour se lève dans tous les villages, et `clear_history` les remet tous au gabarit.
- Les présences (`attendance`) ne sont mesurées qu'à Nidalheim.

**Ajouter un village** : une migration sur le modèle de `0023_hrafnborg` (les ids de `village_roles` sont globaux : les préfixer ; un créneau ne passe pas minuit, le couper en deux), puis les
lieux et les habitants côté client avec `Tools/Village/place_people.py`.

### Gabarit et état par joueur

Tout l'état mutable est **par joueur**. Les affectations et consignes du seed sont un **gabarit** : ce sont
les lignes dont `user_id` est `NULL`. À la première connexion texte d'un joueur, `ensureState` crée sa ligne
`village_state` et copie le gabarit à son nom, dans une seule transaction. `clear_history` efface tout ce qui
appartient au joueur et recopie le gabarit ; la révision continue de croître pour que le client ne rejette
jamais l'état remis à zéro.

### Effectif de départ

| id | rôle | supérieur |
|---|---|---|
| `ragnvald` | `chief`, dirigeant du village | aucun |
| `gunnar` | `second`, bras droit du dirigeant, rend compte chaque soir | `ragnvald` |
| `olaf`, `sten`, `bjorn`, `leif`, `torvald`, `eirik`, `harald`, `ivar`, `ulf`, `knut` | `guard`, garde, porte les épreuves du donjon | `gunnar` |

Le logis de chacun est `home_<id>`. Les identifiants de lieux attendus du client par le gabarit sont
`gate_front_right`, `gate_front_left`, `gate_top_right`, `gate_top_left`, `gate_winch`, `yard`, `hall`.

## Tables (migration `0012_village_organisation`)

La migration est générée par drizzle-kit puis complétée à la main : `IF NOT EXISTS` partout, contraintes
dans des blocs `DO` qui tolèrent l'existant, puis le seed. Elle ne supprime rien. Elle est écrite pour
passer sur une base au niveau de `main` comme sur une base qui porte déjà les objets de l'ancienne tentative
(`villages`, `village_standing`, `directives`, `village_events`, colonnes `village_id`, `rank`, `reports_to`,
`title`, `persona` de `npcs`) : ces objets restent en place et ne sont plus lus.

Le seed réécrit les douze villageois (`ON CONFLICT DO UPDATE`), donc `olaf` devient garde et sa fiche de
glossaire est mise à jour. `halvard` et `astrid`, s'ils existent, gardent leur `village_id` mais n'ont pas de
`role` : ils ne font pas partie du village.

## Contrat avec le client (canal `/text`, JSON)

Les clés sont lues sans tenir compte de la casse (un client packagé écrit parfois `iD` pour `id`).
Tout champ absent ou mal formé est ignoré ; un message inexploitable ne ferme jamais la connexion.

### Client vers serveur

```json
{"type":"world_sync","hour":14.25,"isNight":false,"gate":"open",
 "places":[{"id":"gate_front_right","name":"le poste de droite devant la grande porte","kind":"post","zone":"exterieur","tags":[]}],
 "npcs":[{"id":"olaf","place":"gate_front_right","zone":"exterieur","activity":"work","alive":true}],
 "player":{"place":null,"zone":"exterieur","hears":[{"id":"olaf","distance":3}],"audible":[{"id":"olaf","distance":3},{"id":"sten","distance":31}]},
 "perception":{"npc":"olaf",
   "sees":[{"who":"player","distance":3},{"who":"sten","distance":6}],
   "nearby":[{"place":"gate_winch","distance":9}],
   "reachable":["gate_front_left","home_olaf"],
   "blocked":[{"place":"yard","reason":"gate_closed"}]}}
```

- Le monde est gardé **en mémoire, par joueur**, et survit aux reconnexions. Un champ absent ne remplace rien : le registre `places` reste celui du dernier
  envoi. Un monde sans nouvelle depuis douze heures est oublié.
- `perception` appartient au villageois nommé (à défaut, celui de `?npc=`) et n'est utilisée que pendant
  trente secondes.
- Le monde n'est pas en base : après un redémarrage du service, il revient avec le premier `world_sync`.
- `player.hears` : les villageois à portée de conversation du joueur (ils l'entendent, il les comprend) ;
  `player.audible` : ceux dont il entend encore la voix, même faiblement. Une réplique d'un villageois de `audible`
  est dite à voix haute ; elle n'a de sous-titre (`npc_say`) que s'il est aussi dans `hears`. Sans `audible`, `hears`
  sert aux deux.

```json
{"type":"village_event","kind":"day_started"}
{"type":"village_event","kind":"night_started"}
{"type":"village_event","kind":"villager_attacked","npc":"sten","params":{"damage":25}}
{"type":"village_event","kind":"npc_killed","npc":"sten"}
```

- `day_started` clôt les mesures de présence en cours, incrémente le jour du joueur, pousse un
  `village_state`, puis lance le moment de décision de l'aube.
- `night_started` lance le moment de décision du soir.
- `villager_attacked` et `npc_killed` deviennent des faits `attacked` et `killed` sur le villageois nommé.
- `clear_history` (message existant) remet aussi le village du joueur à l'état du gabarit, et oublie ce qui
  s'est dit autour du joueur.

```json
{"type":"say","to":"sten","text":"Je peux entrer ?","hearers":[{"id":"sten","distance":2.5},{"id":"olaf","distance":4}]}
{"type":"speech_target","to":null,"hearers":[{"id":"olaf","distance":3},{"id":"sten","distance":5}]}
```

- **Il n'y a pas de PNJ central.** Le client garde une seule connexion, quel que soit `?npc=`, et dit à chaque
  prise de parole à qui le joueur s'adresse (`to` : celui qu'il regarde, `null` s'il ne regarde personne) et qui
  l'entend (`hearers`, distance en mètres). `say` est un message tapé ; `speech_target`, envoyé au début du micro,
  vaut pour la prochaine phrase dite au micro (deux minutes au plus).
- Celui à qui l'on s'adresse répond, s'il est en état de le faire (ni endormi, ni mort). Sinon, ou si le joueur ne
  regarde personne, un arbitre (appel LLM, JSON strict) choisit parmi ceux qui entendent qui répond, ou personne.
- Après chaque réplique, le même arbitre décide si l'un de ceux qui entendent prend la parole de lui-même. Par
  défaut personne ne parle : il faut une vraie raison, jugée par le LLM selon le caractère, les consignes et les
  valeurs du village (`villages.customs`). Deux interventions au plus ; une nouvelle parole du joueur annule celles
  qui n'ont pas encore commencé. Budget séparé, `VILLAGE_FLOOR_CALLS_PER_DAY`. Sans LLM : celui qu'on regarde
  répond, sinon le plus proche, et personne n'intervient.
- Chacun garde en mémoire ce qu'il a entendu autour de lui (quinze minutes, dix lignes dans le prompt, section
  « CE QUI SE DIT AUTOUR DE TOI »). Seul celui qui répond au joueur l'inscrit dans son historique.
- Le code ne choisit jamais qui parle pour une raison de gestion : il fournit ceux qui entendent, leur état, leur
  rôle, leurs consignes et ce qui vient de se dire ; la décision est celle du LLM.

### Serveur vers client

```json
{"type":"village_state","revision":12,"day":3,"village":{"id":"nidalheim","name":"Nidalheim"},
 "npcs":[{"id":"olaf","displayName":"Olaf","role":"guard","roleLabel":"garde","reportsTo":"gunnar","home":"home_olaf"}],
 "assignments":[{"id":"<uuid>","npc":"olaf","place":"gate_front_right","from":6,"to":12,"label":"garde devant la grande porte"}],
 "gate":null}
```

- Envoyé à chaque connexion texte, quel que soit `?npc=` (y compris `default`), et à chaque changement
  visible du client : créneau donné ou retiré, mutation, décision sur la porte, changement de jour, remise
  à zéro. Chaque changement augmente `revision`, qui est persistée.
- Pour un même joueur, les états sont construits et envoyés l'un après l'autre, dans l'ordre des changements :
  le dernier reçu est toujours le plus récent.
- `reportsTo` vaut `null` pour qui n'a pas de supérieur.
- `gate` vaut `open`, `closed` ou `null`. `null` : le serveur n'a rien décidé, le client garde son état.
  Une fois décidée, la valeur est renvoyée à chaque connexion jusqu'à la décision suivante ou la remise à zéro.
- Sans message `say` ni `speech_target`, les répliques restent des chaînes brutes, comme avant.

```json
{"type":"npc_say","npc":"sten","text":"Dis-moi ton nom et ce qui t'amène."}
{"type":"audio_start","request_id":"<uuid>","speaker":"sten","sample_rate":24000,"channels":1,"encoding":"pcm_s16le"}
```

- Chaque réplique d'une conversation de groupe arrive en `npc_say` : sur `/text` pour un message tapé et pour les
  interventions, sur `/audio` pour la réponse à une phrase dite au micro.
- **Toute réplique est aussi dite à voix haute**, même en réponse à un message tapé, avec la voix de celui qui
  parle (`npcs.voice_id`), sur la connexion `/audio` du joueur. `audio_start.speaker` dit qui parle. Les répliques
  ne se chevauchent jamais : une file par joueur les joue l'une après l'autre (le lecteur du client ne garde que
  la dernière réplique annoncée).

## Le prompt d'un villageois

Il est **généré** à partir des données (`villagePrompt.ts`, assemblé par `buildSystemPrompt`), jamais écrit
à la main : changer une affectation ou une consigne change le prompt. Il ne contient aucun identifiant
technique ; un lieu absent du registre n'est simplement pas nommé.

Partie stable d'abord, pour le cache du fournisseur :

1. PERSONA, puis ROLE (libellé et description du métier).
2. ORGANISATION : supérieur, subordonnés directs, autres membres avec leur rôle et leur chef.
3. LIEUX DU VILLAGE : le registre reçu du client, son propre logis à part.
4. Règles du village et de style.

Partie mouvante ensuite :

5. OU TU ES ET CE QUE TU VOIS : jour, heure, jour ou nuit, lieu, porte, qui est à quelle distance, faits mesurés sur lui.
   Pour la grande porte : s'il peut la manœuvrer d'où il est, et qui d'autre se tient à un poste d'où on la manœuvre.
   Pour le voyageur : s'il a fait ses preuves, quelle est l'épreuve du village (nom et objectif, connus de tous), et
   ce qu'une porte fermée lui interdit (dehors, il n'atteint ni le village ni les remparts, treuil compris).
   Les malades de Sigrid (extension, champ `patient` des missions de `mission_sync`) : le malade se sait alité chez elle,
   puis guéri et grâce à quoi ; les autres savent pourquoi son poste est vide. Un seul mal par villageois, le dernier.
6. OU TU PEUX ALLER : lieux atteignables, lieux bloqués avec la raison.
7. TON PLANNING : ses créneaux et ce que le planning attend de lui à cette heure.
8. CONSIGNES DE TON SUPERIEUR, puis MESSAGES RECUS (les non traités marqués `[nouveau]`).
9. Pour qui a des subordonnés : leur planning, où ils sont, les faits mesurés sur eux, leurs comptes rendus, ses propres consignes en vigueur.
10. TON JOURNAL : ses 40 dernières notes.
11. Pour un rôle `gives_missions` : les épreuves du donjon, puis l'inventaire et le niveau du joueur.

`npcs.system_prompt` n'est plus lu pour un villageois, sauf en secours quand le contexte du village ne peut
pas être chargé.

### Épreuves communes à un rôle

L'état des missions (`missionState.ts`) est partagé par tous les villageois d'un rôle `gives_missions` pour un
joueur : la clé devient `village:<village>:role:<rôle>` au lieu de l'identifiant du PNJ. Le joueur peut donc
s'adresser à n'importe quel garde. Un villageois dont le rôle ne donne pas de missions ne confie et ne valide
rien, et son prompt le lui dit. `default` garde son propre état.

## Verbes

Ce sont les seules actions qu'un LLM peut émettre. `villageVerbs.ts` valide, `villageService.ts` exécute.

| Verbe | Effet | Limite du réel |
|---|---|---|
| `say_to {to, text}` | message à un autre villageois | le destinataire est son supérieur direct ou un subordonné direct |
| `assign {npc, place, from, to, label}` | crée un créneau | subordonné direct ; lieu du registre ; heures entières, `0 <= from < to <= 24` ; un créneau du même villageois qui chevauche est remplacé |
| `unassign {assignment}` ou `{npc, place, from}` | retire un créneau | créneau d'un subordonné direct |
| `set_role {npc, role}` | mute dans un autre métier, pour ce joueur | subordonné direct ; rôle existant |
| `instruct {target, text}` | consigne permanente | subordonné direct, ou rôle exercé par au moins un subordonné direct |
| `revoke_instruction {id}` | retire une consigne | l'émetteur seulement |
| `set_gate {state}` | décide d'ouvrir ou de fermer la grande porte | un villageois vivant se tient à un lieu tagué `gate_control` d'après le dernier `world_sync`, et le niveau a une porte |
| `note {text}` | écrit dans son journal | toujours permis |

- Quatre verbes au plus par décision.
- Un verbe refusé renvoie sa raison en français au LLM, qui corrige : trois essais au plus. Au bout des trois,
  les verbes valables de la dernière réponse sont appliqués et les refusés abandonnés. Rien n'est jamais
  appliqué de force.
- Les personnes, lieux et rôles peuvent être désignés par identifiant ou par nom.
- Les textes (`text`, `label`) sont refusés s'ils sont vides, trop longs (600 caractères pour un message ou une
  note, 400 pour une consigne, 120 pour un libellé) ou s'ils contiennent un identifiant technique : ils
  finissent dans les prompts des autres personnages, qui ne doivent en montrer aucun.
- Dans le prompt de décision, les créneaux et les consignes sont désignés par des alias courts (`a1`, `c1`)
  que le serveur retraduit.

## Quand un LLM décide

### Après chaque tour de dialogue d'un villageois

Texte et voix. Un appel JSON à température 0 extrait les actions que le personnage vient réellement de décider
dans sa réplique, parmi les verbes qui lui sont permis ; liste vide si rien. L'appel part après l'envoi de la
réponse au joueur et ne la bloque jamais. Ce qu'il annonce faire lui-même dans l'instant (« j'ouvre », « je vais
appeler Untel ») est une action à exécuter ; ce qu'il dit au voyageur n'en est jamais une. Celui qu'il interpelle
ainsi a son tour de décision, même s'il écoutait la conversation du voyageur.

Toute réplique passe par `villageLanguage.ts` : un texte en anglais est refusé et le modèle le redit en français.
Les réflexes ne sont préparés que par le moment `anticipate`, en arrière-plan ; les décisions en direct (`scene`,
`arrived`) ne les écrivent pas, ce qui doublait leur durée.

### Aux moments de décision, sans le joueur

- `day_started` : les villageois qui ont des subordonnés décident, du haut de la chaîne vers le bas (le
  dirigeant, puis le bras droit). Chacun reçoit son prompt complet et la liste des verbes.
- `night_started` : les villageois d'un rôle `reports_daily` rédigent leur compte rendu à leur supérieur
  (seuls `say_to` et `note` sont proposés), du bas de la chaîne vers le haut. Puis ceux qui ont reçu quelque
  chose décident, du haut vers le bas ; un ordre donné à ce moment descend donc la chaîne la même nuit.
- Un villageois mort d'après le dernier `world_sync` ne décide pas.

Un message est marqué traité quand son destinataire a eu l'occasion d'en décider et que le modèle a
réellement répondu : à l'aube ou à la décision du soir pour qui commande, après un tour de dialogue pour qui
ne commande personne (il n'a pas d'autre moment). Rédiger son compte rendu ne traite rien, et un appel en
échec laisse les messages en attente.

Entre deux décisions, rien ne tourne côté serveur.

### Le temps de la parole

Une réplique dite à voix haute dans une scène met un temps à être entendue (`VILLAGE_SPEECH_MS_PER_CHAR` par
caractère, 12 s au plus). Le villageois suivant décide pendant ce temps, avec cette réplique déjà en tête, mais
rien d'audible ni de visible (parole, porte, saisie) ne commence avant qu'elle soit finie. Les répliques
s'enchaînent donc sans blanc tant qu'une décision prend moins de temps qu'une phrase.

### La relève d'un poste

```json
{"type":"village_event","kind":"relief","npc":"leif","params":{"place":"gate_front_right"},"witnesses":[{"id":"olaf","distance":8}]}
{"type":"village_act","act":"relieved","npc":"olaf"}
```

- Le client annonce la relève quand le remplaçant (`npc`) arrive à portée de voix, en vue, de celui qui tient
  encore le poste (`witnesses[0]`). Rien n'est déduit des horaires : le client, qui exécute la relève, dit qui
  relève qui, et où.
- Chacun des deux apprend le fait (« Tu viens relever Olaf à ce poste… », « Leif vient te relever à ce poste… »)
  et décide de ce qu'il dit ou non, dans un ordre tiré au sort. Les coutumes du village (migration `0020`) parlent
  du mot qu'on échange à la relève. Elle se dit même si le joueur est en conversation avec l'un des deux.
- Quand tout est dit et entendu, le serveur envoie `relieved` : celui qui est relevé, resté à son poste face à son
  remplaçant, peut partir. Ce geste est toujours envoyé, même quand rien n'est décidé (`VILLAGE_DECISIONS=0`, file
  pleine).
- Plusieurs relèves au même moment (trois à midi à la grande porte) se disent l'une après l'autre.

### Garde-fous de coût

- `VILLAGE_DECISIONS=0` coupe tous les appels LLM du village. L'état, les prompts, le jour et les faits
  continuent de fonctionner.
- `VILLAGE_DECISIONS_PER_DAY` plafonne les appels par jour de jeu et par joueur (60 par défaut). Le compteur
  vit dans le processus et compte chaque appel, y compris les essais de correction.
- Deux files par joueur, vingt-quatre travaux en attente au plus dans chacune : celle de ce qui se passe (scènes,
  suites d'un tour de parole, aube et soir) et celle des notes de mémoire, qui ne retarde donc jamais la première.
  Un appel en vol au plus par file. Une remise à zéro abandonne les notes encore en attente.
- Le modèle vient de `resolveChatModels` (OpenAI en premier, Groq en secours) ; `VILLAGE_LLM_MODEL` surcharge
  le modèle OpenAI des décisions.

## Le fait `attendance`

À chaque `world_sync`, le temps de jeu écoulé depuis le précédent est crédité aux créneaux en cours ; il est
compté comme présent si le villageois se tient au lieu affecté. Un écart de plus d'une heure et demie de jeu (sommeil,
déconnexion) n'est pas crédité. Quand le créneau se termine, qu'il est retiré ou que le jour change, un fait
est écrit :

```json
{"assignment":"<uuid>","place":"gate_front_right","from":6,"to":12,"label":"garde devant la grande porte",
 "observedHours":4.5,"presentHours":1.8,"share":0.4}
```

`share` est la part du temps **observé**, et `observedHours` dit sur combien d'heures elle porte : c'est au
personnage qui lit le fait d'en tirer une conclusion. Une mesure de moins de trois minutes de jeu est jetée.
Les mesures en cours sont en mémoire : un redémarrage du service les perd. Un créneau à cheval sur l'aube
donne deux mesures partielles, une par jour.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/villageTypes.ts` | types, lecture tolérante de `world_sync` et `village_event`, forme de `village_state` |
| `src/villageWorld.ts` | monde par joueur en mémoire, mesure de présence |
| `src/villageStore.ts` | SQL : annuaire (cache d'une minute), état, gabarit, affectations, consignes, messages, faits, journal |
| `src/villagePush.ts` | registre des sockets texte par joueur |
| `src/villageVerbs.ts` | catalogue des verbes, verbes permis, validation |
| `src/villagePrompt.ts` | sections du prompt d'un villageois |
| `src/villageDecision.ts` | prompts de décision, boucle de correction, fournisseurs |
| `src/villageService.ts` | appartenance, vue d'un villageois, événements, file, plafond, moments, remise à zéro |
| `src/systemPrompt.ts` | assemble le prompt ; inchangé pour un PNJ hors village |
| `scripts/e2e-village.mjs` | scénario de bout en bout par WebSocket |

## Variables d'environnement

| Variable | Défaut | Effet |
|---|---|---|
| `VILLAGE_DECISIONS` | activé | `0` coupe tous les appels LLM du village |
| `VILLAGE_DECISIONS_PER_DAY` | `60` | plafond d'appels par jour de jeu et par joueur |
| `VILLAGE_FLOOR_CALLS_PER_DAY` | `80` | plafond des appels de l'arbitre de parole par jour de jeu et par joueur |
| `VILLAGE_LLM_MODEL` | celui de `resolveChatModels` | modèle OpenAI des décisions et de l'extraction |
| `VILLAGE_LLM_REASONING` | vide | effort de raisonnement d'un modèle qui raisonne (`low`, `medium`, `high`) |
| `VILLAGE_LLM_SERVICE_TIER` | vide | `priority` : mode rapide d'OpenAI, environ deux fois plus vite pour deux fois le prix |
| `VILLAGE_SPEECH_MS_PER_CHAR` | `50` | temps compté pour dire une réplique, par caractère (12 s au plus) |

Les clés (`OPENAI_API_KEY`, `LLM_API_KEY`) et le modèle Groq de secours (`CHAT_LLM_MODEL`) sont ceux du chat.

## Déployer

1. Appliquer la migration : `cd services/db && pnpm migrate` (en production, `docker compose run --rm db-migrate`).
2. Redémarrer `api-game` : `npcStore` garde les PNJ en cache pour la vie du processus, et `olaf` change de nom.

Si le service démarre avant la migration, l'annuaire du village est indisponible : le service le constate,
se comporte comme s'il n'y avait pas de village, et réessaie une minute plus tard. Aucune connexion n'est refusée.
L'appartenance au village se décide à l'ouverture de chaque connexion : une connexion ouverte avant la
migration reste hors village jusqu'à sa fermeture, d'où le redémarrage. Une fois l'annuaire chargé, une panne
passagère de la base garde le dernier annuaire connu.

## Tester

```bash
cd services/api-game
pnpm typecheck
pnpm test
```

Les tests simulent le pool Postgres et le client LLM : aucun n'exécute le SQL ni n'appelle un modèle.

Scénario de bout en bout, contre une instance qui a la migration et un utilisateur existant :

```bash
E2E_URL=ws://localhost:3002 E2E_JWT_SECRET=<secret> E2E_USER_ID=<uuid> node scripts/e2e-village.mjs
```

`E2E_TOKEN` remplace le couple secret et identifiant. `E2E_SKIP_LLM=1` ne garde que les contrôles qui ne
demandent pas de modèle. Les lignes `SOFT` dépendent du jugement du modèle (un garde peut refuser d'ouvrir) :
elles se relisent, elles ne font pas échouer le script. Le scénario remet le village du joueur à zéro.

## Ajouter un métier

Exemple : des chasseurs missionnés par secteur, qui rendent compte le soir au bras droit.

1. Une ligne dans `village_roles` : `hunter`, « chasseur », la description du métier, `reports_daily = true`.
2. Des lignes dans `npcs` avec `village_id`, `role = 'hunter'`, `reports_to = 'gunnar'`, `persona`, `home`.
3. Les lieux (secteurs nord, sud, est, ouest) sont déclarés par le client dans `world_sync`.
4. Des lignes de gabarit dans `village_assignments` et `village_instructions` (`user_id` à `NULL`).

Tout passe par une migration de données, puis un redémarrage. Aucun code de gestion n'est à écrire : le bras
droit lit les comptes rendus et les faits, et décide.

## Limites connues

- Le monde et les mesures de présence en cours sont en mémoire du processus, comme le plafond d'appels.
- Les villageois autres qu'Olaf n'ont pas de fiche de glossaire.
- Plusieurs gardes partagent une voix.
- Ce qui s'est dit autour du joueur est en mémoire du processus et perdu à son redémarrage.
- Le serveur ne remet pas `gate` à `null` quand le client change l'état de la porte par un autre moyen.
- Un joueur déjà initialisé ne reçoit pas les lignes ajoutées plus tard au gabarit, sauf par `clear_history`.
