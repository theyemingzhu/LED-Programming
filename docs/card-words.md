# A word for each card

Every card goes by one simple word, such as Sky, Spirit or Steel, so a person can
tell which card is which. The word is the card's name until somebody gives it
another one.

**Where the word comes from.** The last two bytes of the card's permanent number
pick one of 256 words (`lightweaver/src/lib/cardWords.js`). Nothing is stored, so
the word is the same after a full erase, on every computer, over USB and over
Wi-Fi. Cards bought together, whose numbers follow each other, never share one.

**The list never changes.** The place of a word in the list is its meaning. A
changed list would rename cards in people's homes. A test holds a fingerprint of
it. No word is the name of a pattern, except Night, which Adrian asked for.

**Two cards with one word.** For any two cards the chance is 1 in 256. When it
happens among one person's cards, the card met first keeps the word and the later
one goes by the next free word in the list. That choice is kept in the browser
and follows the account's order of cards, so two computers agree. A word somebody
typed as a name is not given to another card.

**Which name wins** (`lib/cardDisplayName.js`): the card's own name, then this
browser's label, then the account's name, then the word. Two cards somebody gave
the same name show their words beside it in the card list.

**Where the number still shows.** Installing, erasing and batch production ask a
person to check the exact card, so those screens keep the full number. Elsewhere
it is on hover.

**The card's own Wi-Fi** is called "Lightweaver-" and the word ("Lightweaver-Sky").
The card software holds the same list, written by
`lightweaver/scripts/generate-card-words-table.mjs` and compared for every
possible number by `firmware/lightweaver-controller/tests/card-words.mjs`. The
card reports the name as `setupNetwork` in its status, its firmware info and its
USB hello, and Studio remembers it (`noteSetupNetwork` in `lib/cardIdentity.js`).

- The Wi-Fi name does not follow a rename. Printed cards and phones that joined
  once must keep finding it.
- Two cards with one word (see above) broadcast one Wi-Fi name. Once joined,
  Studio still checks the card's number.
- Older card software uses four characters of the number ("Lightweaver-4F7C") and
  reports nothing. Until a card has said its name, Studio and the printed card
  show both names, so a print stays true after a card update.
- The address `lightweaver-4f7c.local` and the label search tools show keep the
  number, because no two cards share it.
