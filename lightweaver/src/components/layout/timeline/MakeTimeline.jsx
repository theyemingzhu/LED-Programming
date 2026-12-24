import { useEffect, useMemo, useRef, useState } from 'react';
import { CHARACTERS, LENGTHS, generateTimeline } from '../../../lib/timelineGenerator.js';
import { formatPaceSeconds } from '../../../lib/patternPace.js';

const CHARACTER_TEXT = {
  calm: { name: 'Calm evening', line: 'Long Moments at gallery pace, slow 20 second fades, brightness eases down through the loop.' },
  drift: { name: 'Slow drift', line: 'One comp all the way at gallery pace. A few layers change in each Moment; nothing ever cuts.' },
  lively: { name: 'Lively', line: 'Short Moments, quick fades, full brightness.' },
};
const driftLine = result => (result.playlist.some(entry => entry.changes?.length) ? CHARACTER_TEXT.drift.line : 'Slow Moments at gallery pace with long fades; nothing ever cuts.');
const loopLength = result => {
  const seconds = result.playlist.reduce((sum, entry) => sum + (entry.dwellSeconds || 0), 0);
  const hours = seconds / 3600;
  if (hours >= 0.95 && Math.abs(hours - Math.round(hours)) < 0.05) return Math.round(hours) === 1 ? 'about an hour' : `about ${Math.round(hours)} hours`;
  return formatPaceSeconds(seconds);
};

const stripBackground = colours => (colours.length > 1 ? `linear-gradient(90deg, ${colours.join(', ')})` : colours[0] || undefined);

function MiniLoop({ preview }) {
  return (
    <span className="tl-make-strip" aria-hidden="true">
      {preview.map((cell, index) => <i key={`${cell.id}-${index}`} style={{ flexGrow: cell.seconds, background: stripBackground(cell.colours) }}/>)}
    </span>
  );
}

/**
 * The "Make a timeline for me" chooser: three characters, each drawn as the
 * loop it would make. "Use this" asks first when Moments already exist.
 */
export function MakeTimeline({ inputs, existing, onUse, onClose, onFromArtwork = null }) {
  const [seed, setSeed] = useState(0);
  const [character, setCharacter] = useState('calm');
  const [lengthId, setLengthId] = useState(LENGTHS[0].id);
  const minutes = LENGTHS.find(item => item.id === lengthId)?.minutes ?? null;
  const [asking, setAsking] = useState(false);
  const ref = useRef(null);
  const results = useMemo(() => Object.fromEntries(CHARACTERS.map(name => [name, generateTimeline({ character: name, ...inputs, seed, minutes })])), [inputs, seed, minutes]);
  const nothing = !results.calm.playlist.length;
  const sources = inputs.comps.length + inputs.savedLooks.length;

  useEffect(() => {
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    ref.current?.querySelector('.tl-make-card')?.focus();
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  const use = () => {
    if (existing > 0 && !asking) { setAsking(true); return; }
    onUse(results[character]);
  };

  return (
    <div ref={ref} className="tl-make" role="dialog" aria-label="Make a timeline for me" data-testid="timeline-make-panel">
      <div className="tl-make-bar">
        <span className="tl-make-title">Make a timeline for me</span>
        <button type="button" className="tl-btn" aria-label="Close" data-testid="timeline-make-close" onClick={onClose}>
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false"><path d="m3 3 6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
        </button>
      </div>
      {nothing ? (
        <p className="tl-make-empty" data-testid="timeline-make-empty">There are no comps, saved looks or card looks to build a timeline from yet.</p>
      ) : (
        <div className="tl-make-cards" role="group" aria-label="Kinds of timeline">
          {CHARACTERS.map(name => (
            <button key={name} type="button" className={`tl-make-card${character === name ? ' is-picked' : ''}`} aria-pressed={character === name}
                    data-testid={`timeline-make-${name}`} onClick={() => { setCharacter(name); setAsking(false); }}>
              <MiniLoop preview={results[name].preview}/>
              <strong>{CHARACTER_TEXT[name].name}</strong>
              <span>{name === 'drift' ? driftLine(results.drift) : CHARACTER_TEXT[name].line}</span>
            </button>
          ))}
        </div>
      )}
      {!nothing && (
        <div className="tl-make-length" role="group" aria-label="How long">
          <span className="tl-make-length-label">How long</span>
          {LENGTHS.map(item => (
            <button key={item.id} type="button" className={`tl-make-length-btn${lengthId === item.id ? ' is-picked' : ''}`} aria-pressed={lengthId === item.id}
                    data-testid={`timeline-make-length-${item.id}`} onClick={() => { setLengthId(item.id); setAsking(false); }}>{item.name}</button>
          ))}
          <span className="tl-make-length-total" data-testid="timeline-make-total">
            {results[character].playlist.length} {results[character].playlist.length === 1 ? 'Moment' : 'Moments'}, {loopLength(results[character])}{character === 'lively' && minutes ? ' (Lively stays short)' : ''}
          </span>
        </div>
      )}
      {!nothing && (
        <div className="tl-make-foot">
          {asking ? (
            <p className="tl-make-note" role="alert" data-testid="timeline-make-confirm">Replace the {existing} {existing === 1 ? 'Moment' : 'Moments'} you have?</p>
          ) : (
            <p className="tl-make-note">{sources > 0 ? `Uses your ${[inputs.comps.length ? `${inputs.comps.length} ${inputs.comps.length === 1 ? 'comp' : 'comps'}` : '', inputs.savedLooks.length ? 'saved looks' : ''].filter(Boolean).join(' and ')}.` : 'Uses the card’s own looks.'}</p>
          )}
          {onFromArtwork && !asking && <button type="button" className="tl-make-btn" data-testid="timeline-make-from-artwork" onClick={onFromArtwork}>From the artwork…</button>}
          {asking ? (
            <>
              <button type="button" className="tl-make-btn" data-testid="timeline-make-cancel" onClick={() => setAsking(false)}>Cancel</button>
              <button type="button" className="tl-make-btn is-main" data-testid="timeline-make-replace" onClick={use}>Replace</button>
            </>
          ) : (
            <>
              <button type="button" className="tl-make-btn" data-testid="timeline-make-another" onClick={() => setSeed(value => value + 1)}>Try another</button>
              <button type="button" className="tl-make-btn is-main" data-testid="timeline-make-use" onClick={use}>Use this</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
