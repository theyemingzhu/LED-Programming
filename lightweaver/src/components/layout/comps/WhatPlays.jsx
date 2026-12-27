import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { adjustPlayOrder, groupTimelinePlan, playOrder, reportedSource } from '../../../lib/whatPlays.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { getCardLinkState, subscribeCardLink } from '../../../lib/cardLink.js';
import { cardSwitchPending, subscribeCardSwitch } from '../../../lib/cardSwitch.js';
import { canControlCard, cardControlBinding, controllerLink } from '../../../lib/cardController.js';
import { useControllerRows } from '../../card/ControllerRows.jsx';
import { useCheckingLights, useEditorController } from '../../../lib/editorControl.js';
import { getLightsDirector } from '../../../lib/lightsDirector.js';
import { swatchLabel } from '../timeline/timelineColours.js';
import { useTimelineEngagementState, releaseTimeline } from '../timeline/timelineEngagement.js';
import { useWireTestOn } from '../wire/wireToolsStore.js';
import './what-plays.css';

const ACTION = { front: 'Bring forward', hide: 'Hide', show: 'Show', up: 'Move up', down: 'Move down' };

function OrderPanel({ screen, groupings, strips, update, follow, store, suggested, close }) {
  const dialog = useRef(null);
  const { projectId, projectLifecycle, readProjectLifecycle, undoLayout, redoLayout, layoutHistLen, layoutFutLen } = useProject();
  const order = useMemo(() => playOrder(groupings, strips), [groupings, strips]);
  const plan = groupTimelinePlan(activeGrouping(groupings), store);
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const controller = useEditorController(link.card?.id);
  const switching = useSyncExternalStore(subscribeCardSwitch, cardSwitchPending, cardSwitchPending);
  const row = useControllerRows(true).find(item => item.id === link.card?.id);
  const binding = cardControlBinding(link);
  const verified = Boolean(binding && binding === cardControlBinding(controllerLink(link.card.id)));
  const testing = useWireTestOn();
  const checking = useCheckingLights(link.card?.id);
  const timeline = useTimelineEngagementState();
  const name = screen === 'pattern' ? 'Patterns' : 'Layout';
  const following = follow.state === 'follows' && follow.who === (screen === 'pattern' ? 'patterns' : 'arrange');
  const director = getLightsDirector();
  const receipt = director.frameEvidence(link.card?.id);
  const sending = verified && !switching && canControlCard(link) && director.isFollowing(link.card?.id)
    && receipt?.bootId === link.readiness?.bootId && receipt?.projectId === projectId
    && link.readiness?.projectId === projectId && receipt.ackAt >= controller.lastActionAt;
  const live = following && sending && receipt.screen === screen && receipt.level === 'screen';
  const onTimeline = screen === 'layout' && timeline.engaged;
  const draft = suggested || !live || onTimeline || checking || testing || controller.busy;
  const reported = checking || follow.state === 'lights-off' ? '' : reportedSource({
    card: link.readiness, controller, row, projectId, verified, switching, sending, live, timeline: onTimeline, receipt,
  });
  const status = controller.state === 'other' && (!verified || switching || !row || row.stale) ? 'Draft · Waiting for card status'
    : controller.state === 'other' ? `Draft · ${controller.label || 'Another window'} has control`
    : checking ? 'Draft · Checking the lights'
    : sending && receipt.level === 'test' ? 'Sending Test lights · This comp is a draft'
    : testing || controller.busy ? `Draft · ${testing ? 'Test lights' : controller.screen || 'A test or save'} in progress`
    : follow.state === 'preview-stopped' ? 'Draft · Preview stopped'
    : follow.state === 'lights-off' ? 'Draft · Lights are off'
    : onTimeline ? (live
      ? `Sending from ${receipt.source} · This comp is a draft`
      : `Draft · Timeline${timeline.label ? ' · ' + timeline.label : ''} in Studio`)
    : suggested ? (live ? 'Sending project sections · These rows are a draft' : 'Draft · This project uses its original sections')
    : live ? `Sending from ${name}` : `Draft · ${name} is not sending this comp`;
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const current = () => {
    const now = readProjectLifecycle();
    return !cardSwitchPending() && getLightsDirector().getFrontScreen() === screen
      && getCardLinkState().card?.id === link.card?.id && getCardLinkState().readiness?.bootId === link.readiness?.bootId
      && now.generation === projectLifecycle.generation && now.editedRevision === projectLifecycle.editedRevision;
  };
  const change = (row, action) => {
    if (!current() || order.locked) return;
    if (screen === 'layout') releaseTimeline();
    update(state => adjustPlayOrder(state, order, row.ref, action));
  };
  const steps = (row, buttons = row.actions) => !order.locked && buttons.map(key => (
    <button key={key} type="button" onClick={() => change(row, key)}>{ACTION[key]}</button>
  ));
  const label = id => id && (swatchLabel(groupings, id) || id);
  const byRef = new Map(order.rows.map(row => [row.ref, row]));
  const whole = order.rows[0];
  const describe = row => {
    const sources = row.sources.map(ref => byRef.get(ref)).filter(Boolean);
    const own = label(row.look);
    const winning = sources.map(source => `${label(source.look)} on ${source.name}`).join(', ');
    if (row.mirror) return `Mirrors ${row.mirror}${winning ? ' · ' + winning : ''}`;
    if (row.state === 'waiting') return `${own} waits${winning ? ' behind ' + winning : ' inside this group'}.`;
    if (row.state === 'hidden') return `${own} is hidden. ${winning || 'No row pattern underneath.'}`;
    if (!row.look) return winning || 'No row pattern';
    if (row === whole) return `${own}${sources.some(source => source !== row) ? ' · Local choices take priority below.' : ' across the piece'}`;
    if (sources.length > 1) return winning;
    if (whole.state === 'playing' && sources.includes(row)) return `${own} is in front of ${label(whole.look)} here.`;
    return own;
  };
  const rowItem = row => (
    <li key={row.ref} data-testid={`what-plays-${row.ref.replace(':', '-')}`} data-state={row.state} style={{ '--depth': Math.min(row.depth, 4) }}>
      <div><b>{row.name}</b><p>{describe(row)}</p></div>
      <div className="wp-actions">{steps(row)}</div>
    </li>
  );
  const stripRows = order.rows.filter(row => row.ref.startsWith('strip:'));
  return (
    <dialog ref={dialog} role="dialog" aria-label="What plays" data-testid="what-plays-panel" className="wp-panel"
            onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && current()) {
                e.preventDefault();
                if (e.shiftKey) redoLayout(); else undoLayout();
              }
              e.stopPropagation();
            }}>
      <div className="wp-head"><div><strong>What plays · {order.name}</strong>
        <p role="status" data-testid="what-plays-source">{status}</p></div>
        <button type="button" onClick={close} aria-label="Close What plays">Close</button>
      </div>
      <div className="wp-body">
        {reported && <p className="wp-reported" role="status" data-testid="what-plays-reported">{reported}</p>}
        {suggested && <p>Editing these rows creates a comp. Until then, the project keeps its original sections.</p>}
        {order.locked && <p>This comp is locked. Use + to work in a copy.</p>}
        <details data-testid="what-plays-group">
          <summary>All together · Project Timeline</summary>
          <p><b>Planned here</b> · {plan.names.join(', ') || 'No added looks'}</p>
          <p>All together offers names installed on every card. “Current sections” uses each piece’s own design.</p>
          <p>{plan.onTimeline ? `This comp is listed as “${plan.compLabel}”.`
            : `Use the comp menu → Add to Timeline for “${plan.compLabel}”.`} For one pattern, use Timeline + or its star in Patterns on each project.</p>
          <p>A card save replaces the project and list. Edits can save after two quiet minutes. {plan.autoplay
            ? 'Autoplay is on, so new entries join the show.' : 'Adding an entry leaves autoplay off.'}</p>
        </details>
        <h3>{draft ? 'Draft base patterns' : 'Base patterns'}</h3>
        <div className="wp-coverage" data-testid="what-plays-coverage">
          {order.coverage.map(({ looks, count }) => <span key={JSON.stringify(looks)}>
            <b>{looks.map(label).join(' + ') || 'No row pattern'}</b> · {count} {count === 1 ? 'strip' : 'strips'}
          </span>)}
        </div>
        <p>Bring forward covers just that branch. Hide reveals its saved patterns.</p>
        <ul>{order.rows.filter(row => row.ref.startsWith('layer:')).map(rowItem)}</ul>
        {stripRows.length > 0 && <details><summary>Individual strips ({stripRows.length})</summary>
          <ul>{stripRows.map(rowItem)}</ul></details>}
        {order.overlays.length > 0 && <>
          <h3>{draft ? 'Draft overlays' : 'Overlays'}</h3>
          <p>The top picture mixes in last. Rows shared with another comp keep their order.</p>
          <ul>{order.overlays.map(item => (
            <li key={item.ref} data-testid={`what-plays-${item.ref.replace(':', '-')}`} data-state={item.state}>
              <div><b>{item.name}</b><p>{item.state === 'hidden' && 'Hidden · '}{item.blend} · {item.amount}% · {item.targets.join(', ')}</p></div>
              <div className="wp-actions">{steps(item)}</div>
            </li>
          ))}</ul>
        </>}
      </div>
      <div className="wp-foot"><button type="button" disabled={!layoutHistLen} onClick={() => current() && undoLayout()}>Undo</button>
        <button type="button" disabled={!layoutFutLen} onClick={() => current() && redoLayout()}>Redo</button>
      </div>
    </dialog>
  );
}

export function WhatPlays({ compact, ...props }) {
  const [open, show] = useState(false);
  return <>
    <button className="wp-open" type="button" data-testid="what-plays" aria-haspopup="dialog" aria-label="What plays"
            title="What plays in this comp" aria-expanded={open} onClick={() => show(true)}>{compact ? '?' : 'What plays'}</button>
    {open && <OrderPanel {...props} close={() => show(false)}/>}
  </>;
}
