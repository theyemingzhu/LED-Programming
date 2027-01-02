import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  cardControlBinding, getCardController, getControllerLabel, releaseCardControl, requestCardControl, setControllerLabel,
  subscribeCardControllers, viewCardDraft,
} from '../../lib/cardController.js';
import { getFrameEvidence } from '../../lib/lightsDirector.js';
import { useFollow } from '../../lib/followState.js';
import { getSharedCardLink } from '../../lib/cardLink.js';
import { noteControlKey } from '../../lib/editorControl.js';
import { useDismiss, usePlaceAbove } from './useBarPopover.js';
import { ControllerRow, useControllerRows } from './ControllerRows.jsx';
import { CardCheckDialog } from './CardActionTrail.jsx';
import { IconClose } from './CardIcons.jsx';

const words = { owned: 'In control', other: 'Viewing', view: 'Draft', free: 'Control', busy: 'Busy', checking: 'Checking' };

function currentScreen() {
  const page = new URLSearchParams(window.location.hash.slice(1)).get('screen');
  return ({ layout: 'Layout', pattern: 'Patterns', card: 'Card', wiring: 'Wiring' })[page] || 'Studio';
}

function FrameTimes({ id, status, grantedAt }) {
  const follow = useFollow();
  const [, update] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const frame = getFrameEvidence(id);
  if (!frame || frame.cardId !== id || frame.bootId !== status.bootId || frame.projectId !== status.projectId
    || !frame.ackAt || frame.ackAt < grantedAt) return null;
  const now = Date.now();
  const age = at => Math.max(0, Math.floor((now - at) / 1000)) + 's ago';
  if (frame.level === 'screen' && frame.screen === 'pattern' && follow.who === 'patterns' && follow.state !== 'follows') {
    return <div>Previous picture accepted {age(frame.ackAt)}{frame.changedAt ? ` · Last change ${age(frame.changedAt)}` : ''}</div>;
  }
  return <div>Last frame accepted {age(frame.ackAt)}{frame.changedAt ? ` · Picture changed ${age(frame.changedAt)}` : ''}</div>;
}

export function ControllerMenu(props) {
  const [reviewing, setReviewing] = useState(false);
  const [showCheck, setShowCheck] = useState(false);
  return <>
    <ControllerPanel key={cardControlBinding(props.link)} {...props} reopen={reviewing} onReview={setReviewing}
      onCheck={() => setShowCheck(true)} />
    {showCheck && <CardCheckDialog link={props.link} onClose={() => setShowCheck(false)} />}
  </>;
}

function ControllerPanel({ link, name, compact, saving, tabs, reopen, onReview, onCheck, firmwareFor, onReviewFirmware }) {
  const id = link?.card?.id || '';
  const get = () => getCardController(id);
  const control = useSyncExternalStore(subscribeCardControllers, get, get);
  const [open, setOpen] = useState(reopen);
  const rows = useControllerRows(open);
  const selected = rows.find(row => row.id === id);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [label, setLabel] = useState(getControllerLabel);
  const anchorRef = useRef(null);
  const popRef = useRef(null);
  const task = useRef(null);
  const place = usePlaceAbove(anchorRef, open);
  const close = useCallback(refocus => {
    setOpen(false);
    if (refocus) anchorRef.current?.focus();
  }, []);
  useDismiss({ open, popRef, anchorRef, onClose: close });
  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => { if (open) popRef.current?.focus(); }, [open]);
  const owned = control.state === 'owned';
  const held = Boolean(control.label) && !owned;
  const busy = control.busy || saving || selected?.busy;
  const recheck = held && control.localOnly && control.recheck;
  const disabled = busy || pending || recheck || control.state === 'checking';
  // Config and its layout backup can arrive as separate status responses.
  // Keep only the open state for this review. Recreate every form and action.
  useLayoutEffect(() => {
    if (!open || pending || !held || !control.localOnly) onReview(false);
    else if (recheck) onReview(true);
  }, [open, pending, held, control.localOnly, recheck, onReview]);
  const checked = useRef('');
  useEffect(() => {
    if (!open || !recheck) { checked.current = ''; return; }
    // One read per stale handoff, even when the card keeps returning the
    // same old revision. Subsequent updates use the usual polling interval.
    if (!busy && checked.current !== id && getCardController(id).recheck && getSharedCardLink().checkForController(link)) checked.current = id;
  }, [open, recheck, busy, link, id]);
  const title = id ? 'Control of ' + name : 'Who has control?';
  const who = owned ? 'This window · ' + control.label : held ? control.label : busy ? 'Card busy'
    : control.state === 'checking' ? 'Checking control…' : control.state === 'view' ? 'Editing a draft' : 'No one has control';
  const owner = [selected?.stale ? 'Last known' : '', who, control.screen, control.source].filter(Boolean).join(' · ');
  const buttonName = id ? title + ' · ' + owner : title;
  const device = row => {
    const tab = tabs.find(item => item.id === row?.id);
    const installed = tab && firmwareFor?.(tab, row);
    const update = installed?.update && !row.stale && !row.busy && !busy && !pending && (
      <div className="ct-device-update">
        <span>Build {installed.latest} available</span>
        <button className="btn" type="button" aria-label={'Update ' + tab.displayName + ' firmware'}
          onClick={() => { close(false); onReviewFirmware(tab); }}>Update</button>
      </div>
    );
    return { tab, installed, update };
  };
  const active = device(selected);
  // These actions disable or replace their button. Keep Escape's return
  // path inside this panel before the browser drops focus on the body.
  const keepActionFocus = ({ target }) => {
    if (target === document.activeElement && target.matches('button:enabled')) {
      popRef.current?.focus({ preventScroll: true });
    }
  };
  const act = async release => {
    if (task.current || disabled) return;
    const action = new AbortController();
    task.current = action;
    setPending(true);
    setMessage('');
    try {
      const result = release ? await releaseCardControl(link, { generation: control.generation })
        : await requestCardControl(link, { screen: currentScreen(), take: true, signal: action.signal });
      if (!action.signal.aborted && !result.ok) setMessage(result.message);
    } finally {
      if (!action.signal.aborted) setPending(false);
      task.current = null;
    }
  };
  return (
    <>
      <button ref={anchorRef} type="button" className={compact ? 'ct-add ct-controller' : 'ct-more ct-controller'}
        data-testid="controller-menu" data-card-id={id} data-state={control.state} title={buttonName}
        aria-label={buttonName} aria-expanded={open} aria-haspopup="dialog"
        onKeyDown={event => { if (!open && !disabled && owned) noteControlKey(event.nativeEvent, link, control); }}
        onClick={() => { setMessage(''); setOpen(value => !value); }}>
        {compact ? <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h2m4 0h6M2 12h6m4 0h2" /><circle cx="6" cy="4" r="2" /><circle cx="10" cy="12" r="2" /></svg> : words[control.state]}
      </button>
      {open && createPortal(
        <div ref={popRef} tabIndex={-1} className="card-summary ct-menu ct-control-panel" role="dialog"
          aria-label={title} data-testid="controller-panel" style={place || undefined}>
          <div className="ct-head ct-panel-title">
            <strong>{title}</strong>
            <button type="button" aria-label="Close" title="Close" onClick={() => close(true)}>
              <IconClose size={24} />
            </button>
          </div>
          <div className={id ? 'ct-device ct-device-selected' : undefined}>
            <ControllerRow row={selected} name={name} menu selected installed={active.installed} ownerInfo={id && <>
              <strong data-testid="controller-owner" aria-live="polite">{owner}</strong>
              {['Layout', 'Card'].includes(currentScreen()) && <button type="button" className="cs-link ct-history"
                onClick={() => { close(true); onCheck(); }}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2 3v4h4M2 7a6 6 0 1 1 1 4M8 5v3l2 1.5" />
                </svg>
                Recent check
              </button>}
              {owned && <FrameTimes id={id} status={link.readiness} grantedAt={control.lastActionAt} />}
            </>}>
              <div className="ct-device-actions">
                {id && control.localOnly && <div>This browser only. Other computers can still control this card.</div>}
                <label className="ct-head">My label
                  <input value={label} maxLength={48} data-testid="controller-label" onChange={event => setLabel(event.target.value)}
                    onBlur={() => setLabel(setControllerLabel(label))} onKeyDown={event => {
                      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
                    }} />
                </label>
                {id && !owned && <div>{held ? 'Taking control stops the other window. The lights can then show the draft open here.'
                  : control.state === 'view' ? 'Your edits stay off this card until you take control.'
                    : 'Your first play or edit takes control if the card is free.'}</div>}
                {id && <div className="cs-actions" onClickCapture={keepActionFocus}>
                  {owned
                    ? <button type="button" className="btn" disabled={disabled} data-testid="controller-release" onClick={() => act(true)}>Release control</button>
                    : <>
                      <button type="button" className="btn primary" disabled={disabled} data-testid={held ? 'controller-take' : 'controller-claim'} onClick={() => act(false)}>Take control</button>
                      <button type="button" className="btn" disabled={pending || control.state === 'checking' || control.state === 'view'}
                        data-testid="controller-view" onClick={() => { viewCardDraft(link); setMessage('Your edits stay off this card.'); }}>Edit a draft</button>
                    </>}
                </div>}
                {id && <div data-testid="controller-message" role="status">{message || control.message || (busy ? 'Wait for the save or test to finish.'
                  : recheck ? 'Checking what the other window saved on this card…' : '')}</div>}
              </div>
              {active.update}
            </ControllerRow>
          </div>
          {rows.filter(row => row.id !== id).map(row => {
            const { tab, installed, update } = device(row);
            return <div className="ct-device" key={row.id}>
              <ControllerRow row={row} name={tab?.displayName} menu disabled={pending} keepHeight installed={installed}>
                {update}
              </ControllerRow>
            </div>;
          })}
        </div>, document.body)}
    </>
  );
}
