import { useEffect, useMemo, useRef, useState } from 'react';
import { SHOW_MOODS } from '../../../lib/showMoods.js';
import { planShow, showOrder } from '../../../lib/showComposer.js';
import { PartsPicture, partColour } from './PartsPicture.jsx';
import { ShowPicture } from './ShowPicture.jsx';

export const SHOW_LENGTHS = Object.freeze([
  Object.freeze({ id: 'short', minutes: 5, name: '5 minutes' }),
  Object.freeze({ id: 'quarter', minutes: 15, name: '15 minutes' }),
  Object.freeze({ id: 'hour', minutes: 60, name: 'An hour' }),
  Object.freeze({ id: 'evening', minutes: 180, name: 'All evening' }),
]);

function MoodCard({ mood, plan, art, picked, onPick, onUse }) {
  const [comp, setComp] = useState(0);
  return (
    <button type="button" className={`shw-mood${picked ? ' is-picked' : ''}`} aria-pressed={picked} data-testid={`show-mood-${mood.id}`} onClick={onPick} onDoubleClick={onUse}>
      <ShowPicture strips={art} plan={plan} label={`Your piece playing ${mood.name}`} onComp={setComp}/>
      <span className="shw-mood-text"><strong>{mood.name}</strong><span>{mood.line}</span></span>
      <span className="shw-mood-comps" aria-hidden="true">
        {plan.comps.map((item, index) => <i key={item.name} className={index === comp ? 'is-on' : ''}/>)}
        <em>{plan.comps[comp]?.name}</em>
      </span>
    </button>
  );
}

/**
 * The step after dropping artwork in: how the piece was read on the left, and
 * six finished shows playing on it on the right. Nothing is written until one is used.
 */
export function MakeShow({ reading, strips, art = strips, start, existing, onUse, onClose }) {
  const [readingId, setReadingId] = useState(start?.readingId || reading.recommended);
  const [moodId, setMoodId] = useState(start?.moodId || SHOW_MOODS[0].id);
  const [lengthId, setLengthId] = useState(start?.lengthId || 'quarter');
  const [seed, setSeed] = useState(start?.seed || 0);
  const [active, setActive] = useState(null);
  const [asking, setAsking] = useState(false);
  const ref = useRef(null);
  const chosen = reading.readings.find(item => item.id === readingId) || reading.readings[0];
  const { parts } = chosen;
  const plans = useMemo(() => new Map(SHOW_MOODS.map(mood => [mood.id, planShow({ parts, moodId: mood.id, seed })])), [parts, seed]);
  const minutes = SHOW_LENGTHS.find(item => item.id === lengthId).minutes;
  const mood = SHOW_MOODS.find(item => item.id === moodId);

  useEffect(() => {
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    ref.current?.querySelector('.shw-mood.is-picked')?.focus();
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  const use = id => {
    if (existing > 0 && !asking) { setMoodId(id); setAsking(true); return; }
    onUse({ plan: plans.get(id), minutes, choice: { readingId: chosen.id, moodId: id, lengthId, seed } });
  };
  const change = set => value => { set(value); setAsking(false); };

  return (
    <div ref={ref} className="shw" role="dialog" aria-label="Make a show from this piece" data-testid="make-show">
      <div className="shw-bar">
        <span className="shw-title">Make a show from this piece</span>
        <button type="button" className="shw-close" aria-label="Close" data-testid="make-show-close" onClick={onClose}>
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false"><path d="m3 3 6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
        </button>
      </div>
      <div className="shw-body">
        <div className="shw-read">
          <PartsPicture strips={strips} parts={parts} active={active} onActive={setActive}/>
          {reading.readings.length > 1 && (
            <div className="shw-segments" role="group" aria-label="Divide the piece by">
              {reading.readings.map(item => (
                <button key={item.id} type="button" aria-pressed={item.id === chosen.id} className={item.id === chosen.id ? 'is-picked' : ''}
                        data-testid={`show-reading-${item.id}`} onClick={() => change(setReadingId)(item.id)}>{item.name}</button>
              ))}
            </div>
          )}
          <ul className="shw-parts" aria-label="Parts of the piece">
            {parts.map((part, index) => (
              <li key={part.id} data-testid="show-part" className={active === part.id ? 'is-active' : ''} onPointerEnter={() => setActive(part.id)} onPointerLeave={() => setActive(null)}>
                <i style={{ background: partColour(index) }}/><span>{part.name}</span><small>{part.leds} LEDs</small>
              </li>
            ))}
          </ul>
        </div>
        <div className="shw-moods" role="group" aria-label="Shows">
          {SHOW_MOODS.map(item => (
            <MoodCard key={item.id} mood={item} plan={plans.get(item.id)} strips={strips} picked={item.id === moodId}
                      onPick={() => change(setMoodId)(item.id)} onUse={() => use(item.id)}/>
          ))}
        </div>
      </div>
      <div className="shw-foot">
        <span className="shw-foot-label" id="shw-length">How long</span>
        <div className="shw-segments" role="group" aria-labelledby="shw-length">
          {SHOW_LENGTHS.map(item => (
            <button key={item.id} type="button" aria-pressed={item.id === lengthId} className={item.id === lengthId ? 'is-picked' : ''}
                    data-testid={`show-length-${item.id}`} onClick={() => change(setLengthId)(item.id)}>{item.name}</button>
          ))}
        </div>
        {asking
          ? <p className="shw-note" role="alert" data-testid="make-show-confirm">Replace the {existing} {existing === 1 ? 'Moment' : 'Moments'} on your Timeline?</p>
          : <p className="shw-note" data-testid="make-show-total">{parts.length} {parts.length === 1 ? 'layer' : 'layers'}, 6 comps, {showOrder(minutes).length} Moments</p>}
        {asking
          ? <button type="button" className="shw-btn" data-testid="make-show-cancel" onClick={() => setAsking(false)}>Cancel</button>
          : <button type="button" className="shw-btn" data-testid="make-show-another" onClick={() => setSeed(value => value + 1)}>Try others</button>}
        <button type="button" className="shw-btn is-main" data-testid="make-show-use" onClick={() => use(moodId)}>{asking ? 'Replace' : `Use ${mood.name}`}</button>
      </div>
    </div>
  );
}
