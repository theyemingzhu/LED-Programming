import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import { canManageStudio } from '../../lib/studioAccess.js';
import { writeLayoutMode } from '../../lib/layoutMode.js';
import { advanceOvernight, overnightFacts, startOvernight } from '../../lib/overnightTest.js';
import { nextCheck, nextSentence, pieceCheckGroups, printedDetail } from '../../lib/pieceChecks.js';
import { linkedCardId, readPieceStatus } from '../../lib/pieceStatusRead.js';
import { readProjectSummary } from '../../lib/projectSummary.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { HandoffCard } from '../projects/HandoffCard.jsx';
import { useOpenArtwork } from '../projects/useOpenArtwork.js';
import { PlatePicker } from '../projects/PlatePicker.jsx';
import { DailyCheck } from './DailyCheck.jsx';
import { PiecePicture } from './PieceProgress.jsx';
import { usePieceChecks } from './usePieceChecks.js';
import { usePrivateLink } from './usePrivateLink.js';

// Where an owner's invitation is made: the art site's own registry.
const INVITE_URL = 'https://adrianrasmussen.com/admin/pieces';
const LOOK_EVERY_MS = 3000;
const LOOK_FOR_MS = 10 * 60 * 1000;

function sentence(result, fallback) {
  return result?.reason === 'stale-session' ? '' : result?.error?.message || fallback;
}

function Tick({ row }) {
  return (
    <span className="piece-tick" data-state={row.done ? 'done' : row.failed ? 'failed' : 'open'}>
      <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {row.done && <path d="M5.5 10.5l3 3 6-7" />}
        {row.failed && <path d="M10 5.5v5.5M10 14.2v.1" />}
      </svg>
      <span className="sr-only">{row.done ? 'Done' : row.failed ? 'Not passed' : 'Not done yet'}</span>
    </span>
  );
}

function PlateForm({ artwork, search, busy, onSave, onClose }) {
  const [plate, setPlate] = useState(artwork.registryCode || '');
  return (
    <form className="piece-form" aria-label="Plate number" onSubmit={event => { event.preventDefault(); onSave(plate || null); }}>
      <PlatePicker label="Plate code" value={plate} onChange={setPlate} search={search} />
      <button type="submit" className="btn primary" disabled={busy}>Save</button>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
    </form>
  );
}

function OwnCheckForm({ busy, onAdd }) {
  const [label, setLabel] = useState('');
  return (
    <form className="piece-form" aria-label="Add a check of your own" onSubmit={async event => {
      event.preventDefault();
      if (await onAdd(label.trim())) setLabel('');
    }}>
      <input className="pm-input" aria-label="A check of your own" placeholder="Add a check of your own" maxLength={80} value={label} onChange={event => setLabel(event.target.value)} />
      <button type="submit" className="btn" disabled={busy || !label.trim()}>Add</button>
    </form>
  );
}

function LikeThisForm({ artwork, busy, onMake, onClose }) {
  const [name, setName] = useState('');
  return (
    <form className="piece-form piece-like" aria-label="New piece like this" onSubmit={event => { event.preventDefault(); onMake(name.trim()); }}>
      <input autoFocus className="pm-input" aria-label="Name of the new piece" placeholder="Name of the new piece" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <button type="submit" className="btn primary" disabled={busy || !name.trim()}>Make it</button>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <p>Copies the drawing, wiring and looks of {artwork.name}. Its card, plate and tests start empty.</p>
    </form>
  );
}

// One piece from the bench to its owner: build it, test it, hand it over. A
// status with doors, not a staircase: any row can be done at any time.
export function PiecePage({ artwork, release, onProjectOpened, onOpenPiece, onOpenCardHome }) {
  const library = useCloudLibrary();
  const openArtwork = useOpenArtwork(library);
  const isOwner = library.session.role === 'owner';
  const projects = library.activeProjects || [];
  const project = projects.find(item => item.id === artwork.projectId);
  const summary = readProjectSummary(project?.summary);
  const title = project?.title || artwork.projectTitle;
  const placeName = library.places.find(place => place.id === artwork.placeId)?.name || '';
  const { checks, failed, refresh, record, addOwn, removeOwn } = usePieceChecks(library, true);
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const linked = Boolean(artwork.cardId) && linkedCardId(link) === artwork.cardId;
  const privateLink = usePrivateLink({ library, artwork, cards: library.cards || [], allowed: true });
  const [form, setForm] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());

  // The connected card says which build it runs; the library only knows the last report.
  const liveBuild = linked && Number.isSafeInteger(link?.readiness?.buildNumber) && link.readiness.buildNumber > 0
    ? link.readiness.buildNumber : artwork.buildNumber;
  const groups = pieceCheckGroups({ artwork: { ...artwork, buildNumber: liveBuild }, summary, checks, release, now });
  const next = checks ? nextCheck(groups) : null;
  const overnight = groups[1].rows.find(row => row.id === 'overnight');
  const phase = overnight.record?.phase || '';

  const act = async (key, action, fallback = 'That could not be saved. Try again.') => {
    setBusy(key);
    setNotice('');
    const result = await action();
    setBusy('');
    if (!result?.ok) setNotice(sentence(result, fallback));
    return result?.ok === true;
  };
  const save = (id, done, detail) => act(id, () => record(artwork.id, id, done, detail));

  // Look at the card once and keep what the test learned from it.
  const recordRef = useRef(null);
  recordRef.current = overnight.record;
  const looking = useRef(false);
  const look = useCallback(async ({ byHand = false } = {}) => {
    if (looking.current) return;
    looking.current = true;
    try {
      const facts = overnightFacts(await readPieceStatus(artwork.cardId), artwork.cardId);
      setNow(Date.now());
      const before = recordRef.current;
      if (!facts) {
        if (byHand) setNotice('The card did not answer. Check that it is on and on this Wi-Fi.');
        return;
      }
      const after = advanceOvernight(before, facts);
      if (after === before) {
        if (byHand) setNotice('Still on, without a restart.');
        return;
      }
      const saved = await record(artwork.id, 'overnight', after.phase === 'passed', after);
      if (!saved.ok) setNotice(sentence(saved, 'The result could not be saved. Try again.'));
      else if (byHand) setNotice('');
    } finally {
      looking.current = false;
    }
  }, [artwork.cardId, artwork.id, record]);

  // While the plug is out, look for the card coming back. The night itself is
  // read once, when the piece is opened again. Studio asks; the card never does.
  useEffect(() => {
    if (!linked || (phase !== 'waiting' && phase !== 'running')) return undefined;
    void look();
    if (phase !== 'waiting') return undefined;
    const until = Date.now() + LOOK_FOR_MS;
    const timer = setInterval(() => {
      if (Date.now() > until) clearInterval(timer);
      else if (document.visibilityState === 'visible') void look();
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [linked, look, phase]);

  const start = () => act('overnight', async () => {
    const facts = overnightFacts(await readPieceStatus(artwork.cardId), artwork.cardId);
    if (!facts) return { ok: false, error: { message: 'The card did not answer. Check that it is on and on this Wi-Fi.' } };
    return record(artwork.id, 'overnight', false, startOvernight(facts));
  });

  const open = async target => {
    setBusy('open');
    setNotice('');
    const result = await openArtwork(artwork);
    setBusy('');
    if (!result?.ok) {
      if (!['cancelled', 'superseded'].includes(result?.reason)) setNotice(sentence(result, 'The piece could not be opened.'));
      return;
    }
    if (target === 'wiring') {
      writeLayoutMode(result.project?.document?.id || project?.embeddedProjectId, 'wiring');
    }
    onProjectOpened?.(result);
    window.location.hash = target === 'card' ? '#screen=card&section=overview' : ['repair', 'power'].includes(target) ? `#screen=layout&bench=${target}` : '#screen=layout';
  };

  const makeLike = name => act('like', async () => {
    const copy = await library.duplicateProject({ id: artwork.projectId }, name);
    if (!copy.ok) return copy;
    const position = library.artworks.filter(item => item.placeId === artwork.placeId).length;
    const made = await library.createArtwork({ name, placeId: artwork.placeId, projectId: copy.project.id, cardId: null, position: Math.min(position, 999) });
    if (made.ok) { setForm(''); onOpenPiece(made.value.id); }
    else if (made.error) return { ok: false, error: { message: `The copy ${name} is in your projects, but the piece was not made. ${made.error.message || ''}`.trim() } };
    return made;
  }, 'The piece could not be made. Try again.');

  const removeCheck = row => {
    if (!window.confirm(`Remove "${row.title}" from every piece?`)) return;
    void act(row.id, () => removeOwn(row.id));
  };

  const actionsFor = row => {
    const primary = next?.id === row.id ? ' primary' : '';
    const button = (label, onClick, { strong = primary, disabled = false } = {}) => (
      <button key={label} type="button" className={`btn${strong}`} disabled={Boolean(busy) || disabled} onClick={() => void onClick()}>{label}</button>
    );
    if (row.own) {
      return [
        row.done ? button('Undo', () => save(row.id, false)) : button('Mark as done', () => save(row.id, true)),
        canManageStudio(library.session) && button('Remove', () => removeCheck(row), { strong: '' }),
      ];
    }
    switch (row.action) {
      case 'layout': return [button(row.done ? 'Open' : 'Open Layout', () => open('layout')), row.done && button('Power sheet', () => open('power'), { strong: '' })];
      case 'card': return row.done ? null : button('Open Card Home', () => open('card'));
      case 'wiring': return row.done
        ? [button('Look again', () => open('wiring')), button('Find a dead light', () => open('repair')), button('Undo', () => save('strips', false))]
        : [button('Open wiring', () => open('wiring')), summary?.leds > 0 && button('It is right', () => save('strips', true, { leds: summary.leds, strips: summary.strips }), { strong: '' })];
      case 'overnight': {
        if (!artwork.cardId) return <span className="piece-wait">Needs a card first</span>;
        if (!linked) return button('Connect its card', () => onOpenCardHome?.());
        if (phase === 'waiting') return [<span key="wait" className="piece-wait" role="status">Waiting for the card</span>, button('Stop', () => save('overnight', false), { strong: '' })];
        if (phase === 'running') return button('Look now', () => look({ byHand: true }), { strong: '' });
        return button(phase ? 'Test again' : 'Start tonight', start);
      }
      case 'plate': return isOwner && form !== 'plate'
        ? button(row.done ? 'Change' : 'Choose', () => setForm('plate')) : null;
      case 'print': return button(row.done ? 'Print again' : 'Print', () => privateLink.openCard({ preferLink: !row.done }), { disabled: privateLink.busy || privateLink.link === undefined });
      case 'invite': return !row.done && artwork.registryCode
        ? <a className={`btn${primary}`} href={INVITE_URL} target="_blank" rel="noreferrer">Invite</a> : null;
      default: return null;
    }
  };

  return (
    <div className="piece-page" data-testid="piece-page">
      <aside className="piece-side">
        <PiecePicture summary={summary} large />
        {title && title !== artwork.name && <p className="piece-place">Uses {title}</p>}
        <p className="piece-next" data-testid="piece-next">{checks ? nextSentence(groups) : failed ? '' : 'Reading the checks…'}</p>
        {placeName && <p className="piece-place">{placeName}</p>}
        <div className="piece-side-actions">
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => void open('layout')}>Open in Studio</button>
          {form !== 'like' && <button type="button" className="btn" onClick={() => setForm('like')}>New piece like this</button>}
        </div>
        {form === 'like' && <LikeThisForm artwork={artwork} busy={busy === 'like'} onMake={makeLike} onClose={() => setForm('')} />}
      </aside>
      <div className="piece-groups">
        {failed && (
          <p className="cloud-library-notice" role="alert">The checks could not be read. <button type="button" className="btn" onClick={() => void refresh()}>Try again</button></p>
        )}
        {(notice || privateLink.message) && <p className="cloud-library-notice" role="status" data-testid="piece-notice">{notice || privateLink.message}</p>}
        {checks && groups.map(group => (
          <section key={group.id} className="piece-group" aria-label={group.label} data-testid={`piece-group-${group.id}`}>
            <header><h3>{group.label}</h3><span data-complete={group.complete || undefined}>{group.complete ? 'Done' : `${group.done} of ${group.total}`}</span></header>
            <ul>
              {group.rows.map(row => (
                <li key={row.id} data-testid={`piece-check-${row.own ? 'own' : row.id}`} data-done={row.done || undefined}>
                  <Tick row={row} />
                  <div className="piece-words"><strong>{row.title}</strong><span>{row.detail}</span></div>
                  <div className="piece-actions">{actionsFor(row)}</div>
                  {row.id === 'plate' && form === 'plate' && (
                    <PlateForm artwork={artwork} search={library.searchPlates} busy={busy === 'plate'} onClose={() => setForm('')}
                      onSave={async registryCode => {
                        if (await act('plate', () => library.updateArtwork(artwork.id, { registryCode }))) { setForm(''); void refresh(); }
                      }} />
                  )}
                </li>
              ))}
            </ul>
            {group.id === 'test' && <OwnCheckForm busy={busy === 'own'} onAdd={label => act('own', () => addOwn(label))} />}
          </section>
        ))}
        <div className="piece-daily"><DailyCheck library={library} artwork={artwork} release={release} /></div>
      </div>
      {privateLink.card && (
        <HandoffCard artwork={artwork} placeName={placeName} link={privateLink.card.link} reprint={privateLink.card.reprint}
          onPrinted={() => void save('card', true, printedDetail(artwork))} onClose={privateLink.closeCard} />
      )}
    </div>
  );
}
