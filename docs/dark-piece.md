# When a piece goes dark

What an owner sees, how the maker finds out, and what is kept. Approved by
Adrian on 2026-12-22. Drawings: https://claude.ai/artifact/TEmAuE71NGbp1aFwv7woVc

The card never reports by itself (THINKING.md, 2026-12-12). A report goes out
only when a person presses Send.

## 1. Finding the cause

| It is | The card | Most likely |
|---|---|---|
| lit | answers | nothing is wrong |
| lit | silent | the Wi-Fi changed; the piece plays on without it |
| dark | answers | switched off, else the strip lost power or a wire is loose |
| dark | silent | no power at the card |

`src/lib/darkPiece.js` holds this and every word on the screens, in the list and
in the email, so the three never disagree.

## 2. The owner's path

`components/pieces/DarkHelp.jsx`: is it lit, push every plug in, unplug it and
count to ten, give it a minute, try another socket, then back or tell the maker,
then sent, seen, back on. It keeps the step only. Another socket is asked for
only while the card is silent: a card that answers has power. That it was tried
goes in the note, so the table did not change.

Each try has a picture (`HelpPicture.jsx`). They are drawings standing in for
real photos: put a photo in `public/help/` and name it in `lib/helpPhotos.js`.

- **In the player** (`PieceRemote.jsx`) it starts by itself when the piece does
  not answer, when its lights are found turned off, or when the card's crash
  log shows two or more power losses. "Is it dark?" opens it at any time.
- **From the plate** (`#screen=help&plate=AR-...&name=Lotus`, `PlateHelp.jsx`)
  with no account. It never asks the card anything, and asks for an email.

Owner screens say "the maker", never a name.

## 3. Routes

| Route | Who | What |
|---|---|---|
| `GET /api/library/artworks/:id/help` | anyone who sees the piece | their open report, and whether an email is known |
| `POST` same | same | send a report |
| `DELETE` same | same | it came back on |
| `GET /api/library/reports` | owner, worker | every open report |
| `GET /api/library/reports/:id/photo` | owner, worker | the photo |
| `POST /api/library/reports/:id/seen` | owner, worker | seen; the person is emailed once |
| `POST /api/library/reports/:id/back-on` | owner, worker | closes every open report of that piece |
| `POST /api/help` | anyone, same origin | a report by plate, email required |

At most ten a day per person or address, and ten per plate.

## 4. What is kept

Migration `0016_artwork_reports.sql`: the table `artwork_reports` and the column
`artworks.plug_note` ("Low on the right"), set in Artworks and shown in the
plugs step. A photo is shrunk in the browser, which also drops where it was
taken, and sits in the project bucket. A report and its photo are removed 90
days after the piece is back on. `PrivacyHelp.jsx` says this to people; change
both together.

The email goes to `STUDIO_HELP_TO`, else hello@mandalacodes.com, through the
same sender as sign-in codes. Its reply goes to the person who wrote. A report
is saved before the email is tried, so a failed email loses nothing.
