# Lightweaver words — the one list

Decided by Adrian on 2026-11-19. Each concept has one word on screen. If a screen
needs a word that isn't here, add it to this file first.

The table below is read by `lightweaver/tests/vocabulary.test.mjs`. Every phrase in
backticks in the **Never on screen** column is checked against the text Studio
shows. A phrase written as `="Word"` matches only a string that is exactly that word.

| Concept | Say | Never on screen | Meaning |
|---|---|---|---|
| Writing the project to the card | Save to card | `Install on card`, `Install to card`, `Install project` | Sends the project to the card and reads it back. "Install" and "Update" are reserved for firmware. |
| A complete arrangement | Look | `Scene` | A named arrangement of patterns across sections, with symmetry, tuning and sound where supported. One effect on its own is a **pattern**. |
| Every piece of a place set together | Mood | `Place scene`, `Group scene` | A named setting of a whole place: the look on each piece, the brightness, and playing or paused. One press in "All together" brings it back. Code and docs call the record a scene; the screen never does, because `Scene` is a rejected word for a look. |
| The screen where you browse patterns and fill comps | Patterns | `Patterns & Looks`, `Patterns &amp; Looks` | The menu item and page heading (renamed from Looks on 2026-12-19). Its tabs are Library, Design and Lab; saved looks are a filter in the Library. |
| Joining a card to Studio | Connect | `Pair` | One verb for every way of reaching the card (Wi-Fi, USB, card page). |
| The wire a strip plugs into | Output | `GPIO` | Owners see "Output 1". The GPIO number is a small detail beside it (`Output 1 · GPIO 16`), shown by one formatter, never as the label. |
<<<<<<< HEAD
| The playlist drawn in time | Timeline | (the Timeline itself never says Playlist) | The bar under the Layout canvas: Moments in a row, the layers of the selected Moment, a Brightness line and a Speed line. It edits the same stored list the Playlist screen shows. Code, routes and wire keys keep `playlist`. |
=======
| The order and timing of what plays | Timeline | `Playlist`, `the playlist`, `this playlist`, `card playlist`, `to playlist`, `from playlist`, `in playlist` | The bar under the Layout canvas: Moments in a row, the layers of the selected Moment, a Brightness line and a Speed line. It is the one place for time; the Playlist screen was retired on 2026-12-16 and its address opens the Timeline. Code, routes and wire keys keep `playlist`. |
>>>>>>> origin/claude/timeline-remove-playlist
| One look placed in the Timeline | Moment | (none) | A comp, saved look, pattern or recording with a length, a fade into it, layer changes and a brightness line. A layer's own stretch inside a Moment is a change. |
| A fade that sweeps along the lights | Wipe | (none) | A fade where the new picture arrives light by light instead of all at once, in one of four directions: Forward, Backward, From the middle, From the ends. Part of a Moment's fade or a layer change. |
| A fade that scatters | Dissolve | (none) | A fade where each light changes at its own moment, in a fixed scattered order. The same on the card and in Studio. |
| How fast a Moment's patterns run | Speed line | (none) | A line of points on a Moment, 25 to 400 percent, 100 in the middle. It speeds up or slows down the patterns, never the Moment's length or fades. |

## Words that keep their meaning

- **Pattern**: one effect.
- **Project**: the artwork setup plus its saved looks.
- **Timeline**: the timed order of looks, drawn in time (stored as the playlist).
- **Update**: new card firmware only.

## How the check works

Studio has rejected words on screen today. The test records how many there are
in `lightweaver/tests/vocabulary-baseline.json`, file by file, and fails if a count
goes **up** (a new rejected word was added) or **down** without the baseline being
lowered (so the progress is recorded). After renaming screen text, run:

```bash
cd lightweaver && node tests/vocabulary.test.mjs --update
```

The baseline should only ever shrink, until it is empty.
