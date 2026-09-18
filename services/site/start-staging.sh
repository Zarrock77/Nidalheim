#!/bin/bash
set -e
export PATH="$HOME/.local/share/pnpm:$PATH"
SERVICE_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SERVICE_DIR"
pnpm install --frozen-lockfile
# host.docker.internal resolves to this private Docker gateway on the VPS.
# Do not expose the dev server on public IPv4 or IPv6 interfaces.
NEXT_PUBLIC_API_AUTH_URL="https://api-auth-staging.nidalheim.com" \
exec pnpm dev --hostname 172.17.0.1 --port 3013
