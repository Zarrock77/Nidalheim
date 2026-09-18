#!/usr/bin/env bash
#
# Installe le collecteur d'etat de l'hote sur le VPS. A lancer une seule fois,
# en sudo, depuis le checkout de production.
#
#   sudo ./infra/ops/install-collector.sh
#
set -euo pipefail

NIDALHEIM_ROOT="${NIDALHEIM_ROOT:-/home/ubuntu/Nidalheim}"
OUTPUT_DIR="/var/lib/nidalheim/ops"
SYSTEMD_DIR="/etc/systemd/system"

if [ "$(id -u)" -ne 0 ]; then
  echo "Ce script doit tourner en root (sudo)." >&2
  exit 1
fi

if [ ! -d "$NIDALHEIM_ROOT/infra/ops" ]; then
  echo "Checkout introuvable : $NIDALHEIM_ROOT" >&2
  exit 1
fi

echo "==> Dependance jq"
if ! command -v jq >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq jq
fi

echo "==> Dossiers"
install -d -m 755 "$OUTPUT_DIR"
install -d -m 755 /var/lib/nidalheim/cache
chmod +x "$NIDALHEIM_ROOT/infra/ops/collect-host-snapshot.sh"

echo "==> Units systemd"
for unit in \
  nidalheim-ops-collector.service \
  nidalheim-ops-collector.timer \
  nidalheim-ops-collector-full.service \
  nidalheim-ops-collector-full.timer
do
  install -m 644 "$NIDALHEIM_ROOT/infra/systemd/$unit" "$SYSTEMD_DIR/$unit"
done

systemctl daemon-reload
systemctl enable --now nidalheim-ops-collector.timer
systemctl enable --now nidalheim-ops-collector-full.timer

echo "==> Premier releve"
systemctl start nidalheim-ops-collector.service

if [ -f "$OUTPUT_DIR/host.json" ]; then
  echo "OK : $OUTPUT_DIR/host.json ($(stat -c %s "$OUTPUT_DIR/host.json") octets)"
else
  echo "Le releve n'a rien produit — inspecter : journalctl -u nidalheim-ops-collector.service" >&2
  exit 1
fi

cat <<'EOF'

Le dashboard monte ce dossier en lecture seule (voir infra/docker-compose.yml).
Etat des timers :   systemctl list-timers 'nidalheim-ops-*'
Relance manuelle :  systemctl start nidalheim-ops-collector.service
Relevé complet :    systemctl start nidalheim-ops-collector-full.service
EOF
