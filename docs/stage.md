# Stage

Stage is a full-screen view of Layout for playing a piece live, made for an iPad.
Open it from View, Stage, from the Stage button in the tool strip, or at
`#screen=layout&stage=open`. Done returns to Layout with the camera where it was.

## Sources

Rules for which sources may run together are in `lightweaver/src/lib/stageSources.js`.

- **Hands.** Paint live: drag to paint, tap for a ripple, hold to light it all, with
  colour and fold. Record keeps a take the same way Paint live does.
- **Music.** Every look answers sound while Stage is open. `lib/stageReact.js` holds
  the chosen movement and `layoutFrameMapping.js` lays it over each look's own
  reaction. Nothing is saved on a look. The engine is `lib/soundMotion.js`.
  "Plan a show from a song" reads a chosen file, finds quiet, build, peak and rest
  (`lib/stageSong.js`) and gives each part a comp. "Keep as Timeline" adds Moments.
- **Voice.** Hold and hum. Pitch, steadiness and loudness choose colours and pace
  (`lib/stageVoice.js`). "Keep this look" adds a comp. Nothing is recorded.
- **Room.** Follows how loud the room is, slowly (`lib/stageRoom.js`). It works
  only while Stage is open on a screen. It never dims by the clock.
- **Breath.** The parts of `docs/breathe.md`, shown in Stage's panel.

## Light added by Stage

`lib/stageLight.js` is a small register of added light and dimming. Layout's canvas
applies it after Paint live and before the frame goes to the screen and to the card,
so both always show the same thing.

## Limits

Not tried on a real iPad, card, microphone, song or headband. An iPad reaches a card
only through the card's own page relay (`docs/owner-looks.md`, "On an iPhone").
