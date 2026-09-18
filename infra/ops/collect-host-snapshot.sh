#!/usr/bin/env bash
#
# Collecteur d'etat de l'hote pour le dashboard admin.nidalheim.com.
#
# Le dashboard tourne dans un conteneur sans socket Docker, sans sudo et sans
# acces SSH : il ne peut donc rien executer sur la machine. Ce script, lui,
# tourne hors Docker sous systemd et depose un instantane JSON que le
# conteneur monte en LECTURE SEULE. Le sens de circulation est a sens unique,
# c'est ce qui rend la console inoffensive pour l'hote.
#
# Aucune commande ici ne modifie l'etat du systeme. `apt-get update` lui-meme
# reste desactive par defaut (APT_REFRESH=0) : on se contente de l'index que le
# timer apt-daily d'Ubuntu entretient deja.
#
# Usage :
#   collect-host-snapshot.sh            # releve rapide (~1 s)
#   collect-host-snapshot.sh --full     # ajoute le releve des dependances npm/pnpm
#
set -euo pipefail

NIDALHEIM_ROOT="${NIDALHEIM_ROOT:-/home/ubuntu/Nidalheim}"
OUTPUT_DIR="${OUTPUT_DIR:-/var/lib/nidalheim/ops}"
OUTPUT_FILE="$OUTPUT_DIR/host.json"
APT_REFRESH="${APT_REFRESH:-0}"
# Les services de production tournent en conteneur : leur node_modules n'existe
# pas sur l'hote. Le checkout staging, lui, est installe par la CI — c'est donc
# la qu'on releve les versions de dependances.
DEPS_ROOT="${DEPS_ROOT:-$NIDALHEIM_ROOT}"
FULL=0

[ "${1:-}" = "--full" ] && FULL=1

command -v jq >/dev/null 2>&1 || {
  echo "jq est requis (apt-get install -y jq)" >&2
  exit 1
}

mkdir -p "$OUTPUT_DIR"

# ------------------------------------------------------------------ systeme

hostname_value="$(hostname)"
os_value="$( (. /etc/os-release && echo "$PRETTY_NAME") 2>/dev/null || echo "unknown")"
kernel_value="$(uname -r)"
uptime_sec="$(cut -d. -f1 /proc/uptime)"
cpu_count="$(nproc)"
read -r load1 load5 load15 _ < /proc/loadavg

mem_total_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
mem_avail_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
swap_total_kb="$(awk '/^SwapTotal:/ {print $2}' /proc/meminfo)"
swap_free_kb="$(awk '/^SwapFree:/ {print $2}' /proc/meminfo)"
# Le ternaire est entierement parenthese : sans cela awk lit le `>` de `t > 0`
# comme une redirection vers un fichier nomme "0", et refuse la ligne.
mem_used_pct="$(awk -v t="$mem_total_kb" -v a="$mem_avail_kb" 'BEGIN { printf "%.1f", (t > 0 ? (t - a) * 100 / t : 0) }')"

disks_json="$(
  df -P -k -x tmpfs -x devtmpfs -x overlay -x squashfs 2>/dev/null \
    | awk 'NR > 1 { printf "%s\t%s\t%s\t%s\n", $6, $2, $3, $5 }' \
    | jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {
        mount: .[0],
        totalKb: (.[1] | tonumber),
        usedKb: (.[2] | tonumber),
        usePct: (.[3] | rtrimstr("%") | tonumber)
      })'
)"

# --------------------------------------------------------------------- apt

if [ "$APT_REFRESH" = "1" ]; then
  apt-get update -qq >/dev/null 2>&1 || true
fi

apt_last_check="$(
  if [ -d /var/lib/apt/lists ]; then
    date -u -d "@$(stat -c %Y /var/lib/apt/lists 2>/dev/null || echo 0)" +%Y-%m-%dT%H:%M:%SZ
  else
    echo ""
  fi
)"

# `apt list --upgradable` ecrit sa ligne "Listing..." sur stderr, d'ou le 2>/dev/null.
# Format attendu : nom/suite version arch [upgradable from: version]
apt_packages_json="$(
  apt list --upgradable 2>/dev/null \
    | sed 1d \
    | awk -F'[/ ]' '/upgradable from/ {
        name = $1;
        suite = $2;
        candidate = $3;
        current = $0;
        sub(/.*upgradable from: /, "", current);
        sub(/\].*/, "", current);
        security = (suite ~ /security/) ? "true" : "false";
        printf "%s\t%s\t%s\t%s\n", name, current, candidate, security;
      }' \
    | jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {
        name: .[0],
        current: .[1],
        candidate: .[2],
        security: (.[3] == "true")
      })'
)"

reboot_required="false"
[ -f /var/run/reboot-required ] && reboot_required="true"

# ------------------------------------------------------------ certificats

CERT_ROOT="${CERT_ROOT:-$NIDALHEIM_ROOT/infra/certbot/conf/live}"
certificates_json="[]"

if [ -d "$CERT_ROOT" ]; then
  certificates_json="$(
    {
      for cert_dir in "$CERT_ROOT"/*/; do
        cert_file="$cert_dir/cert.pem"
        [ -f "$cert_file" ] || continue
        domain="$(basename "$cert_dir")"
        end_date="$(openssl x509 -enddate -noout -in "$cert_file" 2>/dev/null | cut -d= -f2)" || continue
        [ -n "$end_date" ] || continue
        end_epoch="$(date -d "$end_date" +%s 2>/dev/null)" || continue
        days_left=$(( (end_epoch - $(date +%s)) / 86400 ))
        printf "%s\t%s\t%s\n" "$domain" "$(date -u -d "$end_date" +%Y-%m-%dT%H:%M:%SZ)" "$days_left"
      done
    } | jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {
          name: .[0],
          expiresAt: .[1],
          daysLeft: (.[2] | tonumber)
        })'
  )"
fi

# ----------------------------------------------------------------- docker

containers_json="[]"
images_bytes=0
volumes_bytes=0
build_cache_bytes=0

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  containers_json="$(
    docker ps -a --format '{{.ID}}' \
      | xargs -r docker inspect \
      | jq '[.[] | {
          name: (.Name | ltrimstr("/")),
          image: .Config.Image,
          state: .State.Status,
          status: (.State.Status + (if .State.Health then " (" + .State.Health.Status + ")" else "" end)),
          health: (.State.Health.Status // null),
          restartCount: (.RestartCount // 0),
          startedAt: (if .State.StartedAt == "0001-01-01T00:00:00Z" then null else .State.StartedAt end)
        }] | sort_by(.name)' 2>/dev/null || echo "[]"
  )"

  # `docker system df` en JSON donne des tailles lisibles ("1.2GB"), pas des
  # octets : on repasse par --format pour additionner proprement.
  images_bytes="$(docker image ls -a --format '{{.Size}}' 2>/dev/null | numfmt --from=iec-i --suffix=B 2>/dev/null | tr -d 'B' | awk '{ sum += $1 } END { printf "%d", sum }' || echo 0)"
  volumes_bytes="$(docker system df --format '{{.Type}}\t{{.Size}}' 2>/dev/null | awk -F'\t' '$1 == "Local Volumes" { print $2 }' | numfmt --from=iec 2>/dev/null || echo 0)"
  build_cache_bytes="$(docker system df --format '{{.Type}}\t{{.Size}}' 2>/dev/null | awk -F'\t' '$1 == "Build Cache" { print $2 }' | numfmt --from=iec 2>/dev/null || echo 0)"
fi

: "${images_bytes:=0}"
: "${volumes_bytes:=0}"
: "${build_cache_bytes:=0}"

# -------------------------------------------------------------------- git

git_json="null"
if [ -d "$NIDALHEIM_ROOT/.git" ]; then
  git_json="$(
    git -C "$NIDALHEIM_ROOT" log -1 --format='%H%x09%s%x09%cI' 2>/dev/null \
      | jq -R --arg branch "$(git -C "$NIDALHEIM_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)" \
          'split("\t") | { branch: $branch, sha: .[0], subject: .[1], committedAt: .[2] }' \
      || echo "null"
  )"
fi

# ----------------------------------------------------- dependances (--full)

dependencies_json="[]"

if [ "$FULL" = "1" ]; then
  dependencies_json="$(
    {
      for entry in "api-auth:npm" "api-game:pnpm" "site:pnpm" "docs:pnpm" "db:pnpm" "admin:pnpm"; do
        service="${entry%%:*}"
        manager="${entry##*:}"
        dir="$DEPS_ROOT/services/$service"

        [ -d "$dir" ] || continue

        if [ ! -d "$dir/node_modules" ]; then
          jq -n --arg s "$service" --arg m "$manager" --arg d "$dir" \
            '{ service: $s, manager: $m, outdated: [], error: ("node_modules absent dans " + $d) }'
          continue
        fi

        # `outdated` sort en code 1 des qu'il trouve quelque chose : c'est un
        # resultat, pas une erreur.
        raw="$(cd "$dir" && timeout 120 "$manager" outdated --json 2>/dev/null || true)"

        if [ -z "$raw" ]; then
          jq -n --arg s "$service" --arg m "$manager" \
            '{ service: $s, manager: $m, outdated: [] }'
          continue
        fi

        # npm rend un objet {name: {current, wanted, latest}}, pnpm un objet
        # equivalent ; les deux se normalisent de la meme facon.
        echo "$raw" | jq --arg s "$service" --arg m "$manager" '
          { service: $s, manager: $m,
            outdated: (to_entries | map({
              name: .key,
              current: (.value.current // .value.wanted // "?" | tostring),
              wanted: (.value.wanted // "?" | tostring),
              latest: (.value.latest // "?" | tostring)
            })) }' 2>/dev/null \
          || jq -n --arg s "$service" --arg m "$manager" \
               '{ service: $s, manager: $m, outdated: [], error: "sortie illisible" }'
      done
    } | jq -s '.'
  )"
else
  # Releve rapide : on conserve le dernier etat connu des dependances plutot
  # que d'afficher un tableau vide trompeur.
  if [ -f "$OUTPUT_FILE" ]; then
    dependencies_json="$(jq -c '.dependencies // []' "$OUTPUT_FILE" 2>/dev/null || echo "[]")"
  fi
fi

# ------------------------------------------------------------------ sortie

tmp_file="$(mktemp "$OUTPUT_DIR/.host.json.XXXXXX")"

jq -n \
  --arg collectedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg hostname "$hostname_value" \
  --arg os "$os_value" \
  --arg kernel "$kernel_value" \
  --argjson uptimeSec "$uptime_sec" \
  --argjson cpuCount "$cpu_count" \
  --argjson load "[$load1, $load5, $load15]" \
  --argjson memTotalKb "$mem_total_kb" \
  --argjson memAvailKb "$mem_avail_kb" \
  --argjson memUsedPct "$mem_used_pct" \
  --argjson swapTotalKb "$swap_total_kb" \
  --argjson swapUsedKb "$((swap_total_kb - swap_free_kb))" \
  --argjson disks "$disks_json" \
  --argjson aptPackages "$apt_packages_json" \
  --argjson rebootRequired "$reboot_required" \
  --arg aptLastCheck "$apt_last_check" \
  --argjson certificates "$certificates_json" \
  --argjson containers "$containers_json" \
  --argjson imagesBytes "${images_bytes:-0}" \
  --argjson volumesBytes "${volumes_bytes:-0}" \
  --argjson buildCacheBytes "${build_cache_bytes:-0}" \
  --argjson dependencies "$dependencies_json" \
  --argjson git "$git_json" \
  '{
    collectedAt: $collectedAt,
    hostname: $hostname,
    os: $os,
    kernel: $kernel,
    uptimeSec: $uptimeSec,
    cpuCount: $cpuCount,
    load: $load,
    memory: { totalKb: $memTotalKb, availableKb: $memAvailKb, usedPct: $memUsedPct },
    swap: { totalKb: $swapTotalKb, usedKb: $swapUsedKb },
    disks: $disks,
    apt: {
      updatesAvailable: ($aptPackages | length),
      securityUpdates: ($aptPackages | map(select(.security)) | length),
      rebootRequired: $rebootRequired,
      lastUpdateCheck: (if $aptLastCheck == "" then null else $aptLastCheck end),
      packages: $aptPackages
    },
    certificates: $certificates,
    docker: {
      containers: $containers,
      imagesBytes: $imagesBytes,
      volumesBytes: $volumesBytes,
      buildCacheBytes: $buildCacheBytes
    },
    dependencies: $dependencies,
    git: $git
  }' > "$tmp_file"

# Remplacement atomique : le dashboard ne doit jamais lire un JSON tronque.
chmod 644 "$tmp_file"
mv -f "$tmp_file" "$OUTPUT_FILE"

echo "Instantane ecrit dans $OUTPUT_FILE"
