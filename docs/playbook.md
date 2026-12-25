---
title: "The playbook: who Lightweaver is for, and how each person gets what they came for"
kg:
  id: led:playbook
  type: document
  status: active
  audience: private
  relations:
    depends_on: ["led:registry-keepers", "art:part:piece", "art:part:plate", "art:part:keeper"]
---

# The playbook

One place that shows what Lightweaver is for, who uses it, how each person gets
what they came for, and how the parts connect. It is walked, not written: every
picture is taken by a test that goes through the running app.

## What is here

- `playbook/playbook.json`: the content. The purpose, the people, the journeys
  (one for each thing a person wants to do) and the parts with what they touch.
- `playbook/screens/<journey>/`: the pictures, and `marks.json`, which says where
  the numbered marks sit. Both are written by the walk, never by hand.
- `playbook/page/`: the page that shows it. It reads the JSON and the pictures from
  its own folder, so put the three together to open it.

This is only the side an owner of a piece may read. Problems, plans and the
maker's own notes are kept outside this repository, and never go in these files.

## Walk a journey again

From `lightweaver/`:

```bash
npx playwright test tests/playbook-walk.spec.ts --project=chromium
```

That proves the journey still works. To take its pictures and marks again:

```bash
LW_PLAYBOOK_DIR=../docs/playbook/screens/first-evening npx playwright test tests/playbook-walk.spec.ts --project=chromium
```

It uses a made-up owner and the practice card. No real mail, card or account.
Joining the piece's own Wi-Fi network and typing the password on the piece's page
cannot be walked this way: the pictures are real, the joining is pretended. It is
the Android and Chrome walk; an iPhone owner sees other screens.

The spec also checks that its steps and marks match `playbook.json`, so a step
added to one and not the other fails.

## When something changes

A feature is not finished until the playbook knows about it. In the same change:

1. Add or update its part in `playbook.json`: what it is for, who uses it, what it
   touches. Draw a link only where a real door, route or shared record exists.
2. If a journey passes through it, update the steps and take the pictures again.
3. If no journey needs it, say so. Either a journey is missing, or the feature is.

Ids such as `led:journey:first-evening` and `led:part:looks` never change and are
never used again for something else, because notes and checks hang on them.
