import { useState } from 'react';
import { MOOD_EXAMPLES } from '../../../lib/moodReader.js';
import { moodSentence } from '../../../lib/moodWall.js';

// Describe a mood: one line of plain words over the Explore wall. `onDescribe`
// reads them and returns what it understood, or null when it knew no word.
// Before the first try the line beside it offers examples; after, it says how
// the words were read. `showing` is false once the wall has moved on to
// relatives of one tile.
export function MoodField({ onDescribe, showing }) {
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState(''); // what the last try said
  const describe = words => {
    if (!words.trim()) return;
    const read = onDescribe(words);
    setAnswer(read ? moodSentence(read) : 'None of those words are known yet. Try a place, a time of day, the weather, a color or a feeling.');
  };
  return (
    <form className="xp-mood" data-testid="explore-mood" onSubmit={event => { event.preventDefault(); describe(text); }}>
      <input className="xp-mood-input" type="text" value={text} maxLength={160} enterKeyHint="search" autoComplete="off" data-testid="explore-mood-text"
             aria-label="Describe a mood" placeholder="Describe a mood, such as candlelit temple at dusk"
             onChange={event => setText(event.target.value)}/>
      <button type="submit" className="btn primary xp-mood-go" data-testid="explore-mood-go" disabled={!text.trim()}>Show looks</button>
      {answer
        ? <span className="xp-mood-read" role="status" data-testid="explore-mood-read" data-showing={showing ? 'true' : undefined} title={answer}>{answer}</span>
        : (
          <span className="xp-mood-tries" role="group" aria-label="Examples">
            {MOOD_EXAMPLES.map(example => (
              <button key={example} type="button" className="xp-mood-try" data-testid="explore-mood-example"
                      onClick={() => { setText(example); describe(example); }}>{example}</button>
            ))}
          </span>
        )}
    </form>
  );
}
