import { useEffect, useLayoutEffect, useState } from 'react';
import { useProject } from '../../state/ProjectContext.jsx';
import { getCardLinkState, isCardLinkConnected } from '../../lib/cardLink.js';
import { matchesPickerProject } from '../../lib/cardPicker.js';
import { cardSwitchPending } from '../../lib/cardSwitch.js';
import { publishNotice } from '../../lib/noticeLayer.js';
import { useCardTabs } from '../../v3/CardTabsContext.jsx';
import { linkToCard } from '../../v3/useFoundCard.js';
import { OPEN_CARD_MENU } from '../card/CardTabs.jsx';
import './save-to-card.css';

const CARD_DOWN = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.500v7.500M5 7.200l3 3 3-3M3 13.500h10"/></svg>;

// Save to card, in the one place it has on Layout and Patterns. Each page keeps
// its own action and its own words for a save in progress (`children`); the
// button only decides how loud it is. Quiet with no card or nothing new to send,
// green when the open work differs from what the card holds. Its width is fixed,
// so a change of words never moves the bar.
//
// With more than one card it names the card it saves to, and that is the only
// card it saves to: Studio's link moves there first when it is on another card
// (docs/cards-bar.md).
export function SaveToCardButton({ connected = false, onCard = false, quiet = false, variant = 'full', className = '', children = null, onClick, ...props }) {
  const { layoutHasLights, projectId, projectLifecycle, readProjectLifecycle } = useProject();
  const cards = useCardTabs();
  const many = Boolean(cards) && cards.tabs.length > 1;
  const live = many && cards.connected ? cards.tabs.find(tab => tab.id === cards.liveId) : null;
  const target = many ? cards.edited || live : null;
  const elsewhere = Boolean(target) && target !== live;
  const [waiting, setWaiting] = useState(null);
  const controller = waiting?.controller;
  const disabled = !layoutHasLights || cards?.switchingCard || (props.disabled && !elsewhere);

  // A connection may finish after a different layout was opened or edited.
  // Retire the request before it can change the pairing or trigger a save.
  useLayoutEffect(() => {
    if (!controller) return undefined;
    const timer = setTimeout(() => {
      controller.abort();
      setWaiting(null);
    }, 20000);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [controller]);
  useLayoutEffect(() => {
    if (!waiting) return;
    if (waiting.projectId !== projectId || waiting.generation !== projectLifecycle.generation
      || waiting.revision !== projectLifecycle.editedRevision || waiting.id !== target?.id
      || !layoutHasLights || cards?.switchingCard) {
      waiting.controller.abort();
      setWaiting(null);
    }
  }, [waiting, projectId, projectLifecycle, target?.id, layoutHasLights, cards?.switchingCard]);
  useEffect(() => {
    if (!waiting?.linked || waiting.controller.signal.aborted || !connected || !cards?.connected || cards.liveId !== waiting.id) return;
    setWaiting(null);
    const liveLink = getCardLinkState();
    const current = readProjectLifecycle();
    if (!disabled && !cardSwitchPending() && current.generation === waiting.generation && current.editedRevision === waiting.revision
      && isCardLinkConnected(liveLink) && liveLink.card?.id === waiting.id && liveLink.operationGeneration === waiting.operation
      && matchesPickerProject(liveLink.readiness, waiting.expectedProject)) onClick?.();
  }, [waiting, connected, cards?.connected, cards?.liveId, disabled, onClick, readProjectLifecycle]);

  const save = async event => {
    if (disabled || waiting || cardSwitchPending()) return;
    if (elsewhere) {
      const request = {
        controller: new AbortController(), id: target.id, name: target.compactName,
        projectId, generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision,
        expectedProject: { ...(target.answer || target.record), projectId: target.projectId },
      };
      setWaiting(request);
      const { signal } = request.controller;
      const result = await linkToCard(target.record, { signal, expectedProject: request.expectedProject });
      if (signal.aborted) return;
      if (!result.ok) {
        setWaiting(null);
        publishNotice({ key: 'save-other-card', tone: 'error', title: `${target.displayName} did not take the save. ${result.message}`, source: 'save-to-card' });
      } else {
        const operation = getCardLinkState().operationGeneration;
        setWaiting(value => value === request ? { ...request, linked: true, operation } : value);
      }
      return;
    }
    // This card plays something else: its menu names both before anything is replaced.
    if (target && !cards.edited && target.piece) {
      window.dispatchEvent(new CustomEvent(OPEN_CARD_MENU, { detail: { cardId: target.id, step: 'put' } }));
      return;
    }
    onClick?.(event);
  };

  const settled = layoutHasLights && connected && onCard && !elsewhere;
  const loud = layoutHasLights && (connected || elsewhere) && !settled && !quiet;
  const action = name => !many ? 'Save to card' : !target ? 'Put on a card' : cards.edited ? `Save to ${name}` : `Put on ${name}`;
  const plain = action(target?.compactName);
  const words = !layoutHasLights ? 'Add lights first' : waiting ? `Connecting ${waiting.name}…` : children || (settled ? 'On the card' : plain);
  const title = !layoutHasLights ? 'Add lights in Layout first.'
    : target || variant !== 'full' ? [action(target?.displayName), props.title].filter(Boolean).join('. ') : props.title;
  return (
    <button type="button" className={`btn${variant === 'full' ? ' lw-save-card' : ''}${loud ? ' primary' : ''}${className ? ` ${className}` : ''}`}
            data-save-state={settled ? 'on-card' : loud ? 'differs' : 'idle'} {...props}
            aria-label={variant === 'icon' ? words : props['aria-label']}
            title={title} data-tooltip={variant === 'full' ? props['data-tooltip'] : title}
            disabled={disabled || Boolean(waiting)} onClick={save}>
      {variant !== 'text' && CARD_DOWN}
      {variant !== 'icon' && <span className="lw-save-card-words">{words}</span>}
    </button>
  );
}
