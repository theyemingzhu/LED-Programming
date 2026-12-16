# Secrets: one home, no pasting

Infisical is the one home for Lightweaver's server secrets. Cloudflare Pages
is what the live site reads. A command carries values from the first to the
second, so nobody copies or pastes a secret, and no value is shown on screen.
Mandala Codes has worked this way since 2026-07 (`docs/secrets-sync.md` in
that repository); this is the same pipe for Lightweaver.

## Send everything to Cloudflare

From the repository root, on a machine signed in to Infisical and Cloudflare:

```bash
infisical run --env=prod --path=/ -- bash scripts/secrets/sync-to-cloudflare.sh
```

A name with no value in Infisical is skipped, and Cloudflare keeps what it
has. New values take effect on the next deploy. The deploy workflow needs the
exact current `main` commit, so dispatch it with:

```bash
gh workflow run deploy-site.yml --ref main -f revision="$(git ls-remote origin refs/heads/main | cut -f1)"
```

## A new Google sign-in client

Google shows a client secret once. Press **Download JSON** in that box, then:

```bash
bash scripts/secrets/google-client-to-infisical.sh ~/Downloads/client_secret_XXXX.json
```

It files both values in Infisical without printing them. Then run the send
command above and move the downloaded file to the Trash.

## Which values

| Name | Used by |
|---|---|
| `STUDIO_GOOGLE_CLIENT_ID`, `STUDIO_GOOGLE_CLIENT_SECRET` | Continue with Google |
| `STUDIO_AUTH_CODE_KEY` | Email sign-in codes |
| `STUDIO_EMAIL_ACCOUNT_ID`, `STUDIO_EMAIL_API_TOKEN`, `STUDIO_EMAIL_FROM` | Sending the code email |

Switches such as `STUDIO_PASSWORDLESS_AUTH_ENABLED` are repository variables
written by the deploy. They are not secrets and are not sent by this pipe.

## Rules

- A script prints names and statuses, never values.
- An assistant may run these commands. It does not read, type or paste a value.
