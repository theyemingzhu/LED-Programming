#!/usr/bin/env bash
# File a Google sign-in client into Infisical straight from the JSON file that
# Google's "Download JSON" button saves. The values are never printed.
#
#   bash scripts/secrets/google-client-to-infisical.sh ~/Downloads/client_secret_XXXX.json
#
# Optional: INFISICAL_ENV (default prod), INFISICAL_PROJECT_ID.
set -euo pipefail

file="${1:?Give the path of the JSON file Google downloaded}"
[[ -f "$file" ]] || { echo "No such file: $file" >&2; exit 1; }

read_field() {
  node -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const c = j.web || j.installed || {};
    const v = c[process.argv[2]];
    if (typeof v !== "string" || !v) process.exit(2);
    process.stdout.write(v);
  ' "$file" "$1"
}

id="$(read_field client_id)" || { echo "The file holds no client id." >&2; exit 1; }
secret="$(read_field client_secret)" || { echo "The file holds no client secret." >&2; exit 1; }

args=(--env="${INFISICAL_ENV:-prod}" --path=/)
[[ -n "${INFISICAL_PROJECT_ID:-}" ]] && args+=(--projectId="$INFISICAL_PROJECT_ID")

infisical secrets set "STUDIO_GOOGLE_CLIENT_ID=$id" "STUDIO_GOOGLE_CLIENT_SECRET=$secret" "${args[@]}" >/dev/null
echo "Saved STUDIO_GOOGLE_CLIENT_ID and STUDIO_GOOGLE_CLIENT_SECRET in Infisical."
echo "The downloaded file still holds the secret. Move it to the Trash: $file"
