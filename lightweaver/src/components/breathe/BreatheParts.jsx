import { useEffect, useState } from 'react';
import { BREATHS } from '../../lib/breathe/breath.js';
import { MIND_COLOURS } from '../../lib/breathe/breatheLight.js';
import { SESSION_MINUTES } from '../../lib/breathe/breatheSession.js';
import { MINDS, MIND_NAMES } from '../../lib/breathe/mind.js';
import './breathe.css';

const FOLLOWS = [
  { id: 'breath', name: 'Your breath', line: 'No headband needed. The colours travel from gold to green to violet as you settle.' },
  { id: 'muse', name: 'Muse headband', line: 'Gold when your mind is busy, green when you are calm, violet when you are deeply relaxed.' },
  { id: 'practice', name: 'Pretend headband', line: 'Made-up brainwaves, to see what a headband does without owning one.' },
];
const PRETEND = [['wander', 'By itself'], ...MINDS.map(id => [id, MIND_NAMES[id]])];
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const paint = id => ({ '--mind': MIND_COLOURS[id][1] });

function Choice({ label, options, value, onChange, testId, disabled = false }) {
  return (
    <div className="brt-choice" role="group" aria-label={label} data-testid={testId}>
      {options.map(({ id, name, line }) => (
        <button key={id} type="button" aria-pressed={value === id} disabled={disabled} data-value={id} onClick={() => onChange(id)}>
          <span>{name}</span>{line && <small>{line}</small>}
        </button>
      ))}
    </div>
  );
}

/** What to choose before a session. `pretend` offers the made-up headband too. */
export function BreatheChoices({ choices, onChange, pretend = false, disabled = false }) {
  const { follow, breath, minutes } = choices;
  const pick = patch => onChange({ ...choices, ...patch });
  const follows = FOLLOWS.filter(item => pretend || item.id !== 'practice');
  return (
    <>
      <section className="brt-card">
        <h3>The colours follow</h3>
        <Choice label="The colours follow" testId="breathe-follow" value={follow} disabled={disabled} options={follows.map(({ id, name }) => ({ id, name }))}
          onChange={id => pick({ follow: id, ...(id === 'breath' && breath === 'none' ? { breath: 'calm' } : {}) })} />
        <p>{follows.find(item => item.id === follow)?.line}</p>
      </section>
      <section className="brt-card">
        <h3>Breathing</h3>
        <Choice label="Breathing" testId="breathe-breath" value={breath} disabled={disabled} onChange={id => pick({ breath: id })}
          options={[...BREATHS, ...(follow === 'breath' ? [] : [{ id: 'none', name: 'No guide', line: 'Steady light' }])]} />
      </section>
      <section className="brt-card">
        <h3>Minutes</h3>
        <Choice label="Minutes" testId="breathe-minutes" value={minutes} disabled={disabled} onChange={id => pick({ minutes: id })}
          options={SESSION_MINUTES.map(value => ({ id: value, name: String(value) }))} />
      </section>
    </>
  );
}

/** What is happening now: the breath, and with a headband, the mind. */
export function BreatheNow({ now, choices, onChange }) {
  if (!now) return null;
  const mind = choices.follow !== 'breath';
  return (
    <section className="brt-now" data-testid="breathe-now">
      <p className="brt-word" data-testid="breathe-word">
        <strong>{now.ending ? 'Well done' : now.word || (now.learning ? 'Sit quietly' : MIND_NAMES[now.mind])}</strong>
        {now.count > 0 && <span>{now.count}</span>}
      </p>
      {mind && (now.quiet
        ? <p className="brt-say" role="status" data-testid="breathe-quiet">The headband can&apos;t feel you clearly. Press it gently to your forehead and behind your ears. The colours wait.</p>
        : now.learning
          ? <p className="brt-say" role="status" data-testid="breathe-learning">Getting to know you… {Math.round(now.learned * 100)}%</p>
          : (
            <ul className="brt-minds" aria-label="Your mind now">
              {MINDS.map(id => (
                <li key={id} style={paint(id)} data-lead={now.mind === id || undefined} data-testid={`breathe-mind-${id}`}>
                  <span>{MIND_NAMES[id]}</span><i style={{ '--share': now.weights[id] }}/>
                </li>
              ))}
            </ul>
          ))}
      {choices.follow === 'practice' && (
        <div className="brt-choice brt-pretend" role="group" aria-label="Pretend to be" data-testid="breathe-pretend">
          {PRETEND.map(([id, name]) => <button key={id} type="button" aria-pressed={choices.practice === id} data-value={id} onClick={() => onChange({ ...choices, practice: id })}><span>{name}</span></button>)}
        </div>
      )}
      <p className="brt-left">{clock(now.left)} left</p>
    </section>
  );
}

/** The choices, kept in this browser: which headband and how long is about the person, not the piece. */
const KEY = 'lw_breathe_v1';
export function useBreatheChoices(start, { pretend = false } = {}) {
  const [choices, setChoices] = useState(() => {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* start afresh */ }
    const follow = FOLLOWS.some(item => item.id === kept?.follow && (pretend || item.id !== 'practice')) ? kept.follow : start.follow;
    const breath = BREATHS.some(item => item.id === kept?.breath) || (kept?.breath === 'none' && follow !== 'breath') ? kept.breath : start.breath;
    return { ...start, follow, breath, minutes: SESSION_MINUTES.includes(kept?.minutes) ? kept.minutes : start.minutes };
  });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(choices)); } catch { /* not kept */ } }, [choices]);
  return [choices, setChoices];
}
