# Rehearsal: pieces playing together

Walk this list in the studio with two pieces, for example the tree and the mandala. Then
walk it again from far away (part D) before it counts for Austin. Each line is one action
and what you should see. Tick the box only if you saw exactly that. If a line fails, write
what you saw beside it and stop.

How it works: `docs/place-set.md`. Written from the code on 2026-12-26. Nothing here has
been run on real cards yet.

## Rules

- Nothing is written to a real card without the owner's yes.
- Save a full copy of the card's project before writing and restore it after.
- Never raise brightness or the power limit while a strip runs from a computer's USB port.

Choosing a look, a brightness, play or a mood in parts A and B does not change the project
on a card. Loading a version, changing the number of lights and updating a card do.

## Before you start

- [ ] Both pieces are on their own power supply and lit, on the same Wi-Fi as the computer.
- [ ] Each piece's Card Home says card software 1.5.0 or later. An older card still changes
  its look, but it does not play in step.
- [ ] Both pieces' projects are in the online library.

Card software on piece 1: ________  piece 2: ________  Date: ________

## A. Linking. You can run this today

- [ ] **1.** Open Home, Artworks and places, Edit, and make a new place called "Studio
  test". **See:** the place in the list.
- [ ] **2.** Press "Find cards on this Wi-Fi". **See:** both cards by name.
- [ ] **3.** Add each piece to the place with "Add artwork", its own project and its own card.
  **See:** two pieces under "Studio test".
- [ ] **4.** Press the send button on each piece's row. This sends the version to the website,
  not to the card. **See:** a version number on each row.
- [ ] **5.** Press "All together" on the place. **See:** both shapes side by side, then the
  buttons All, 1 Left, 2 Right.
- [ ] **6.** Press "Open the wall" (on a computer). **See:** "2 of 2 found", and the real
  shapes, the bigger piece drawn bigger.
- [ ] **7.** If they hang the other way round, drag one past the other. **See:** "The order is
  saved.", and 1 is the piece that hangs on the left.
- [ ] **8.** Press Blink beside piece 1, then beside piece 2. **See:** the left piece dims for a
  moment, then the right one.
- [ ] **9.** Press All, then a look. **See:** both pieces change. The screen says "Changed on 2 of
  2. Playing left to right.", and that one picture needs a card update. The right piece follows a little more than half a second behind.
- [ ] **10.** Press "Same look on each". **See:** both pieces move at the same moment.
- [ ] **11.** Press 1, then another look. **See:** only the left piece changes.
- [ ] **12.** Press 2, then another look. **See:** only the right piece changes.
- [ ] **13.** With 2 still chosen, move the brightness down. **See:** only the right piece dims.
- [ ] **14.** Press All and move the brightness down. **See:** both dim.
- [ ] **15.** Press play, then pause. **See:** the pieces that hold a playlist start it, then hold
  still. A piece with no playlist does not change, and the screen says it "did not answer". That is
  expected on this line only.
- [ ] **16.** Close the wall. In All together press "Save as mood" and give it a name. Change the
  look on both, then press the mood. **See:** both go back to how they were when you saved it.
- [ ] **17.** Press 2, then reload the page and open "All together" again. **See:** 2 is still
  chosen.

Linking, as the owner of the pieces does it. Sign in on a phone with a customer account that has
both pieces.

- [ ] **17a.** Open Your pieces. **See:** "2 pieces play together" under the name of the place.
- [ ] **17b.** Press "All together", then "Linked pieces". **See:** a card for each piece, both
  switched on, and "found" on both.
- [ ] **17c.** Press Blink on each card. **See:** that piece dims for a moment, and only that one.
- [ ] **17d.** Drag the second card above the first by its handle, then press Done. **See:** 1 is now the
  other piece.
- [ ] **17e.** Open the same place on the computer. **See:** the same order there.
- [ ] **17f.** On the phone press "Linked pieces", switch one piece off and press Done. **See:** "Link
  pieces to play them together." and each piece with its own look and brightness.
- [ ] **17g.** Change the look of one. **See:** only that piece changes.
- [ ] **17h.** Press "Linked pieces", switch it on again, put the order right and press Done. Press All, then
  a look. **See:** both pieces change.

## B. Faults on purpose. You can run this today

- [ ] **18.** With both pieces playing in step, pull the plug of piece 2. **See:** piece 1 keeps
  playing.
- [ ] **19.** Press All and a look, with piece 2 still unplugged. **See:** within about five
  seconds piece 1 changes, and the screen says "Changed on 1 of 2." and names piece 2 as the
  one that did not answer.
- [ ] **20.** Press "Look again". **See:** "1 of 2 found" on the wall.
- [ ] **21.** Plug piece 2 back in and wait a minute. **See:** it lights by itself, with the look
  its project starts with, or its playlist if it has one. That may not be the look you chose
  last, and its brightness is the saved one. It is not in step with piece 1.
- [ ] **22.** Press "Look again", then All and a look. **See:** "Changed on 2 of 2." and both are in
  step again.
- [ ] **23.** Switch the Wi-Fi router off for two minutes. **See:** both pieces keep playing.
- [ ] **24.** Switch the router on and wait three minutes. Press "Look again". **See:** "2 of 2 found"
  without touching either piece. Then press a look: both change.
- [ ] **25.** Close the browser and open it again. **See:** the pieces played on. Your choice (All, 1
  or 2) is remembered.
- [ ] **26.** Open the same place on a phone and on the computer. Choose a look on the phone.
  **See:** both pieces change. The computer still shows the old look until you press "Look
  again" there.
- [ ] **27.** Choose 1 on the phone and All on the computer. **See:** each keeps its own choice. The
  last press is what plays.

What the code says about these, and where:

- The start after a power cut: `setup()` in `firmware/lightweaver-controller/src/main.cpp`. If a
  card crashes and restarts twice within a minute it shows plain warm white instead.
- Not in step after a power cut: the shared clock is never saved
  (`src/LightweaverSharedClock.h`). The next look or mood under All sends it again. Brightness,
  off and play do not.
- The router: a card tries again every 10 seconds. After a minute without Wi-Fi it also opens its
  own setup network and keeps trying (`src/LightweaverConnectivityPolicy.h`). That a card is back
  within three minutes is not proven.

## C. Waiting on a card update. NOT RUNNABLE YET

Do not tick these. None of it is in card software today. They are here so that nobody
believes they were tested.

- **28. NOT RUNNABLE YET.** One seamless picture across both pieces. It is built and waits for the
  next card update. After it: save each piece to its card once, press All, then a look. **See:**
  "Playing one picture across the 2 pieces.", and a wave that leaves the left piece enters the
  right one.
- **29. NOT RUNNABLE YET.** The pieces stay in step by themselves for days. Today they drift
  slowly until someone presses a look.
- **30. NOT RUNNABLE YET.** The pieces come back in step by themselves after a power cut.
- **31. NOT RUNNABLE YET.** A nightly check for a new version. Today a card never contacts the
  internet: its software has no code that makes an outside web request.
- **32. NOT RUNNABLE YET.** Card software that installs by itself. Today a person starts every
  update from a browser on the same Wi-Fi.
- **33. NOT RUNNABLE YET.** Several nights in a row of 31 and 32 with nobody there.
- **34. NOT RUNNABLE YET as an overnight test.** Power cut in the middle of an update. Do not try
  this on a piece you cannot reach with a USB cable. What is known:
  - **Cut or lost Wi-Fi while the new software is being copied:** the card stays on the old
    software. It is written beside the old one, and the card changes over only after the whole
    copy is checked, written and read back (`src/LightweaverFirmwareUpdate.cpp`). Read in the
    code, not tried on a card.
  - **Cut in the exact moment of changing over:** not proven.
  - **New software that installs but starts badly:** not proven that the card goes back by itself.
    The card has a 30 second health check that would do it (`src/LightweaverFirmwareBootHealth.cpp`),
    but it acts only if the card's system still marks the new software as on trial. Nothing in
    this repository makes sure of that.
  - `docs/deployment-checklist.md` lists both the update test and the power loss test as
    UNPERFORMED.

Before 31 to 33 can be used in Austin, 34 has to pass on a card on the bench.

## D. The run that counts: from far away

Do this after every line in A and B is ticked.

- [ ] **35.** Leave the studio computer on, on the same Wi-Fi as the pieces, set not to sleep. Point a
  camera at both pieces. Go somewhere else, on another network.
- [ ] **36.** Connect to the studio computer by remote control. **See:** its screen and the camera.
- [ ] **37.** Walk A again, lines 5 to 17h, through the remote computer. Nobody touches the pieces.
- [ ] **38.** Walk B again, lines 18 to 27. One person in the studio may pull the plug and switch the
  router, and does nothing else. **See:** remote control also comes back after the router line.
- [ ] **39.** Restart the studio computer from far away. **See:** you can connect again with nobody
  pressing anything.
- [ ] **40.** Leave it one night. Connect in the morning. **See:** both pieces lit and "2 of 2 found".

## Optional: a third piece, like Austin

A test card on the bench, set to 400 lights, stands in for the third square. Changing the number of
lights writes to that card, so the rules at the top apply. A 400 light strip needs its own power
supply, not the computer's USB port. A card with no strip on it works too: it answers, but you
cannot see it.

- [ ] **41.** Add it to the place. **See:** All, 1 Left, 2 Middle, 3 Right, and "3 of 3 found".
- [ ] **42.** Walk lines 7 to 22 again with three.
