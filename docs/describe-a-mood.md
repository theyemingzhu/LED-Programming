# Describe a mood, get a look

In Layout, Swatches, Explore: type a mood in plain words ("candlelit temple at
dusk") and the wall fills with 15 looks for it, moving on the artwork. Trying,
keeping and closing work as they always did in Explore. New wall shows more for
the same words.

It is a word list, not an AI service: no key, no cost, nothing leaves the
browser, and the same words always give the same wall. The honest limit is that
it only knows the words in the list. It says how it read the sentence and names
any word it did not know.

## How it works

- `lightweaver/src/lib/moodReader.js` reads the sentence. Each concept is one
  idea with all its words, and says which colors, movement, pace, brightness and
  existing patterns suit it. Plurals, endings and one slip of the finger are
  read; "no red" and "not too bright" take an idea away.
- `lightweaver/src/lib/moodWall.js` makes the wall: about half are patterns from
  the banks (the signature collection first where it fits), some in the mood's
  colors, and the rest are new ones. Two ideas mix: the shadows of one palette
  under the highlights of the other.
- With a card connected, only looks and colors that card plays as shown are
  offered.

To teach it a word, add the word to a concept in `moodReader.js`, or add a
concept, and run `node --test lightweaver/src/lib/moodWall.test.js`.
