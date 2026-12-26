# Live from far away: the plan

Status: a plan. Nothing is built. Adrian chose this on 2026-12-26: "Live while I am playing" (press
Go live in Studio, the pieces open a line for that session only, and it closes when you stop).
It is for looking after pieces: see what each one does, try a look, set the brightness, restart.

## The one limit

A piece asks the website once a day and is silent in between. So it cannot hear "Go live" the
moment it is pressed. A line that opens at once would need a piece that keeps listening, which is
the traffic Adrian turned down on 2026-12-12 and 2026-12-26.

Three ways a waiting Go live reaches a piece:

| Way | How soon |
|---|---|
| Someone there opens the app beside the piece | at once: the app tells the piece to ask now |
| Someone there pulls the plug and puts it back | about 3 minutes |
| Nobody does anything | at the next nightly ask, so book a time: "Go live tonight at 03:30 there" |

## How it works

1. In Studio an owner presses Go live on a piece or a linked set. The website keeps that wish for
   24 hours with an end time.
2. At its next ask the piece gets `live: { url, untilS }` beside the ordinary answer.
3. The piece opens one secure line to the website and says it is there. Studio shows "Left is on
   the line".
4. Studio sends only what "All together" already sends: a look, brightness, play, pause, off, a
   restart. No files, no card software and no light-by-light picture go this way.
5. It ends when the owner presses Stop, after 10 minutes without a press, or after 60 minutes. The
   piece then goes back to asking once a day. A restart ends it too.
6. The piece keeps playing as it was if the line drops.

## What it needs

- Card: a WebSocket client on the secure connection the daily check already has, about 200 lines.
  Commands go through the same function as `/api/control`, so no second set of rules.
- Website: one Durable Object per session to join Studio and the pieces. The project already has a
  Durable Object binding. Check the cost on the current Cloudflare plan before building.
- Rights: owner only, the piece's own token, one session at a time for each piece, a visible line
  in the owner's app there: "The maker is looking after this piece now".

It is a card change, so it either rides in this update or waits for the next. The daily check brings
later card software by itself once that is proven, so leaving it out does not cost a visit.
