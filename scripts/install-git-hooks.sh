#!/bin/sh
# Active les hooks Git versionnés du dépôt (scan de secrets pré-commit).
# À lancer une fois après le clone :  ./scripts/install-git-hooks.sh
set -e

REPO_ROOT=$(git rev-parse --show-toplevel)
cd "$REPO_ROOT"

git config core.hooksPath .githooks
chmod +x .githooks/* 2>/dev/null || true

echo "core.hooksPath -> .githooks"

if command -v gitleaks >/dev/null 2>&1; then
  echo "gitleaks : $(gitleaks version)"
elif command -v docker >/dev/null 2>&1; then
  echo "gitleaks : absent du PATH, le hook basculera sur Docker."
else
  echo "gitleaks : absent, et Docker non plus. Le hook avertira sans bloquer."
  echo "   Installation : https://github.com/gitleaks/gitleaks/releases"
fi
