import './save-to-card.css';

const CARD_DOWN = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.500v7.500M5 7.200l3 3 3-3M3 13.500h10"/></svg>;

// Save to card, in the one place it has on Layout and Patterns. Each page keeps
// its own action and its own words for a save in progress (`children`); the
// button only decides how loud it is. Quiet with no card or nothing new to send,
// green when the open work differs from what the card holds. Its width is fixed,
// so a change of words never moves the bar.
export function SaveToCardButton({ connected = false, onCard = false, quiet = false, className = '', children = null, ...props }) {
  const settled = connected && onCard;
  const loud = connected && !onCard && !quiet;
  const words = children || (settled ? 'On the card' : 'Save to card');
  return (
    <button type="button" className={`btn lw-save-card${loud ? ' primary' : ''}${className ? ` ${className}` : ''}`}
            data-save-state={settled ? 'on-card' : loud ? 'differs' : 'idle'} {...props}>
      {CARD_DOWN}<span className="lw-save-card-words">{words}</span>
    </button>
  );
}
