#!/usr/bin/env bash
# The build Vercel runs (package.json "vercel-build", set in vercel.json).
#
# Every deployment: lint, typecheck and unit tests must pass, or nothing ships.
# Then migrations are applied to the deployment's DATABASE_URL, as before, and the app is built.
# GitHub Actions (.github/workflows/ci.yml) runs the same checks for pull requests from forks, which Vercel doesn't build.
set -euo pipefail

# Checks: every deployment, preview and production. A pull request's preview build is
# its independent check, so a failure shows on the pull request before it is merged.
# All three run even when one fails, so a single build log lists everything to fix.
failed=()
run_check() {
  local name="$1"
  shift
  echo ""
  echo "▸ Check: ${name}"
  if "$@"; then
    echo "✓ ${name} passed"
  else
    echo "✗ ${name} failed"
    failed+=("${name}")
  fi
}

run_check "lint" pnpm lint
run_check "typecheck" pnpm typecheck
# Tests run with none of the project's secrets: nothing in them can reach a live service.
run_check "unit tests" env -i PATH="$PATH" HOME="$HOME" CI=1 pnpm test

if (( ${#failed[@]} > 0 )); then
  echo ""
  echo "✗ Build stopped. Failed checks: ${failed[*]}"
  echo "  Each failure is printed above with its file and line."
  echo "  Reproduce locally with: pnpm check"
  exit 1
fi

echo ""
echo "▸ Database: applying migrations"
pnpm db:migrate

echo ""
echo "▸ Build"
pnpm build
