// One card's menu, opened from its tab on the bottom bar: what is on the card,
// change what is on it, and look after the card itself. The same rows for every
// card. A row that needs Studio's one link moves the link to this card first.
// Only "Put … on it" and "Choose another…" write to a card, and each names what
// is replaced with what before it does. Contract: docs/cards-bar.md.
import { useEffect, useRef, useState } from 'react';
import { useProject } from '../../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useCardTabs } from '../../v3/CardTabsContext.jsx';
import { linkToCard, useFoundCard } from '../../v3/useFoundCard.js';
import { getCardLinkState } from '../../lib/cardLink.js';
import { saveCardHomeName } from '../../lib/cardHomeName.js';
import { cardReportedLedCount } from '../../lib/cardLifecycle.js';
import { searchPickerCards } from '../../lib/cardPicker.js';
import { glowFoundCard } from '../../lib/linkPieces.js';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { PiecePicker } from './PiecePicker.jsx';
import { useDismiss, usePlaceAbove } from './useBarPopover.js';

const GLOW_WORDS = {
  glowed: 'It dipped and came back.',
  'lights-off': 'Its lights are off, so there is nothing to see.',
  left: 'It was left as it is.',
  'no-answer': 'It did not answer.',
};

function lookName(tab) {
  const answer = tab.answer;
  return answer?.looks?.find(look => look.id === answer.currentLookId)?.name || '';
}

// Keep the identity behind the actual prompt. The picker record can still
// describe the previous installation, and a fresh poll may arrive mid-prompt.
function confirmPut(tab, item) {
  const status = tab.isLive ? getCardLinkState().readiness : tab.answer;
  const expectedProject = {
    projectId: tab.projectId, bootId: status?.bootId, projectRevision: status?.projectRevision,
    projectHead: status?.projectHead, projectFingerprint: status?.projectFingerprint,
  };
  return { kind: 'confirm', item, expectedProject, empty: tab.empty, piece: tab.piece, confirmed: tab.saved?.confirmed };
}

export function CardTabMenu({ id, tab, live, editingNote, anchorRef, onClose, statusWord, connected, surface, onSurface, autoOpened, installedFirmware, onReviewFirmware, releaseBuild, actions, firstStep = '', notice = '' }) {
  const popRef = useRef(null);
  const { projectId, projectName, layoutHasLights } = useProject();
  const cloud = useOptionalCloudLibrary();
  const { edited, tabs, refresh, look, linkOf, saveLink, artworks } = useCardTabs();
  const { pieces, starter, saveOpenWork, openItem: openSaved, openPiece, putPiece } = useFoundCard();
  const openName = String(projectName || '').trim() || 'this layout';
  const openItem = { key: 'open', source: 'open', id: projectId, title: openName };
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(notice);
  const [step, setStep] = useState(() => (firstStep === 'put' ? confirmPut(tab, openItem) : null));
  const [name, setName] = useState(null);
  const place = usePlaceAbove(anchorRef, true);
  useDismiss({ open: true, popRef, anchorRef, onClose });
  // Opened by a press: the keyboard follows. Opened by itself: focus stays put.
  useEffect(() => { if (!autoOpened) popRef.current?.focus(); }, [autoOpened]);

  const isEdited = edited?.id === tab.id;
  const record = tab.record;
  const canChange = Boolean(actions.manage);
  const summary = live?.summary;
  const link = summary?.project;

  const task = async (label, work) => {
    if (busy) return;
    setBusy(label);
    setMessage('');
    try {
      const result = await work();
      if (result?.ok === false) { if (result.message) setMessage(result.message); }
      else if (result?.ok) onClose(false);
    } catch (error) {
      setMessage(error?.message || 'That did not finish. Nothing was replaced.');
    } finally {
      setBusy('');
    }
  };

  // The card may have a new address since Studio last met it.
  const reach = async () => {
    if (tab.dot === 'on' || connected) return record;
    setMessage(`Looking for ${tab.displayName} on your Wi-Fi…`);
    let match = null;
    const found = new AbortController();
    await searchPickerCards({ sweep: true, accountCards: cloud?.cards || [], signal: found.signal, onCard: card => { if (card.id === tab.id) { match = card; found.abort(); } } });
    setMessage('');
    return match;
  };
  const noAnswer = { ok: false, message: `${tab.displayName} did not answer. Check that it has power and is on the same Wi-Fi.` };
  // Studio's link moves to this card, and nothing else changes: the open layout
  // stays open and nothing is written.
  const connect = async () => {
    const card = await reach();
    if (!card) return noAnswer;
    const result = await linkToCard(card);
    void look();
    return result;
  };
  // No answer is not the end: the connection window has the other ways in, like
  // the card's own page, which Safari and phones need.
  const connectOrShow = async () => {
    const result = await connect();
    if (result.ok || !onSurface) return result;
    onClose(true);
    onSurface('connection-center');
    return null;
  };
  const withCard = (label, then) => task(label, async () => {
    if (!tab.isLive || !connected) {
      const result = await connect();
      if (!result.ok) return result;
    }
    then();
    return { ok: true };
  });

  const edit = () => task('edit', async () => {
    const card = await reach();
    if (!card) return noAnswer;
    const result = await openPiece(card);
    void look();
    return result;
  });
  const editAnyway = () => task('edit', async () => {
    const saved = await saveOpenWork();
    if (!saved.ok) return saved;
    const result = await openSaved(tab.saved.item);
    return result?.ok ? { ok: true } : { ok: false, message: 'That layout did not open. Nothing was changed.' };
  });
  const put = (item, withoutCopy = false) => task('put', async () => {
    const card = await reach();
    if (!card) return noAnswer;
    const target = { ...card, projectId: step.expectedProject.projectId, noProject: step.empty };
    const result = await putPiece(target, item, { withoutCopy, expectedProject: step.expectedProject });
    if (result.reason === 'no-copy') { setStep({ ...step, noCopy: true }); return null; }
    if (!result.ok) return result;
    void look();
    return { ok: true };
  });
  const runLink = action => task(action.id, async () => {
    let said = '';
    const result = await live.run(action.id, { report: report => { if (report?.message) said = report.message; } });
    if (said) { setMessage(said); return null; }
    return result?.ok === false ? { ok: false, message: result.reason ? 'That did not finish. Nothing was replaced.' : '' } : { ok: true };
  });
  const rename = () => task('rename', async () => {
    const linkState = getCardLinkState();
    const target = tab.isLive && linkState.card?.id === tab.id ? linkState : { card: { id: tab.id } };
    const result = await saveCardHomeName({ link: target, name, cloud });
    refresh();
    setName(null);
    setMessage(result.failure || result.notice || '');
    return null;
  });
  const blink = () => task('blink', async () => {
    const host = tab.isLive ? getCardLinkState().host : tab.answer?.host;
    const result = await glowFoundCard({ ...record, address: '', host: host || record.host || record.address });
    setMessage(GLOW_WORDS[result.status] || GLOW_WORDS['no-answer']);
    return null;
  });

  // The open layout is on another card, or on none: it can go on this one.
  const canPut = canChange && layoutHasLights && !starter && tab.projectId !== projectId && !isEdited;
  // "Keep … and save to card" is the same act in older words; one button does it.
  const hideSave = action => (canPut || !layoutHasLights) && ['keep-and-save', 'save-open'].includes(action?.id);
  const secondary = !hideSave(link?.secondary) ? link?.secondary : null;
  const primary = !hideSave(link?.primary) ? link?.primary : null;
  const primaryWords = primary?.id === 'open-library-project' && tab.piece ? `Edit ${tab.piece}` : primary?.label;

  const artwork = artworks.find(row => row.cardId === tab.id);
  const neighbours = artwork?.placeId ? tabs.filter(other => other.id !== tab.id && artworks.some(row => row.cardId === other.id && row.placeId === artwork.placeId)) : [];
  const placeLink = artwork?.placeId ? linkOf(artwork.placeId) : null;
  const linkedIds = placeLink?.linked || [];
  const artworkOf = other => artworks.find(row => row.cardId === other.id);
  const toggleLink = other => task('link', async () => {
    const target = artworkOf(other).id;
    const base = linkedIds.includes(artwork.id) ? linkedIds : [...linkedIds, artwork.id];
    const next = linkedIds.includes(artwork.id) && linkedIds.includes(target) ? base.filter(value => value !== target) : [...new Set([...base, target])];
    const result = await saveLink(artwork.placeId, next.length > 1 ? next : []);
    return result?.ok ? null : { ok: false, message: 'The link was not saved. Try again.' };
  });

  const firmware = summary?.firmware;
  const installed = installedFirmware?.build;
  const lights = tab.isLive ? cardReportedLedCount(live?.cardLink?.readiness || {}) : tab.saved?.summary?.leds || 0;
  const playing = lookName(tab);

  let body;
  if (tab.wifiPending) {
    body = (
      <div className="ct-confirm">
        <p>{tab.displayName} is still joining Wi-Fi. Finish setup before using this card.</p>
        <div className="cs-actions">
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => task('check-wifi', look)}>
            {busy === 'check-wifi' ? 'Checking…' : 'Check again'}
          </button>
        </div>
      </div>
    );
  } else if (step?.kind === 'pick') {
    body = <PiecePicker items={pieces} disabled={Boolean(busy)} onCancel={() => setStep(null)} onPick={item => setStep(confirmPut(tab, item))} />;
  } else if (step?.kind === 'confirm') {
    const next = step.item.label || step.item.title;
    body = (
      <div className="ct-confirm" data-testid="card-menu-confirm">
        <p>{step.noCopy
          ? `${tab.displayName} will play ${next}. Studio has no confirmed copy of ${step.piece || 'what is on this card'}. If you go on, it could be lost.`
          : step.piece && !step.confirmed
            ? `${tab.displayName} will play ${next} instead of ${step.piece}. Studio has no confirmed copy of ${step.piece}. Studio will try to save it first.`
            : step.piece ? `${tab.displayName} will play ${next} instead of ${step.piece}. ${step.piece} stays saved, so you can put it back.` : `${tab.displayName} will play ${next}.`}</p>
        <div className="cs-actions">
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => setStep(null)}>{step.piece ? `Keep ${step.piece}` : 'Not now'}</button>
          <button type="button" className="btn primary" data-testid="card-menu-put-confirm" disabled={Boolean(busy)} onClick={() => put(step.item, step.noCopy)}>{busy ? 'Working…' : `Put ${next} on it`}</button>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        <div className="cs-row ct-on" data-testid={link ? 'card-summary-project' : 'card-menu-piece'} data-state={link?.state}>
          {tab.saved?.summary && <ProjectPreview summary={tab.saved.summary} />}
          <div>
            {tab.piece && <strong>{tab.piece}</strong>}
            {tab.linkedOnly && <p>Linked in Studio. Studio has not verified what this card plays.</p>}
            {link ? <p>{link.line}</p> : !tab.piece ? <p>{tab.empty ? 'Nothing is on this card yet.' : 'Studio has not read this card yet.'}</p> : null}
            {isEdited && editingNote && <p>{editingNote}</p>}
            {playing && <p>Playing {playing} now</p>}
          </div>
        </div>
        <div className="cs-actions ct-actions">
          {tab.dot === 'off' && (
            <button type="button" className="btn primary" data-testid="card-menu-connect" disabled={Boolean(busy)}
              onClick={() => (tab.isLive && onSurface ? (onClose(true), onSurface()) : task('connect', connectOrShow))}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>
          )}
          {tab.isLive && tab.dot !== 'off' && (tab.dot === 'busy' || surface === 'connection-center') && onSurface && <button type="button" className="btn" data-testid="card-menu-connect" onClick={() => { onClose(true); onSurface(); }}>Show the connection</button>}
          {primary && <button type="button" className="btn primary" data-testid="card-summary-project-primary" disabled={Boolean(busy)} onClick={() => runLink(primary)}>{primaryWords}</button>}
          {!tab.isLive && !isEdited && tab.dot === 'on' && !tab.empty && canChange && (
            <button type="button" className="btn primary" data-testid="card-menu-edit" disabled={Boolean(busy)} onClick={edit}>{busy === 'edit' ? 'Opening…' : tab.piece ? `Edit ${tab.piece}` : 'Edit what is on it'}</button>
          )}
          {tab.dot === 'off' && !isEdited && tab.saved?.item && canChange && (
            <button type="button" className="btn" data-testid="card-menu-edit-anyway" disabled={Boolean(busy)} onClick={editAnyway}>Edit {tab.piece} anyway</button>
          )}
          {summary?.showUpdate && <button type="button" className={`btn${primary ? '' : ' primary'}`} data-testid="card-summary-update" onClick={() => { onClose(false); live.onStartUpdate?.(); }}>Update card</button>}
          {canPut && tab.dot !== 'off' && <button type="button" className="btn" data-testid="card-menu-put" disabled={Boolean(busy)} onClick={() => setStep(confirmPut(tab, openItem))}>Put {openName} on this card</button>}
          {tab.isLive && connected && surface === 'card-control' && <button type="button" className="btn" data-testid="card-menu-controls" onClick={() => { onClose(true); onSurface(); }}>Looks and brightness</button>}
          {canChange && tab.dot !== 'off' && <button type="button" className="cs-link" data-testid="card-menu-choose" disabled={Boolean(busy)} onClick={() => setStep({ kind: 'pick' })}>Choose another…</button>}
          {secondary && <button type="button" className="cs-link" data-testid="card-summary-project-secondary" disabled={Boolean(busy)} onClick={() => runLink(secondary)}>{secondary.label}</button>}
          {summary?.showLater && <button type="button" className="cs-link" data-testid="card-summary-later" onClick={() => { onClose(false); live.onLater?.(); }}>Later</button>}
        </div>
        {tab.dot === 'off' && <p className="cs-message">No answer? Check that it has power.</p>}

        <div className="ct-rows">
          {firmware ? (
            <div className="ct-row" data-testid="card-summary-firmware" data-kind={firmware.kind}>
              <span className="cs-fw">{firmware.text}</span>
              {firmware.verdict && <span className={`cs-verdict is-${firmware.kind}`} data-testid="card-summary-firmware-verdict">{firmware.verdict}</span>}
            </div>
          ) : installed ? (
            <div className="ct-row"><span>Firmware {installedFirmware.version && installedFirmware.version + ', build '}{installed}{releaseBuild ? `, latest ${releaseBuild}` : ''}</span>
              {installedFirmware.update && canChange && <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => onReviewFirmware(tab)}>Update</button>}</div>
          ) : null}
          {lights > 0 && (
            <div className="ct-row"><span>Lights: {lights}</span>{canChange && connected && <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => withCard('check', actions.check)}>Check</button>}</div>
          )}
          {canChange && connected && <div className="ct-row"><span>Find it on the wall</span><button type="button" className="btn" data-testid="card-menu-blink" disabled={Boolean(busy)} onClick={blink}>{busy === 'blink' ? 'Blinking…' : 'Blink'}</button></div>}
          {canChange && <div className="ct-row"><span>Flash this card with a cable</span><button type="button" className="btn" data-testid="card-menu-flash" onClick={() => { onClose(false); actions.flash(); }}>Flash…</button></div>}
        </div>

        {canChange && neighbours.length > 0 && placeLink?.canChange !== false && (
          <details className="ct-more-box"><summary>Link with…</summary>
            {neighbours.map(other => (
              <label key={other.id} className="ct-check"><input type="checkbox" disabled={Boolean(busy) || !placeLink} checked={linkedIds.includes(artwork.id) && linkedIds.includes(artworkOf(other).id)} onChange={() => toggleLink(other)} />{other.displayName}{other.piece ? `, ${other.piece}` : ''}</label>
            ))}
            <p className="cs-message">Linked cards play together.</p>
          </details>
        )}
        {canChange && (
          <details className="ct-more-box" data-testid="card-menu-more"><summary>More</summary>
            {connected && <button type="button" className="cs-link" disabled={Boolean(busy)} onClick={() => withCard('wifi', actions.wifi)}>Wi-Fi</button>}
            {connected && <button type="button" className="cs-link" disabled={Boolean(busy)} onClick={() => withCard('settings', actions.settings)}>Card settings</button>}
            <button type="button" className="cs-link" data-testid="card-summary-manage" onClick={() => { onClose(false); actions.manage(); }}>Replace or forget a card</button>
          </details>
        )}
      </>
    );
  }

  return (
    <div ref={popRef} id={id} className="card-summary ct-menu" role="dialog" aria-modal="false" aria-label={`${tab.displayName} summary`} tabIndex={-1}
      data-testid="card-summary" data-auto-open={autoOpened || undefined} data-card={tab.id} style={place || undefined}>
      <div className="cs-card">
        {name === null || tab.wifiPending ? (
          <div className="ct-head"><i className="ct-dot" data-dot={tab.dot} aria-hidden="true" /><strong data-testid="card-summary-name">{tab.displayName}</strong>
            {canChange && !tab.wifiPending && <button type="button" className="cs-link" data-testid="card-menu-rename" onClick={() => setName(tab.name)}>Rename</button>}
            <span className="ct-word">{statusWord}</span></div>
        ) : (
          <form className="ct-head" onSubmit={event => { event.preventDefault(); void rename(); }}>
            <input autoFocus aria-label="Card name" data-testid="card-menu-name" maxLength={32} value={name} onChange={event => setName(event.target.value)} onFocus={event => event.target.select()}
              onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setName(null); popRef.current?.focus(); } }} />
            <button type="submit" className="btn primary" disabled={Boolean(busy)}>Save name</button>
          </form>
        )}
        <span className="cs-id" data-testid="card-summary-id">{tab.id}</span>
      </div>
      {body}
      {message && <p className="cs-message" role="status">{message}</p>}
    </div>
  );
}
