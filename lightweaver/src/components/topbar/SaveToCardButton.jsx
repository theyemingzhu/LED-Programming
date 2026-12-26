import { useEffect, useRef, useState } from 'react';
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
export function SaveToCardButton({ connected = false, onCard = false, quiet = false, className = '', children = null, onClick, ...props }) {
  const cards = useCardTabs();
  const many = Boolean(cards) && cards.tabs.length > 1;
  const live = many && cards.connected ? cards.tabs.find(tab => tab.id === cards.liveId) : null;
  const target = many ? cards.edited || live : null;
  const elsewhere = Boolean(target) && target !== live;
  const [waiting, setWaiting] = useState('');
  const press = useRef(onClick);
  press.current = onClick;

  // The link has arrived at the named card: the save the person asked for.
  const arrived = Boolean(waiting) && connected && cards?.liveId === waiting && cards.connected;
  useEffect(() => {
    if (!arrived) return;
    setWaiting('');
    press.current?.();
  }, [arrived]);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setWaiting(''), 20000);
    return () => clearTimeout(timer);
  }, [waiting]);

  const save = async event => {
    if (elsewhere) {
      setWaiting(target.id);
      const result = await linkToCard(target.record);
      if (!result.ok) {
        setWaiting('');
        publishNotice({ key: 'save-other-card', tone: 'error', title: `${target.name} did not take the save. ${result.message}`, source: 'save-to-card' });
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

  const settled = connected && onCard && !elsewhere;
  const loud = (connected || elsewhere) && !settled && !quiet;
  const plain = !many ? 'Save to card' : !target ? 'Put on a card' : cards.edited ? `Save to ${target.name}` : `Put on ${target.name}`;
  const words = waiting ? `Connecting ${target?.name || 'card'}…` : children || (settled ? 'On the card' : plain);
  return (
    <button type="button" className={`btn lw-save-card${loud ? ' primary' : ''}${className ? ` ${className}` : ''}`}
            data-save-state={settled ? 'on-card' : loud ? 'differs' : 'idle'} {...props} disabled={(props.disabled && !elsewhere) || Boolean(waiting)} onClick={save}>
      {CARD_DOWN}<span className="lw-save-card-words">{words}</span>
    </button>
  );
}
