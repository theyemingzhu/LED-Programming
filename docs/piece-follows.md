# The piece follows the screen

Adrian, 2026-12-26: "I shouldn't have to hit save for it to work." What the preview
shows is what the piece shows, with nothing to press.

## Following

- With the card connected, Layout and Patterns light the piece by themselves. There is
  no Live button and no "Preview on card".
- **Layout** sends the frames the artwork draws, from every panel (Wiring sends its white
  marker with a blue first and a red last LED). Code: `useFollowArtwork.js`, `WiringPanel.jsx`.
- **Patterns** sends the open comp's frames (`CompCardPreview.jsx`). A single look is
  played by the card itself, so there it is sent as a look.
- Only the piece being edited is lit. A card that says it holds another project is left alone.
- After a fault it tries again after 3, 6, 12 and then every 30 seconds.
- **Stop lights** means stop: the piece stays stopped until the open design changes, or
  another page is opened.

## Storing

Two minutes after the last edit Studio stores the design on the piece, so it plays with
Studio closed. Each store restarts the card and its lights pause for about 15 seconds.
Code: `lib/keepOnPiece.js`, `hooks/useKeepOnPiece.js`.

- Opening a design never stores it. Only an edit starts the wait, and that survives a reload.
- It stores only on a card this browser has saved this same project to before, and only if
  no other window has changed the card since. A first save, another project and a card
  changed elsewhere keep the Save to card button.
- A wiring change the card would hold back for its light test is never stored by itself.
- It waits while a light test, Stage or an install has the card.
- After two failed tries it stops and shows Save to card. It never moves the owner to
  another page and never asks a question.
- Closing Studio sooner leaves the piece playing what it stored before. The wait goes on
  the next time the project is open in that browser.

## The words at the top right

`PieceStatus.jsx`. A press on the words stores the design now; nobody has to.

| Words | When |
| --- | --- |
| The piece follows your screen | frames, or this look, are on the lights |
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
