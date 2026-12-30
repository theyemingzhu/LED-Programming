import { BrandMark } from '../components/ui/BrandMark.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeClientPattern, normalizeLookTuning, normalizeSavedLookTuning, sameTuningValues, verifySavedPattern } from './clientPattern.js';
import { LIGHTS_NOT_REACHED, connectClient } from './clientTransport.js';
import { PACE_STEPS, createLatestSender, paceFromSlider, sliderFromPace } from './clientPace.js';
import { startTouchHold } from '../components/layout/layers/usePointerDrag.js';
import { CLIENT_PLAYLIST_LIMIT, controlPatch, movePlaylistEntry, normalizeClientPlaylist, updatePlaylistEntry } from './clientModel.js';
import { readClientTarget, saveClientPairing } from './clientPairing.js';
import { createPieceApi } from './pieceApi.js';
import { pieceHostFields } from './pieceHost.js';
import { pieceRecordUrl, yourPiecesHash } from '../lib/pieceLinks.js';
import { NEEDS_CARD_UPDATE_SENTENCE, cardCanLoadProject } from './clientProjectGate.js';
import { lookPalette, lookSwatch } from './lookSwatch.js';
import { clock, leftLine, nowLine, playingControl, playingHeading, playingSubheading, playingView } from './playingModel.js';
import { ClientListen } from './ClientListen.jsx';
import { cardTakesPlayerSound } from './clientSound.js';
import { wifiSteps as setupSteps } from '../lib/ownerGuide.js';

// A missing optional download must leave the rest of the player usable.
// Keep the actual setup instructions with the player even when offline.
function WifiText({ cardId, onDone }) {
  return <section className="cl-wifi">
    <p role="status">The pictures couldn’t load. Follow these steps to set up Wi-Fi.</p>
    <ol aria-label="Wi-Fi setup">
      {setupSteps(cardId).map(step => <li key={step.id}><strong>{step.headline}</strong> {step.line}</li>)}
    </ol>
    <button className="cl-button cl-primary" onClick={onDone}>Find my lights</button>
  </section>;
}
const ClientWifi = React.lazy(() => import('./ClientWifi.jsx').catch(() => ({ default: WifiText })));
const ClientPlay = React.lazy(() => import('./ClientPlay.jsx').catch(() => ({
  default: () => <p className="cl-message" role="alert">Play could not load. You can still choose a look. To try Play again, check your internet connection and reload this page.</p>,
})));

const FIRMWARE_VERSION = /^[A-Za-z\d][A-Za-z\d._+-]{0,31}$/;

// What the website is told after a version is on the piece. Only fields it accepts.
function reportFor(revision, status, host) {
  const report = { revision, ...pieceHostFields(host) };
  const firmware = String(status?.firmwareVersion ?? '').trim();
  if (FIRMWARE_VERSION.test(firmware)) report.firmwareVersion = firmware;
  const build = Number(status?.buildNumber);
  if (Number.isSafeInteger(build) && build >= 1) report.buildNumber = build;
  return report;
}

const release = typeof __LIGHTWEAVER_CLIENT_RELEASE__ !== 'undefined' ? __LIGHTWEAVER_CLIENT_RELEASE__ : null;

function RangeControl({ label, value, min, max, step = 1, suffix = '', disabled, onCommit }) {
  const [draft, setDraft] = useState(value);
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setDraft(value); }, [value, disabled]);
  const commit = () => { dragging.current = false; if (draft !== value) onCommit(draft); };
  return <label className="cl-range"><span>{label}<output>{Math.round(draft * 100) / 100}{suffix}</output></span><input type="range" aria-label={label} min={min} max={max} step={step} value={draft} disabled={disabled} onPointerDown={() => { dragging.current = true; }} onChange={event => setDraft(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} /></label>;
}

// Calmer to livelier, sent while the finger is still moving (`onGlide`), or on
// release when the card only takes the older controls (`onCommit`).
function PaceControl({ value, min, max, disabled, onGlide, onCommit }) {
  const [draft, setDraft] = useState(null); // slider position while the card has not caught up
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setDraft(null); }, [value, disabled]);
  const position = draft ?? sliderFromPace(value);
  const shown = draft === null ? value : paceFromSlider(draft, min, max);
  const release = () => {
    dragging.current = false;
    if (draft !== null && onCommit && paceFromSlider(draft, min, max) !== value) onCommit(paceFromSlider(draft, min, max));
  };
  return <div className="cl-pace" data-testid="player-pace">
    <span className="cl-pace-head">Pace<output>{shown.toFixed(2)}×</output></span>
    <span className="cl-pace-row">
      <span aria-hidden="true">Calmer</span>
      <input type="range" aria-label="Pace" min={-PACE_STEPS} max={PACE_STEPS} step={1} value={position} disabled={disabled}
        aria-valuetext={`${shown.toFixed(2)} times`}
        onPointerDown={() => { dragging.current = true; }}
        onChange={event => { const next = Number(event.target.value); setDraft(next); onGlide?.(paceFromSlider(next, min, max)); }}
        onPointerUp={release} onPointerCancel={release} onKeyUp={release} onBlur={release} />
      <span aria-hidden="true">Livelier</span>
    </span>
  </div>;
}

const PowerIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 3v8" /><path d="M6.4 6.8a8 8 0 1 0 11.2 0" /></svg>;
const PlayIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>;

function DurationInput({ value, label, disabled, onCommit }) {
  const [text, setText] = useState(String(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setText(String(value)); setInvalid(false); }, [value]);
  const commit = () => {
    const number = Number(text);
    if (!text.trim() || !Number.isInteger(number) || number < 1 || number > 3600) { setInvalid(true); return; }
    setInvalid(false); onCommit(number);
  };
  return <label className="cl-duration"><span className="cl-field-label">Plays for</span><input type="number" aria-label={label} aria-invalid={invalid} title={invalid ? 'Use 1 to 3,600 whole seconds' : undefined} min={1} max={3600} step={1} value={text} disabled={disabled} onChange={event => { setText(event.target.value); setInvalid(false); }} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { commit(); event.currentTarget.blur(); } }} /><span>seconds</span>{invalid && <span role="alert">1–3,600</span>}</label>;
}

export default function ClientApp() {
  const [initialTarget] = useState(() => {
    try { return readClientTarget(window.location.href, window.localStorage); }
    catch (cause) { return { error: cause.message }; }
  });
  const targetRef = useRef(initialTarget);
  const [useBridge, setUseBridge] = useState(false);
  const started = useRef(false);
  const [session, setSession] = useState(null);
  const sessionRef = useRef(null);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const controlRevision = useRef(0);
  const paceSend = useRef(null);
  const [paceResets, setPaceResets] = useState(0);
  const [paceSender] = useState(() => createLatestSender(value => paceSend.current(value)));
  const [busy, setBusy] = useState(false);
  const [lookSelection, setLookSelection] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [wifiSteps, setWifiSteps] = useState(false);
  const [data, setData] = useState(null);
  const [playlist, setPlaylist] = useState(null);
  const [draft, setDraft] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [playlistError, setPlaylistError] = useState('');
  const [tab, setTab] = useState('looks');
  const [addId, setAddId] = useState('');
  const [patternEdits, setPatternEdits] = useState({});
  const editPatternId = useRef(null);
  // The pattern bank colours the look swatches. Loaded after first paint, so the lights are never waiting on it.
  const [bank, setBank] = useState(null);
  useEffect(() => { let live = true; import('../lib/cardPatternBank.js').then(module => { if (live) setBank(module); }, () => {}); return () => { live = false; }; }, []);
  // Look pictures on the piece's own shape, also fetched after first paint.
  const [pictures, setPictures] = useState(null);
  const [shapeRead, setShapeRead] = useState(0);
  useEffect(() => { let live = true; import('./playerPictures.js').then(module => { if (live) setPictures(module); }, () => {}); return () => { live = false; }; }, []);
  // The private link's check: { phase: 'idle' | 'checking' | 'current' | 'ready' | 'updating' | 'done' | 'problem', ... }
  const [piece, setPiece] = useState({ phase: 'idle' });
  // Who the website said this private link is for; set only by a press on Check.
  const [pieceWho, setPieceWho] = useState({ artworkId: '', registryCode: '' });

  const connect = async bridge => {
    if (connecting) return;
    const target = targetRef.current;
    if (target.error) { setError(target.error); return; }
    const cleanHost = target.host;
    const token = ++generation.current;
    sessionRef.current = null;
    setLookSelection(null);
    setSession(null); setData(null); setPlaylist(null); setPatternEdits({}); editPatternId.current = null; setDirty(false); setError(''); setNotice(''); setPlaylistError(''); setConnecting(true);
    try {
      // Called directly in the button gesture so the card-page popup is allowed.
      const connected = await connectClient(cleanHost, { bridge, expectedCardId: target.cardId });
      const next = await connected.read();
      if (token !== generation.current) return;
      sessionRef.current = connected; setSession(connected); setData(next);
      connected.keepTime(next.status);
      targetRef.current = saveClientPairing({ host: cleanHost, cardId: connected.identity.cardId, name: next.status.piece?.name || target.name, link: target.link }, window.localStorage);
      setUseBridge(bridge); setAddId(next.controls.patterns[0]?.id || '');
      if (next.status.capabilities?.clientPlaylist?.version >= 1) {
        try {
          const saved = await connected.readPlaylist(next.controls.patterns);
          if (token !== generation.current) return;
          setPlaylist(saved); setDraft(saved.entries);
        } catch (cause) { if (token === generation.current) setPlaylistError(cause.message); }
      }
    } catch (cause) { if (token === generation.current) { setError(cause.message || LIGHTS_NOT_REACHED); setUseBridge(true); } }
    finally { if (token === generation.current) setConnecting(false); }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void connect(false);
  }, []);

  useEffect(() => () => paceSender.cancel(), [session]);

  useEffect(() => {
    if (!session) return undefined;
    let cancelled = false;
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (cancelled || refreshing || busyRef.current || paceSender.busy() || document.hidden) return;
      refreshing = true;
      const revision = controlRevision.current;
      try {
        const next = await session.read();
        if (!cancelled && sessionRef.current === session && revision === controlRevision.current) {
          setData(next);
          setLookSelection(selection => selection?.error && selection.id === next.controls.activePatternId ? null : selection);
        }
      } catch (cause) {
        if (!cancelled && sessionRef.current === session && revision === controlRevision.current) {
          sessionRef.current = null; setSession(null); setError(`${cause.message} Reconnect to continue.`);
        }
      } finally { refreshing = false; }
    }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [session]);

  useEffect(() => {
    const patternId = data?.controls.activePatternId || null;
    if (editPatternId.current !== patternId) { editPatternId.current = patternId; setPatternEdits({}); }
  }, [data?.controls.activePatternId]);

  const mutate = async (action, requestedLookId = '') => {
    const current = sessionRef.current;
    if (!current || busyRef.current) return;
    const token = generation.current;
    controlRevision.current += 1;
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    if (requestedLookId) setLookSelection({ id: requestedLookId, error: null });
    try {
      await action(current, token);
      const next = await current.read();
      if (token === generation.current && sessionRef.current === current) {
        if (requestedLookId && next.controls.activePatternId !== requestedLookId) {
          throw new Error('The card reported a different look.');
        }
        setData(next);
        if (requestedLookId) setLookSelection(null);
      }
    } catch (cause) {
      if (token === generation.current) {
        const message = cause.message || 'The card did not confirm that change.';
        if (requestedLookId) setLookSelection({ id: requestedLookId, error: message });
        else setError(message);
      }
    } finally { if (token === generation.current) { busyRef.current = false; setBusy(false); } }
  };

  const selectLook = patternId => mutate(async current => {
    const response = await current.write('/api/control', controlPatch('patternId', patternId));
    if (response.appliedPatternId !== patternId) throw new Error('The card reported a different look.');
  }, patternId);

  const control = (key, value) => mutate(async (current, token) => {
    const editedId = data?.controls.activePatternId;
    const installed = data?.controls.patterns.find(pattern => pattern.id === editedId);
    const response = await current.write('/api/control', controlPatch(key, value));
    if (['brightness', 'speed', 'hueShift'].includes(key) && !data?.status.playlist?.playing && response.appliedPatternId && response.appliedPatternId !== editedId) throw new Error('The playing look changed during the adjustment. Check the current look before adjusting it again.');
    if (key !== 'playlist' && key !== 'playlistGoto' && response[key] === undefined) throw new Error('The card did not confirm the changed control. Reconnect to check its state.');
    if (token === generation.current && ['brightness', 'speed', 'hueShift'].includes(key) && !data?.status.playlist?.playing
      && data?.status.capabilities?.clientPattern?.version >= 1 && installed?.savedControlsRevision) {
      setPatternEdits(previous => {
        const held = previous[editedId];
        return { ...previous, [editedId]: { patternId: editedId, cardId: current.identity.cardId, revision: held?.revision || installed.savedControlsRevision, changes: { ...held?.changes, [key]: response[key] } } };
      });
    }
  });
  const setLookTuning = (key, value) => mutate(async current => {
    const { patternId, session: lookSession } = data.controls.tuning;
    const response = await current.write('/api/control', { lookTuning: {
      patternId, session: lookSession, expectedCardId: current.identity.cardId,
      expectedBootId: current.identity.bootId, changes: { [key]: value },
    } });
    const applied = normalizeLookTuning(response.lookTuning, patternId);
    if (response.bootId !== current.identity.bootId || applied.session !== lookSession) {
      throw new Error('The active look changed. Check its settings before adjusting again.');
    }
  });

  // Pace glides while dragging. It does not take the busy lock, which would
  // disable the slider under the finger.
  paceSend.current = async ({ speed, patternId, lookSession }) => {
    const current = sessionRef.current;
    if (!current) return true;
    if (busyRef.current) return false;
    const token = generation.current;
    controlRevision.current += 1;
    try {
      const response = await current.write('/api/control', { lookTuning: {
        patternId, session: lookSession, expectedCardId: current.identity.cardId,
        expectedBootId: current.identity.bootId, changes: { speedScale: speed },
      } });
      const applied = normalizeLookTuning(response.lookTuning, patternId);
      if (response.bootId !== current.identity.bootId || applied.session !== lookSession) {
        throw new Error('The active look changed. Check its settings before adjusting again.');
      }
      if (token !== generation.current || sessionRef.current !== current) return true;
      controlRevision.current += 1; // a status read that began before this answer is stale
      setData(held => (held?.controls.tuning?.patternId === patternId && held.controls.tuning.session === lookSession
        ? { ...held, controls: { ...held.controls, tuning: applied } } : held));
    } catch (cause) {
      if (token === generation.current) { setError(cause.message || 'The card did not confirm that change.'); setPaceResets(count => count + 1); }
    }
    return true;
  };

  const saveLookTuning = () => mutate(async current => {
    const { patternId, session: lookSession, revision, live } = data.controls.tuning;
    const response = await current.write('/api/client-pattern', {
      patternId, expectedCardId: current.identity.cardId, expectedRevision: revision,
      tuning: { session: lookSession, expectedBootId: current.identity.bootId, values: live },
    });
    const receipt = normalizeSavedLookTuning(response, current.identity.cardId, patternId);
    const readback = await current.readTuning(patternId);
    if (receipt.revision === revision || receipt.revision !== readback.revision
      || !sameTuningValues(receipt.values, live) || !sameTuningValues(readback.values, live)) {
      throw new Error('The saved adjustments could not be verified. Check the current look before saving again.');
    }
    setNotice('Adjustments saved to this look.');
  });

  const savePattern = () => mutate(async (current, token) => {
    const patternId = data?.controls.activePatternId;
    const edit = patternEdits[patternId];
    if (!edit || edit.cardId !== current.identity.cardId || data?.status.playlist?.playing) throw new Error('Stay on this look before saving adjustments.');
    const live = await current.read();
    if (live.controls.activePatternId !== patternId || live.status.playlist?.playing
      || Object.entries(edit.changes).some(([key, value]) => Math.abs(Number(live.controls.look[key]) - Number(value)) > 0.00001)) {
      throw new Error('The look changed since your adjustment. Adjust it again before saving.');
    }
    const response = await current.write('/api/client-pattern', {
      expectedCardId: edit.cardId, expectedRevision: edit.revision, patternId, changes: edit.changes,
    });
    const receipt = normalizeClientPattern(response, edit.cardId, patternId);
    const readback = await current.readPattern(patternId);
    verifySavedPattern(receipt, readback, edit.changes);
    if (token !== generation.current || sessionRef.current !== current) return;
    setPatternEdits(previous => { const next = { ...previous }; delete next[patternId]; return next; });
    setNotice('Adjustments saved to this look.');
  });
  const savePlaylist = () => mutate(async (current, token) => {
    const response = await current.write('/api/client-playlist', {
      expectedCardId: current.identity.cardId, expectedRevision: playlist.revision,
      enabled: draft.length > 0, fadeMs: playlist.fadeMs, entries: draft,
    });
    const saved = normalizeClientPlaylist(response, data.controls.patterns, current.identity.cardId);
    if (token !== generation.current) return;
    setPlaylist(saved); setDraft(saved.entries); setDirty(false); setNotice('Timeline saved on your card.');
  });
  const reloadPlaylist = () => mutate(async (current, token) => {
    const saved = await current.readPlaylist(data.controls.patterns);
    if (token !== generation.current) return;
    setPlaylist(saved); setDraft(saved.entries); setDirty(false); setPlaylistError(''); setNotice('Loaded the timeline from your card.');
  });
  // One request to the website, because a person pressed. Nothing here runs on its own.
  const checkForVersion = async () => {
    const link = targetRef.current.link;
    if (!link || piece.phase === 'checking' || piece.phase === 'updating') return;
    setPiece({ phase: 'checking' });
    try {
      const version = await createPieceApi({ token: link }).version();
      setPieceWho({ artworkId: version.artworkId || '', registryCode: version.registryCode || '' });
      const held = version.installedRevision;
      setPiece(held !== null && held >= version.publishedRevision
        ? { phase: 'current', version }
        : { phase: 'ready', version });
    } catch (cause) { setPiece({ phase: 'problem', message: cause.message }); }
  };

  // Another press: fetch the sent version, write it to the connected piece, read it back, then tell the website.
  const updatePiece = async () => {
    const current = sessionRef.current;
    const link = targetRef.current.link;
    if (!current || !link || busyRef.current || piece.phase !== 'ready') return;
    // Never attempt a write the card has not said it takes.
    if (!cardCanLoadProject(current.status)) { setPiece({ phase: 'problem', message: NEEDS_CARD_UPDATE_SENTENCE }); return; }
    const token = generation.current;
    controlRevision.current += 1;
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    const step = (name, revision) => setPiece({ phase: 'updating', step: name, revision });
    let revision = piece.version.publishedRevision;
    let loadFailure = cause => cause;
    let loadVersionOntoCard;
    try {
      const api = createPieceApi({ token: link });
      step('fetching', revision);
      const sent = await api.project();
      revision = sent.artwork.publishedRevision;
      // Fetched only now: it carries Studio's card deployment code, which most visits never need.
      ({ loadFailure, loadVersionOntoCard } = await import('./clientProjectLoad.js'));
      await loadVersionOntoCard({ session: current, project: sent.project, revision, onStep: name => step(name, revision) });
      // This phone now knows the piece's shape, for the look pictures.
      try { (await import('./playerPictures.js')).rememberPlayerShape(current.identity.cardId, sent.project); setShapeRead(count => count + 1); } catch { /* the swatches stay */ }
      const next = await current.read();
      if (token !== generation.current || sessionRef.current !== current) return;
      setData(next); setAddId(next.controls.patterns[0]?.id || ''); setPatternEdits({}); setLookSelection(null);
      setPlaylist(null); setDraft([]); setDirty(false); setPlaylistError('');
      if (next.status.capabilities?.clientPlaylist?.version >= 1) {
        try {
          const saved = await current.readPlaylist(next.controls.patterns);
          if (token === generation.current) { setPlaylist(saved); setDraft(saved.entries); }
        } catch (cause) { if (token === generation.current) setPlaylistError(cause.message); }
      }
      let recorded = true;
      try { await api.report(reportFor(revision, next.status, targetRef.current.host)); } catch { recorded = false; }
      setPiece({ phase: 'done', revision, recorded });
    } catch (cause) {
      if (token === generation.current) setPiece({ phase: 'problem', message: loadFailure(cause).message || 'Your piece could not be updated. Try again.' });
    } finally { if (token === generation.current) { busyRef.current = false; setBusy(false); } }
  };
  // Hold a Moment's handle, then drag over another row and let go there.
  const holdMoment = (event, from) => {
    const hold = startTouchHold(event, () => {}); if (!hold) return;
    const end = upEvent => {
      window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      const wasHeld = hold.held; hold.stop();
      if (!wasHeld || upEvent.type === 'pointercancel') return;
      const row = document.elementFromPoint(upEvent.clientX, upEvent.clientY)?.closest?.('[data-moment-index]');
      const to = row ? Number(row.dataset.momentIndex) : -1;
      if (to >= 0 && to !== from) editEntries(movePlaylistEntry(draft, from, to));
    };
    const move = moveEvent => { if (hold.track(moveEvent.clientX, moveEvent.clientY) === 'abandoned') end({ type: 'pointercancel' }); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    const clean = () => window.removeEventListener('pointermove', move);
    window.addEventListener('pointerup', clean, { once: true }); window.addEventListener('pointercancel', clean, { once: true });
  };
  const editEntries = entries => { setDraft(entries); setDirty(true); setNotice(''); };
  const patterns = data?.controls.patterns || [];
  const swatches = useMemo(() => patterns.map(pattern => lookSwatch(pattern, bank)), [data?.controls.patterns, bank]);
  const shape = useMemo(() => (pictures && data ? pictures.findPlayerShape({
    cardId: data.status.cardId, projectId: data.status.projectId || data.status.piece?.id,
  }) : null), [pictures, data?.status.cardId, data?.status.projectId, data?.status.piece?.id, shapeRead]);
  const looks = useMemo(() => patterns.map(pattern => pictures?.lookPicture(pattern, bank, shape) || null), [data?.controls.patterns, pictures, bank, shape]);
  const stillOnly = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const activeId = data?.controls.activePatternId;
  const active = patterns.find(pattern => pattern.id === activeId);
  const switching = lookSelection && !lookSelection.error ? patterns.find(pattern => pattern.id === lookSelection.id) : null;
  const playing = data?.status.playlist?.playing === true;
  const connected = Boolean(session);
  const blackout = data?.controls.blackout === true;
  const activeLabel = !connected ? 'Last selected' : blackout ? 'Selected' : 'Playing';
  const activeEdit = patternEdits[activeId];
  const relative = data?.status.capabilities?.lookTuning?.version === 1;
  const tuning = data?.controls.tuning;
  const legacyControls = !relative && !data?.controls.multipleZones && active?.mode !== 'sequence';
  const legacySave = legacyControls && data?.status.capabilities?.clientPattern?.version >= 1 && Boolean(active?.savedControlsRevision);
  const canSave = Boolean(tuning) || legacySave;
  const unsavedTuning = tuning ? !sameTuningValues(tuning.live, tuning.saved) : Boolean(activeEdit);
  const tuningUnavailable = relative
    ? data?.status.streaming ? 'Stop live playback to adjust this look.'
      : 'Select an installed look to adjust and save its settings.'
    : 'Update the card to adjust and save this whole look.';
  const disabled = !connected || busy;
  const labelOf = id => patterns.find(pattern => pattern.id === id)?.label || id;
  const swatchOf = id => { const at = patterns.findIndex(pattern => pattern.id === id); return at >= 0 ? swatches[at] : undefined; };
  // What is playing comes from the saved timeline, never from unsaved edits in the fold.
  const view = useMemo(() => data ? playingView({
    status: data.status, moments: (playlist?.entries || []).map(entry => ({ ...entry, label: labelOf(entry.patternId) })),
    activePatternId: activeId, activeLabel: active?.label || '',
  }) : null, [data, playlist, activeId]);
  const press = intent => { const { key, value } = playingControl(view, intent); return key === 'patternId' ? selectLook(value) : control(key, value); };
  const totalSeconds = draft.reduce((sum, entry) => sum + entry.dwellSeconds, 0);
  const paceControl = tuning?.motion
    ? <PaceControl key={`${tuning.patternId}-${tuning.session}-${paceResets}`} value={tuning.live.speedScale} min={tuning.speedMin} max={tuning.speedMax} disabled={disabled}
      onGlide={speed => paceSender.push({ speed, patternId: tuning.patternId, lookSession: tuning.session })} />
    : data && legacyControls && Number.isFinite(data.controls.look.speed)
      ? <PaceControl key={activeId} value={data.controls.look.speed} disabled={disabled} onCommit={speed => control('speed', speed)} />
      : null;
  const brightnessControl = tuning
    ? <RangeControl key={tuning.session} label="Brightness" value={Math.round(tuning.live.brightnessScale * 100)} min={2} max={100} suffix="%" disabled={disabled} onCommit={value => setLookTuning('brightnessScale', value / 100)} />
    : data && legacyControls
      ? <RangeControl label="Brightness" value={Math.round((data.controls.look.brightness || 0) * 100)} min={2} max={100} suffix="%" disabled={disabled} onCommit={value => control('brightness', value / 100)} />
      : null;

  // The private link carries no artwork id or plate, only the website's answer to a press of Check does,
  // so until then the record link stays hidden and Your pieces opens the plain list.
  const recordUrl = targetRef.current.link ? pieceRecordUrl(pieceWho.registryCode) : '';

  return <div className="cl-shell">
    <header className="cl-header"><a className="cl-brand" href={window.location.pathname + window.location.hash} aria-label="Lightweaver player"><BrandMark className="cl-brand-mark" /> Lightweaver<span className="cl-brand-sub">Player</span></a><span className={`cl-connection ${connected ? 'is-connected' : ''}`}><i />{connected ? 'Lights connected' : connecting ? 'Connecting…' : 'Lights unavailable'}</span></header>
    <main className="cl-main">
      {!connected && <section className="cl-connect" aria-labelledby="connect-title">
        <span className="cl-eyebrow">{targetRef.current.name}</span><h1 id="connect-title">{connecting ? 'Connecting to your lights' : 'Lights unavailable'}</h1><p>{connecting ? 'Reading the looks installed on your card.' : 'Join the same Wi-Fi as your lights, then try again.'}</p>{!connecting && !initialTarget.error && <button className="cl-button cl-primary cl-reconnect" onClick={() => connect(useBridge)}>{useBridge ? 'Connect to lights' : 'Reconnect'}</button>}
        {!connecting && !initialTarget.error && <button className="cl-button cl-wifi-open" data-testid="player-wifi-open" aria-expanded={wifiSteps} onClick={() => setWifiSteps(shown => !shown)}>Put it on your Wi-Fi</button>}
        {!connecting && wifiSteps && <React.Suspense fallback={<p className="cl-hint" role="status">Opening Wi-Fi setup…</p>}><ClientWifi cardId={targetRef.current.cardId} onDone={() => { setWifiSteps(false); void connect(false); }} /></React.Suspense>}
        {!connecting && <a className="cl-text-button cl-away" href={`https://led.mandalacodes.com/${yourPiecesHash({ artworkId: pieceWho.artworkId })}`}>Not near the piece? Open Your pieces</a>}
      </section>}
      {error && (connected || error !== LIGHTS_NOT_REACHED) && <div className="cl-message cl-error" role="alert"><span>{error}</span>{connected && <button onClick={() => connect(session.mode === 'Card page')} disabled={busy || connecting}>Reconnect</button>}</div>}
      {data && <>
        <section className="cl-installation" aria-labelledby="installation-title">
          <h1 id="installation-title">{data.status.piece?.name || 'Your Lightweaver'}</h1>
          {connected && cardTakesPlayerSound(data.status.capabilities) && <ClientListen session={session} disabled={busy}/>}
        </section>
        <nav className="cl-tabs" aria-label="Player views">
          <button aria-current={tab === 'looks' ? 'page' : undefined} onClick={() => setTab('looks')}>Looks</button>
          <button aria-current={tab === 'tuning' ? 'page' : undefined} onClick={() => setTab('tuning')}>Tuning</button>
          <button aria-current={tab === 'playing' ? 'page' : undefined} onClick={() => setTab('playing')}>Playing</button>
          <button aria-current={tab === 'play' ? 'page' : undefined} data-testid="player-tab-play" onClick={() => setTab('play')}>Play</button>
        </nav>
        <div className="cl-sr-only" role="status">{switching ? `Switching to ${switching.label}…` : active ? `${activeLabel}: ${active.label}` : ''}{blackout ? '. Lights off.' : ''}</div>
        {tab === 'looks' && <section aria-label="Installed looks">
          <div className="cl-pattern-grid">
            {patterns.map((pattern, index) => {
              const selected = pattern.id === activeId;
              const pending = switching?.id === pattern.id;
              const failure = lookSelection?.id === pattern.id ? lookSelection.error : null;
              return <div className="cl-pattern-item" key={pattern.id}>
                <button className="cl-pattern" data-testid={`player-look-${pattern.id}`} disabled={disabled} aria-pressed={selected} aria-busy={pending} onClick={() => selectLook(pattern.id)}>
                  <span className="cl-swatch" aria-hidden="true" data-picture={looks[index] ? 'yes' : undefined} style={looks[index] ? undefined : { backgroundImage: swatches[index] }}>
                    {/* Only the look that is on moves, to spare the phone's battery. */}
                    {looks[index] && <pictures.ShapeTile {...looks[index]} points={shape.points} geometryHash={shape.hash} live={selected && !blackout && !stillOnly} />}
                    {selected && <span className="cl-active-tag">{activeLabel}</span>}
                    {pending && <span className="cl-switching"><span className="cl-switch-spinner" />Switching…</span>}
                  </span>
                  <span className="cl-pattern-name">{pattern.label}</span>
                </button>
                {failure && <div className="cl-look-error">
                  <span role="alert">Couldn’t confirm. {failure}</span>
                  <button className="cl-text-button" aria-label={`Retry ${pattern.label}`} disabled={disabled} onClick={() => selectLook(pattern.id)}>Retry</button>
                </div>}
              </div>;
            })}
          </div>
        </section>}
        {tab === 'play' && <React.Suspense fallback={<p className="cl-hint" role="status">Opening Play…</p>}>
          <ClientPlay session={session} status={data.status} controls={data.controls} palette={lookPalette(active, bank)} lookName={active?.label || ''} />
        </React.Suspense>}
        {tab === 'tuning' && <section className="cl-tuning" aria-labelledby="tuning-title">
          <h2 id="tuning-title">{active?.label || 'Current look'}</h2>
          {tuning?.motion ? <div className="cl-tuning-sliders" key={tuning.session}>
            <RangeControl label="Speed" value={tuning.live.speedScale} min={tuning.speedMin} max={tuning.speedMax} step="any" suffix="×" disabled={disabled} onCommit={value => setLookTuning('speedScale', value)} />
            <RangeControl label="Hue shift" value={tuning.live.hueOffset} min={-128} max={127} disabled={disabled} onCommit={value => setLookTuning('hueOffset', value)} />
          </div> : legacyControls ? <div className="cl-tuning-sliders">
            <RangeControl label="Speed" value={data.controls.look.speed} min={0.05} max={3} step={0.05} suffix="×" disabled={disabled} onCommit={value => control('speed', value)} />
            <RangeControl label="Hue shift" value={data.controls.look.hueShift} min={-128} max={128} disabled={disabled} onCommit={value => control('hueShift', value)} />
          </div> : tuning && <p className="cl-hint">Recorded looks support brightness. Their speed and hue are fixed.</p>}
          <div className="cl-pattern-save">
            <div>
              {unsavedTuning && !playing && <p role="status">Unsaved adjustments</p>}
              <p className="cl-hint">{!canSave
                ? legacyControls ? 'Saving adjustments to this look is unavailable.' : tuningUnavailable
                : playing ? 'Stay on a look to save adjustments to it.'
                  : tuning ? 'Save to keep these adjustments when the look starts again.'
                    : 'Save to this look before switching looks or reconnecting.'}</p>
            </div>
            {(canSave || !legacyControls) && <button className="cl-button" disabled={disabled || !canSave || playing || !unsavedTuning} onClick={tuning ? saveLookTuning : savePattern}>Save adjustments</button>}
          </div>
        </section>}
        {tab === 'playing' && <section className="cl-playlist cl-playing" aria-label="Playing">
          {!playlist ? <div className="cl-empty">
            <h2>{playlistError ? 'Timeline unavailable' : 'Timeline editing needs a card update'}</h2>
            <p>{playlistError || 'You can still choose looks and adjust your lights. Ask the installation owner to update your lights to enable the timeline.'}</p>
            {data.status.capabilities?.clientPlaylist?.version >= 1 && <button className="cl-button" onClick={reloadPlaylist} disabled={disabled}>Read from the card</button>}
          </div> : <>
            {view.kind === 'none' ? <p className="cl-hint cl-no-timeline" role="status">{view.sentence}</p> : <>
              <div className="cl-now" data-kind={view.kind}>
                <h2 className="cl-now-title">{playingHeading(view)}</h2>
                <p className="cl-hint">{playingSubheading(view)}</p>
                <div className="cl-now-block" data-testid="player-now" style={{ backgroundImage: swatchOf(view.current.patternId) }}>
                  <strong>{view.current.label}</strong>
                  <span>{view.kind === 'playing' ? leftLine(view) : view.kind === 'idle' ? 'Not started' : view.kind === 'ended' ? 'Finished' : 'Held'}</span>
                </div>
                {view.segments.length > 0 && view.marker !== null && <div className="cl-strip" data-testid="player-strip" role="img" aria-label={`${clock(view.elapsedTotal)} into a loop of ${clock(view.totalSeconds)}`}>
                  <div className="cl-strip-bar">
                    {view.segments.map(segment => <i key={segment.index} data-current={segment.current} style={{ flexGrow: segment.seconds, backgroundImage: swatchOf(segment.patternId) }} />)}
                    <b style={{ left: `${(view.marker * 100).toFixed(2)}%` }} />
                  </div>
                  <div className="cl-strip-times"><span>{clock(view.elapsedTotal)}</span><span>{clock(view.totalSeconds)}</span></div>
                </div>}
                {view.kind === 'playing'
                  ? <div className="cl-now-actions">
                    <button className="cl-big" disabled={disabled} onClick={() => press('stay')}>Stay on {view.current.label}</button>
                    <button className="cl-big cl-primary" disabled={disabled} onClick={() => press('next')}>Next</button>
                  </div>
                  : <div className="cl-now-actions">
                    <button className="cl-big cl-primary" disabled={disabled || dirty} onClick={() => press('carry')}>Carry on</button>
                    {dirty && <button className="cl-big" disabled={disabled} onClick={savePlaylist}>{busy ? 'Saving…' : 'Save timeline'}</button>}
                  </div>}
              </div>
              <p className="cl-hint cl-tap-hint">Tap a Moment to go there.</p>
              <ul className="cl-moments" aria-label="Moments">
                {view.segments.map(segment => <li key={segment.index}>
                  <button className="cl-moment" data-current={segment.current} disabled={disabled} aria-label={`Go to ${segment.label}`} aria-current={segment.current ? 'true' : undefined} onClick={() => press({ goto: segment.index })}>
                    <span className="cl-moment-swatch" aria-hidden="true" style={{ backgroundImage: swatchOf(segment.patternId) }} />
                    <span className="cl-moment-name">{segment.label}</span>
                    <span className="cl-moment-time">{clock(segment.seconds)}</span>
                  </button>
                </li>)}
              </ul>
            </>}
            <details className="cl-order" open={dirty || view.kind === 'none' || undefined}>
              <summary>Change the order</summary>
              <p className="cl-hint cl-playlist-duration">Loop length {Math.floor(totalSeconds / 60)}m {totalSeconds % 60}s</p>
              {draft.map((entry, index) => {
                const label = labelOf(entry.patternId);
                return <div className="cl-playlist-row" data-moment-index={index} key={`${entry.patternId}-${index}`}>
                  <div className="cl-row-head">
                    <span className="cl-moment-swatch" aria-hidden="true" style={{ backgroundImage: swatchOf(entry.patternId) }} />
                    <span className="cl-row-title"><span className="cl-row-number">Moment {index + 1}</span>{label}</span>
                    <span className="cl-row-handle" role="img" aria-label={`Hold and drag to move Moment ${index + 1}`} data-testid="moment-handle" onPointerDown={event => holdMoment(event, index)}>⠿</span>
                  </div>
                  <div className="cl-row-body">
                    <DurationInput label={`Duration for ${label}, Moment ${index + 1}`} value={entry.dwellSeconds} disabled={disabled} onCommit={value => editEntries(updatePlaylistEntry(draft, index, value))} />
                    <button className="cl-row-remove" aria-label={`Remove Moment ${index + 1}`} disabled={disabled} onClick={() => editEntries(draft.filter((_, position) => position !== index))}>Remove</button>
                  </div>
                </div>;
              })}
              {!draft.length && <div className="cl-empty"><h2>No Moments yet</h2><p>Add a look and choose how long it plays.</p></div>}
              <div className="cl-add-row">
                <label className="cl-add-label" htmlFor="cl-add-look">Add a look to the timeline</label>
                <select id="cl-add-look" aria-label="Look to add" value={addId} onChange={event => setAddId(event.target.value)} disabled={disabled || draft.length >= CLIENT_PLAYLIST_LIMIT}>
                  {patterns.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.label}</option>)}
                </select>
                <button className="cl-button" disabled={disabled || !addId || draft.length >= CLIENT_PLAYLIST_LIMIT} onClick={() => editEntries([...draft, { patternId: addId, dwellSeconds: 30 }])}>Add a Moment</button>
              </div>
              <div className="cl-playlist-footer">
                <span>{draft.length} of {CLIENT_PLAYLIST_LIMIT} Moments · 1–3,600 sec each</span>
                <div>
                  <button className="cl-text-button" onClick={reloadPlaylist} disabled={disabled}>Read from the card</button>
                  <button className="cl-button cl-primary" disabled={disabled || !dirty} onClick={savePlaylist}>{busy ? 'Saving…' : 'Save timeline'}</button>
                </div>
              </div>
              {dirty && <p className="cl-hint">Unsaved changes. Save your timeline before carrying on.</p>}
            </details>
          </>}
        </section>}
        {notice && <div className="cl-message" role="status">{notice}</div>}
      </>}
      {targetRef.current.link && <section className="cl-version" aria-label="New version">
        {piece.phase === 'idle' && <button className="cl-text-button" onClick={checkForVersion}>Check for a new version</button>}
        {piece.phase === 'checking' && <p role="status">Checking for a new version…</p>}
        {piece.phase === 'current' && <><p role="status">This piece has the newest version.</p><button className="cl-text-button" onClick={checkForVersion}>Check again</button></>}
        {piece.phase === 'ready' && <>
          <p role="status">Version {piece.version.publishedRevision} is ready.</p>
          {!connected ? <p className="cl-hint">Connect to your lights to load it.</p>
            : !cardCanLoadProject(data?.status) ? <p className="cl-hint" role="status">{NEEDS_CARD_UPDATE_SENTENCE}</p>
              : <button className="cl-button cl-primary" disabled={busy} onClick={updatePiece}>Update my piece</button>}
        </>}
        {piece.phase === 'updating' && <p role="status">{{
          fetching: `Getting version ${piece.revision}…`,
          checking: 'Checking your piece…',
          writing: `Loading version ${piece.revision} onto your piece…`,
          restarting: 'Your piece is restarting. This takes about 15 seconds.',
          verifying: `Checking that your piece has version ${piece.revision}…`,
        }[piece.step] || 'Updating your piece…'}</p>}
        {piece.phase === 'done' && <><p role="status">{piece.recorded ? `Version ${piece.revision} is on your piece.` : `Version ${piece.revision} is on your piece, but it could not be recorded online yet.`}</p><button className="cl-text-button" onClick={checkForVersion}>Check again</button></>}
        {piece.phase === 'problem' && <><p role="alert">{piece.message}</p><button className="cl-text-button" onClick={checkForVersion}>Check again</button></>}
      </section>}
    </main>
    {data && <div className="cl-dock" data-testid="player-dock" role="group" aria-label="Light controls">
        <div className="cl-dock-row">
          <div className="cl-dock-brightness" data-testid="player-brightness">{brightnessControl || <p className="cl-hint">{tuningUnavailable}</p>}</div>
          <button className="cl-icon-button" data-testid="player-power" aria-label={blackout ? 'Turn lights on' : 'Turn lights off'} title={blackout ? 'Turn lights on' : 'Turn lights off'} disabled={disabled} onClick={() => control('blackout', !blackout)}><PowerIcon /></button>
          {(playing || data.status.playlist?.configured) && <button className="cl-icon-button" data-testid="player-playlist" aria-label={playing ? 'Stay' : 'Carry on'} title={playing ? 'Stay' : 'Carry on'} disabled={disabled || (!playing && dirty)} onClick={() => control('playlist', playing ? 'pause' : 'play')}>{playing ? <PauseIcon /> : <PlayIcon />}</button>}
        </div>
        {paceControl}
        {playing && <span className="cl-playing-detail">{view?.kind === 'playing' ? nowLine(view) : `Moment ${Number(data.status.playlist.entryIndex || 0) + 1} of ${data.status.playlist.entryCount}`}</span>}
    </div>}
    <footer className="cl-footer"><div>{recordUrl && <a className="cl-record" href={recordUrl} target="_blank" rel="noopener noreferrer">This piece's record</a>}<span>{release?.buildNumber ? `Player build ${release.buildNumber}` : 'Player preview'}{data?.status ? ` · Card ${data.status.buildId === 'dev' ? 'dev build' : `build ${data.status.buildNumber > 0 ? data.status.buildNumber : 'unknown'}`}` : ' · Card not connected'}</span></div></footer>
  </div>;
}
