#!/bin/sh
# Recopie les livrables du mentorat (Track Technique Tech 5) depuis le dépôt du tracker
# vers content/mentorat/. La source fait foi : ne jamais éditer les .mdx générés ici.
# Usage : ./scripts/sync-mentoring.sh <chemin du dossier paperase/ d'un clone du tracker>
set -eu
src=${1:?chemin du dossier paperase/ du tracker}
out="$(dirname "$0")/../content/mentorat"

# source (relative à paperase/) -> page
map="
Mentorat/Point_avancement_2026-11-11.md point-avancement
Objectifs/Nidalheim_Tech5_Open_Perimetre.md perimetre
Objectifs/Nidalheim_Tech5_Open_Licence_Dependances.md licence-dependances
Objectifs/Nidalheim_Tech5_Open_Fab_Checklist.md fab-checklist
Objectifs/Nidalheim_Tech5_Open_Suivi_Communaute.md suivi-communaute
Objectifs/Nidalheim_Tech5_Open_Appels_Contribution.md appels-contribution
Objectifs/Nidalheim_Tech5_Open_Kit_Testeur.md kit-testeur
Objectifs/Nidalheim_Tech5_Qualite_Politique_Tests.md politique-tests
Objectifs/Nidalheim_Tech5_Qualite_Mesure_Initiale.md mesure-initiale
Objectifs/Nidalheim_Tech5_Resilience_Scenarios.md resilience
Objectifs/Nidalheim_Tech5_F05_Pertinence_Quetes.md f05-pertinence-quetes
Objectifs/Nidalheim_Tech5_Latence_Vocale_P95.md latence-vocale
"

# Liens entre documents : nom de fichier source -> page du site.
links=$(echo "$map" | awk 'NF { n = $1; sub(/.*\//, "", n); printf "s#[]][(]%s[)]#](/docs/mentorat/%s)#g;", n, $2 }')
# Les fichiers non recopiés (données brutes) renvoient au dossier source du tracker.
tracker=https://github.com/EpitechPromo2027/G-EIP-600-PAR-6-1-eip-merwan.korkmaz/blob/main/paperase/Objectifs

echo "$map" | while read -r file page; do
  [ -n "$file" ] || continue
  # MDX lit <https://…> comme une balise : on en fait un lien Markdown ordinaire.
  # Un « < » de comparaison (« < 3 Mo », « <= 30 ») est échappé pour la même raison.
  # shortcut: échappe aussi dans un bloc de code (aucun cas aujourd'hui), à affiner si un document en contient.
  tr -d '\r' < "$src/$file" | sed -E \
    -e "$links" \
    -e "s#\]\((Nidalheim_[A-Za-z0-9_.-]+\.json)\)#]($tracker/\1)#g" \
    -e 's#<(https?://[^>]+)>#[\1](\1)#g' \
    -e 's#<([ =])#\&lt;\1#g' > "$out/$page.mdx"
done
echo "content/mentorat synchronisé depuis $src"
