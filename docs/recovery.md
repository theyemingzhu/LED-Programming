# When something is lost

What is kept, and how to bring it back. Practised on throwaway copies on
2026-12-25 (`tests/recovery-drill.mjs`, `tests/recovery-drill.spec.ts`). Never
practise on the live library.

## What do I do?

**A project was deleted.** Open Projects, then Archived. It is under Recently
deleted for 30 days. Press Put back. Its history and its customers' copies come
back with it.

**A project was changed for the worse.** Every save is kept. Open the project's
menu, then History, and restore the version you want.

**A card broke or was lost.** The project lives online, not on the card.
1. Put Lightweaver on a new card and join it to the Wi-Fi.
2. Open Projects, then Artworks and places. Choose the artwork marked "(replace
   its card)" and press Replace card. It keeps its looks, plate, private link
   and people.
3. Press the artwork to open its project, then Card setup and settings, then
   Save to card. If the website knows the look and brightness the old card had,
   the new one carries on with them (`docs/resume.md`). It starts lit.

**A card works but the internet does not.** The card keeps its own copy of the
strips and wiring, without the artwork picture. Studio opens it on connect.

**Nobody with an owner account can sign in.** From `lightweaver/`, run
`node scripts/studio-owner-recovery.mjs --email you@example.com --name "Your name"`.
It prints a few lines and connects to nothing. Paste them into the console of
the database `PROJECTS_DB` in the Cloudflare dashboard, then sign in with that
address. This needs the Cloudflare account, which is the real key to everything.

**The whole library is gone or damaged.** Two ways, best first:
1. Cloudflare can turn the database back to an earlier minute ("Time Travel" on
   the database page, up to 30 days on the paid plan, 7 on the free one). Deleted
   documents are also kept 30 days, so both halves match. Do this if the damage
   is recent.
2. Make a new empty library with every file in `migrations/`, make an owner as
   above, sign in, then Projects, Online library, Backups and import, Restore
   from a backup.

## The backup file

Projects, Online library, Backups and import, Download full backup. It is a
button press; nothing makes this file by itself. Keep a copy away from the
computer. An owner's file holds everything below. A worker's holds projects and
custom patterns only.

- In it: projects with every version, custom patterns, people and their sign-in
  addresses, places, artworks with cards and plates, who sees what, private link
  fingerprints, owner looks, moods, checks, reports, known cards.
- Not in it: passwords, signed-in sessions, sign-in codes, shared project links
  and access requests (all made again), photos sent with a dark-piece report,
  recordings on a card, and anything kept only in one browser or as a file on a
  computer.
- It names people and their addresses. Treat it as private.

Restoring only adds what is missing. It never changes or removes what is there,
so it is safe on a working library, and a restore that stopped can be run again.

A new database table must be added to `BACKUP_TABLES` in
`functions/api/library/_shared/recovery.js` or named as left out in
`tests/recovery-drill.mjs`; the drill fails until it is.

## Not covered here

The daily check of each piece (`docs/card-daily-check.md`) is left out on purpose: its token
belongs to the card. After a restore, turn "Checks once a day" on again beside the piece.

The art site's registry of plates has its own locked archive and its own guide
(`docs/registry-custodian-guide.md` in that repository).
