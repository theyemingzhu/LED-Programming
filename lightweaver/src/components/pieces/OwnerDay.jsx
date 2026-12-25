// Day: soft in the daytime, bright from dusk, a low ember late at night. The card
// keeps it and follows it with no phone near. docs/day-light.md
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DAY_LEVELS, DAY_MINUTES, DAY_PARTS, DAY_PART_NAMES, dayLightAt, eveningAt, movePart, offsetAt, deviceTime, timeWords,
} from '../../lib/dayLight.js';
import { readDay, writeDay } from '../../lib/pieceDay.js';
import { pieceSentence } from '../../lib/ownerPiece.js';

// The picture runs from four in the morning to four in the morning, so a night stays in one piece.
const START = 4 * 60;
const STEP = 5;
const SAVE_AFTER_MS = 600;
const PREVIEW_SECONDS = 20;
const W = 720; const H = 120; const LOW = 6;

const onPicture = minutes => (minutes - START + DAY_MINUTES) % DAY_MINUTES;
const clockText = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const fromClock = text => { const [h, m] = text.split(':').map(Number); return Number.isFinite(h + m) ? h * 60 + m : null; };
const nowMinutes = () => { const now = new Date(); return now.getHours() * 60 + now.getMinutes(); };

// The day as light: as tall as it is bright, amber where it goes to ember.
function DayPicture({ day, evening, at, now }) {
  const points = Array.from({ length: DAY_MINUTES / STEP + 1 }, (_, i) => {
    const light = dayLightAt(day, START + i * STEP, evening);
    return { x: (i * STEP / DAY_MINUTES) * W, y: H - LOW - light.level * (H - LOW - 14), ...light };
  });
  const line = points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const stops = points.filter((_, i) => i % 3 === 0);
  const x = minutes => (onPicture(minutes) / DAY_MINUTES) * W;
  return (
    <svg className="day-picture" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="day-light" gradientUnits="userSpaceOnUse" x1="0" x2={W} y1="0" y2="0">
          {stops.map(stop => <stop key={stop.x} offset={stop.x / W} stopColor={`color-mix(in oklab, var(--day-ember) ${Math.round(stop.ember * 100)}%, var(--day-warm))`} stopOpacity={0.25 + 0.75 * Math.max(stop.level, stop.ember * 0.6)} />)}
        </linearGradient>
      </defs>
      <polygon points={`0,${H} ${line} ${W},${H}`} fill="url(#day-light)" />
      <line className="day-now" x1={x(now)} x2={x(now)} y1="0" y2={H} vectorEffect="non-scaling-stroke" />
      {at !== null && <line className="day-at" x1={x(at)} x2={x(at)} y1="0" y2={H} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

export default function OwnerDay({ piece, name, busy, onReport, onStage }) {
  const [day, setDay] = useState(null);
  const [report, setReport] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [at, setAt] = useState(null);
  const [showing, setShowing] = useState(false);
  const timers = useRef({});
  const waiting = useRef(null);
  const sending = useRef(false);
  const live = useRef(true);
  const dayRef = useRef(null);
  dayRef.current = day;
  const pieceRef = useRef(piece);
  pieceRef.current = piece;

  const take = useCallback((answer, { keepDay = false } = {}) => {
    if (!live.current) return;
    if (!keepDay) setDay(answer.day);
    setReport(answer.report); onReport(answer.report); setNote('');
  }, [onReport]);
  const load = useCallback(async () => {
    setNote('');
    try { take(await readDay({ piece: pieceRef.current })); } catch (cause) { if (live.current) setNote(pieceSentence(cause)); }
  }, [take]);
  // One write at a time; what changes meanwhile goes in the next one.
  const flush = useCallback(async () => {
    clearTimeout(timers.current.save);
    if (sending.current) return;
    sending.current = true;
    if (live.current) setSaving(true);
    while (waiting.current) {
      const patch = waiting.current;
      waiting.current = null;
      try { take(await writeDay({ piece: pieceRef.current, patch }), { keepDay: true }); } catch (cause) {
        // Keep what did not arrive, so Try again sends it.
        waiting.current = { ...patch, ...waiting.current };
        delete waiting.current.previewAt;
        if (!Object.keys(waiting.current).length) waiting.current = null;
        if (live.current) setNote(pieceSentence(cause));
        break;
      }
    }
    sending.current = false;
    if (live.current) setSaving(false);
  }, [take]);
  const send = (patch, wait = 0) => {
    waiting.current = { ...waiting.current, ...patch };
    clearTimeout(timers.current.save);
    timers.current.save = setTimeout(() => void flush(), wait);
  };
  useEffect(() => {
    live.current = true;
    const held = timers.current;
    void load();
    return () => {
      live.current = false;
      clearTimeout(held.show);
      onStage(null);
      if (waiting.current) void flush();
    };
  }, [load, flush, onStage]);

  if (!day) {
    return (
      <div className="owner-body" data-testid="owner-day">
        <div className="owner-head"><h2>Day</h2></div>
        <p className="owner-note" role="status">{note || 'Asking your piece'}</p>
        {note && <div className="owner-actions"><button type="button" className="btn" onClick={() => void load()}>Try again</button></div>}
      </div>
    );
  }

  const time = deviceTime();
  const evening = eveningAt(day, time.epoch, offsetAt(time.offsets, time.epoch));
  const change = (next, wait) => { setDay(next); send({ day: next }, wait); };
  const setPart = (part, patch, wait) => change({ ...day, [part]: { ...day[part], ...patch } }, wait);
  const setTime = (part, text) => {
    const minutes = fromClock(text);
    if (minutes === null) return;
    const moved = movePart(day, part, minutes);
    if (moved[part].at !== minutes) setNote(`${DAY_PART_NAMES[part]} stays at least an hour from the parts next to it.`);
    change(moved, SAVE_AFTER_MS);
  };
  const setSun = () => {
    if (day.evening.sun) { setPart('evening', { sun: false, at: evening }); return; }
    if (day.place) { setPart('evening', { sun: true }); return; }
    setNote('Your browser may ask where you are. Your piece keeps only the rough area, to know when the sun sets there.');
    const failed = () => { if (live.current) setNote('Your browser did not say where you are, so the time you set stays.'); };
    if (!navigator.geolocation) { failed(); return; }
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!live.current) return;
      const place = { lat: Math.round(coords.latitude), lon: Math.round(coords.longitude) };
      const next = { ...dayRef.current, place, evening: { ...dayRef.current.evening, sun: true } };
      setNote('');
      setDay(next);
      send({ day: next });
    }, failed, { maximumAge: 3600000, timeout: 20000 });
  };
  const look = value => {
    const minutes = (START + value) % DAY_MINUTES;
    setAt(minutes);
    onStage({ ...dayLightAt(day, minutes, evening), at: minutes });
  };
  const show = () => {
    if (at === null) return;
    send({ previewAt: at });
    setShowing(true);
    clearTimeout(timers.current.show);
    timers.current.show = setTimeout(() => { if (live.current) { setAt(null); setShowing(false); onStage(null); } }, PREVIEW_SECONDS * 1000);
  };
  const pictureAt = onPicture(at ?? nowMinutes());

  return (
    <div className="owner-body" data-testid="owner-day" data-saving={saving ? 'yes' : undefined}>
      <div className="owner-head">
        <h2 id="day-follow">Follow the day</h2>
        <input type="checkbox" role="switch" className="day-switch" aria-labelledby="day-follow" data-testid="day-on" checked={day.on} disabled={busy}
          onChange={event => change({ ...day, on: event.target.checked })} />
      </div>
      <section className="owner-sheet day-sheet" data-off={day.on ? undefined : 'yes'}>
        <div className="day-well">
          <DayPicture day={day} evening={evening} at={at} now={nowMinutes()} />
          <i className="day-knob" style={{ left: `${(pictureAt / DAY_MINUTES) * 100}%` }} aria-hidden="true" />
          <input type="range" className="day-scrub" min="0" max={DAY_MINUTES - STEP} step={STEP} value={pictureAt} disabled={!day.on || busy} data-testid="day-scrub"
            aria-label={`See ${name} at another hour`} aria-valuetext={timeWords(at ?? nowMinutes())}
            onChange={event => look(Number(event.target.value))} onPointerUp={show} onKeyUp={show} />
        </div>
        <p className="day-hour" role="status" data-testid="day-hour">
          {at === null ? 'Slide across the day to see any hour on your piece.' : showing ? `Your piece is showing ${timeWords(at)}. It goes back by itself.` : timeWords(at)}
        </p>
        <ul className="owner-rows">
          {DAY_PARTS.map(part => {
            const sun = part === 'evening' && day.evening.sun;
            return (
              <li key={part} className="day-row">
                <span className="owner-row-name">{DAY_PART_NAMES[part]}</span>
                {part === 'evening' && (
                  <button type="button" className="owner-chip day-sun" aria-pressed={sun} disabled={!day.on || busy} data-testid="day-sun" onClick={setSun}>At sunset</button>
                )}
                {sun
                  ? <span className="day-sun-time" data-testid="day-sun-time">{timeWords(evening)}</span>
                  : <input type="time" className="owner-field day-time" aria-label={`${DAY_PART_NAMES[part]} starts at`} data-testid={`day-time-${part}`} disabled={!day.on || busy}
                    value={clockText(day[part].at)} onChange={event => setTime(part, event.target.value)} />}
                <select className="owner-field day-level" aria-label={`${DAY_PART_NAMES[part]} light`} data-testid={`day-level-${part}`} disabled={!day.on || busy}
                  value={day[part].level} onChange={event => setPart(part, { level: event.target.value })}>
                  {Object.entries(DAY_LEVELS).map(([id, level]) => <option key={id} value={id}>{level.name}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
      </section>
      {note && (
        <div className="owner-line" role="status" data-testid="day-note">
          <span className="owner-line-word">{note}</span>
          {waiting.current && !saving && <button type="button" className="btn" onClick={() => void flush()}>Try again</button>}
        </div>
      )}
      {day.on && report?.held && (
        <div className="owner-line" data-testid="day-held">
          <span className="owner-line-word">{`You changed the light, so it stays that way until ${timeWords(report.nextAt)}.`}</span>
          <button type="button" className="btn" disabled={saving || busy} data-testid="day-follow-again" onClick={() => send({ follow: true })}>Follow the day now</button>
        </div>
      )}
      {day.on && report && !report.chip && (
        <p className="owner-note">If the power goes out, your piece loses the time and plays at its usual brightness. Open this page once and it follows the day again.</p>
      )}
    </div>
  );
}
