#!/usr/bin/env bash
# Send Lightweaver's server secrets from Infisical to the Cloudflare Pages
# project. Nothing is printed or written to disk except names and statuses.
#
# Run from the repository root, on a machine signed in to Infisical and
# Cloudflare (wrangler):
#
#   infisical run --env=prod --path=/ -- bash scripts/secrets/sync-to-cloudflare.sh
#
# Add --projectId=<id> to `infisical run` if this folder has no .infisical.json.
# A name with no value in Infisical is skipped, so what Cloudflare already
# holds for it is left alone. Guide: docs/secrets-pipe.md
set -euo pipefail

PROJECT_NAME="${LW_PAGES_PROJECT:-lightweaver}"

# Only values the Pages Functions read at run time. Switches such as
# STUDIO_PASSWORDLESS_AUTH_ENABLED are repository variables written by the
# deploy, not secrets, and do not belong here.
SECRETS=(
  "STUDIO_GOOGLE_CLIENT_ID"
  "STUDIO_GOOGLE_CLIENT_SECRET"
  "STUDIO_AUTH_CODE_KEY"
  "STUDIO_EMAIL_ACCOUNT_ID"
  "STUDIO_EMAIL_API_TOKEN"
  "STUDIO_EMAIL_FROM"
)

if command -v wrangler >/dev/null 2>&1; then WRANGLER=(wrangler); else WRANGLER=(npx --yes wrangler); fi

sent=0
for name in "${SECRETS[@]}"; do
  value="${!name:-}"
  if [[ -z "$value" ]]; then
    echo "  [skip] $name (no value in Infisical)"
    continue
  fi
  printf '%s' "$value" | "${WRANGLER[@]}" pages secret put "$name" --project-name "$PROJECT_NAME" >/dev/null
  echo "  [sent] $name"
  sent=$((sent + 1))
done

if [[ "$sent" -eq 0 ]]; then
  echo "Nothing sent. Was this run through 'infisical run'?" >&2
  exit 1
fi
echo "Done: $sent value(s) sent to Cloudflare Pages project $PROJECT_NAME."
echo "They take effect on the next deploy:"
echo '  gh workflow run deploy-site.yml --ref main -f revision="$(git ls-remote origin refs/heads/main | cut -f1)"'
