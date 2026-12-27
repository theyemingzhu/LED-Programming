# The piece follows the screen

Adrian, 2026-12-26, "I shouldn't have to hit save for it to work."
The first deliberate edit or play can take a free card. A second window
can work on its own draft. See [Who has control and what plays](control-and-play-order.md)
for handoffs between screens, computers and patterns within a comp.

## Following

- With an eligible controller and matching project, Layout and Patterns can
  follow edits without a separate Live or Save press. Opening the editor in
  another window cannot grant it control. Check **What plays** beside the
  comps for the current source, draft rows and pattern coverage.
- **Layout** sends the frames the artwork draws, from every panel (Wiring sends its white
  marker with a blue first and a red last LED). Code: `useFollowArtwork.js`, `WiringPanel.jsx`.
- **Patterns** sends the open comp's frames (`CompCardPreview.jsx`). A single look is
  played by the card itself, so there it is sent as a look.
- Only the piece being edited is lit. A card that says it holds another project is left alone.
- Before automatic frames begin, Studio checks whether the controller
  reports a blackout. A controller can keep the selected pattern while
  its lights are off. In that case the screen says “Lights are off” and
  waits. Automatic preview and storage can resume after the controller
  reports that the lights are on. A deliberate wiring test has its own
  controls.
- After a fault it tries again after 3, 6, 12 and then every 30 seconds.
- **Stop lights** ends following. Returning to the page gives no new
  window permission to play, edit or save on the card.

## Storing

After two quiet minutes Studio can store an eligible edit on the piece for
standalone playback. A store can restart the card and pause lights for about 15 seconds.
Code: `lib/keepOnPiece.js`, `hooks/useKeepOnPiece.js`.

- Opening a design never stores it. A pending draft can survive reload.
  Permission to store belongs to the original edit and owner generation.
  A new document or another controller cannot revive that permission.
- It stores only on a card this browser has saved this same project to before, and only if
  no other window has changed the card since. A first save, another project and a card
  changed elsewhere keep the Save to card button.
- A wiring change the card would hold back for its light test is never stored by itself.
- While Studio checks a single pattern, it holds the automatic save. A matching
  name alone cannot confirm the settings on each section. After a lost reply
  Studio checks the same card and the requested sections. One missed read
  there can get a second read. A refusal or incomplete answer leaves the
  preview unconfirmed. Opening Layout and returning to Patterns gives no
  permission to store it. Confirm a new choice for that section first.
- It waits while a light test, Stage or an install has the card.
- After two failed tries it stops and shows Save to card. It never moves the owner to
  another page and never asks a question.
- Closing Studio leaves the card with its own playback. Check the stored
  project and startup settings separately before relying on standalone use.

## The words at the top right

When the piece is following the screen, pressing its status stores the
design immediately. Waiting for the automatic save also works.

| Words | When |
| --- | --- |
| The piece follows your screen | Studio has a matching live result. Check storage and physical output separately. |
| Editing a draft | This editor has no current authority to send the edit. |
| Preview stopped | Rendering stopped. Automatic storage is held. |
| Checking playback… | Studio is checking the effect of the last pattern press |
| Select the pattern again | Studio could not confirm the preview and has paused storage |
| Reaching the piece, Reconnecting | starting, or coming back after a gap |
| Keeping it on the piece | storing, lights pause about 15 seconds |
| On the piece, Playing its own looks | nothing here is lighting it |
| Another window has the lights | with "Take back" |
| Piece not connected | no card |

"Saved online" is read out but not shown on Layout and Patterns while the card is
connected and everything is saved: it read as "saved on the piece".

## Several cards

A design is stored by itself only on the card this browser saved it to, while
that card still reports the same project. A card that was erased, or that holds
another piece, gets nothing stored and no lights by itself. A design that was
changed, left for another piece before the two minutes were up and then opened
again shows Save to card once: Studio no longer holds its own proof of what it
stored there, so it asks for a press.
