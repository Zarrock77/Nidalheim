#!/bin/sh
# Trigger Perforce -> notification Discord.
# Declare dans la table `p4 triggers` (voir README.md), execute par p4d
# en tant qu'utilisateur `perforce` a l'interieur du conteneur.
#
# Usage : notify_discord.sh <change> <user> <client>

set -u

CHANGE="${1:-?}"
P4USER="${2:-?}"
P4CLIENT="${3:-?}"

log() { echo "notify_discord: $*" >&2; }

if [ -z "${DISCORD_WEBHOOK_URL:-}" ]; then
    log "DISCORD_WEBHOOK_URL non defini, notification ignoree"
    exit 0
fi

# Echappe les caracteres speciaux JSON des valeurs injectees.
escape() {
    printf '%s' "$1" | sed -e 's/\/\\/g' -e 's/"/\\"/g'
}

CONTENT="**Nouveau submit** \`@$(escape "$CHANGE")\` par **$(escape "$P4USER")** (workspace \`$(escape "$P4CLIENT")\`)"

if ! curl -sS -m 10 -X POST \
        -H "Content-Type: application/json" \
        -d "{\"content\":\"${CONTENT}\",\"allowed_mentions\":{\"parse\":[]}}" \
        "$DISCORD_WEBHOOK_URL" >/dev/null; then
    log "envoi du webhook echoue (change $CHANGE)"
fi

# Ne jamais faire echouer un submit a cause de la notification.
exit 0
