# Politique de sécurité

Nidalheim est un projet étudiant. Il n'y a **aucun
engagement de délai ni de support**. Cette politique décrit ce que nous faisons
réellement, pas ce que nous aimerions promettre.

## Périmètre

Ce qui relève de cette politique :

- Les services de `services/` : `api-auth`, `api-game`, `db`, `site`, `docs`.
- L'infrastructure décrite dans `infra/` et les domaines `*.nidalheim.com`.
- Le protocole partagé avec le client UE5 : JWT HS256, Device Authorization
  Grant (`/device/*`), WebSocket PNJ (`/text`, `/audio`).

Hors périmètre : le contenu du jeu, les assets, les dépendances tierces
(à signaler directement chez leur éditeur), et les rapports issus d'un scanner
automatique sans preuve d'exploitabilité.

## Signaler une vulnérabilité

**N'ouvrez pas d'issue publique.** Une issue est visible de tous et transforme
un signalement en mode d'emploi.

Pour signaler en privé :

1. **GitHub Private vulnerability reporting** — onglet *Security* → *Report a
   vulnerability*. C'est le canal à utiliser : le fil reste privé et lié au dépôt.
2. **À défaut** (formulaire indisponible) — contacter un membre de l'équipe via
   son profil GitHub pour convenir d'un canal privé, **sans décrire la faille** :
   [WastProd](https://github.com/WastProd),
   [Zarrock77](https://github.com/Zarrock77),
   [MelvynGras](https://github.com/MelvynGras),
   [Merwankorkmaz94](https://github.com/Merwankorkmaz94).
   L'équipe n'a pas d'adresse e-mail de contact.

### Ce qu'il nous faut

- Le service et la version concernés (commit ou tag si possible).
- Les étapes de reproduction, aussi précises que possible.
- L'impact constaté : lecture de données d'autrui, élévation de privilèges,
  exécution de code, déni de service…
- Tout journal, requête ou capture utile. **Pensez à caviarder les jetons.**

### Ce à quoi vous pouvez vous attendre

| Étape | Délai indicatif, sans garantie |
|---|---|
| Accusé de réception | sous 7 jours |
| Première évaluation | sous 14 jours |
| Correctif ou décision motivée | selon gravité et disponibilité de l'équipe |

Nous sommes une équipe étudiante : ces délais sont une intention honnête, pas
un engagement contractuel. Si vous n'avez pas de réponse au bout de 14 jours,
relancez.

### Divulgation

Merci de nous laisser traiter le problème avant toute publication. Nous
créditons volontiers les personnes qui signalent, sauf demande contraire.

## Ce que nous faisons de notre côté

- **Scan de secrets** — hook `pre-commit` gitleaks (`./scripts/install-git-hooks.sh`)
  et rescan de **tout l'historique** à chaque push, chaque PR et une fois par
  semaine (`.github/workflows/gitleaks.yml`). Le *push protection* GitHub est actif.
- **Contrôles qualité** — typecheck, tests, lint et build sur chaque PR
  (`.github/workflows/ci.yml`).
- **Secrets d'exécution** — jamais dans le dépôt. Ils vivent dans les secrets
  GitHub Actions et sont écrits dans `infra/.env` sur le VPS (`chmod 600`) au
  moment du déploiement.

## Si un secret fuite

Le retirer du code ne suffit pas : il reste dans l'historique Git. Dans l'ordre :

1. **Révoquer et faire tourner la clé chez le fournisseur** — d'abord, tout de
   suite. C'est la seule étape qui arrête réellement l'hémorragie.
2. Retirer la valeur du code et la remplacer par une variable d'environnement.
3. Réécrire l'historique si elle s'y trouve (`git filter-repo`), puis prévenir
   toute personne ayant un clone.
4. Si c'est un faux positif, ajouter l'empreinte à `.gitleaksignore` **avec sa
   justification**.

Clés concernées par le projet : Groq (`LLM_API_KEY`), Deepgram, Cartesia,
ElevenLabs, `JWT_SECRET`, `AUTH_SECRET`, identifiants Postgres, tickets Perforce.
