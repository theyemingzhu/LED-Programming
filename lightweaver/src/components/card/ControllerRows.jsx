import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  controllerLink, controllerListVersion, controllerRows, releaseCardControl, subscribeCardControllers,
} from '../../lib/cardController.js';

// An open list ages what Studio already knows. No card is polled here.
export function useControllerRows(open) {
  const version = () => open ? controllerListVersion() : 0;
  useSyncExternalStore(subscribeCardControllers, version, version);
  const [, update] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);
  return open ? controllerRows() : [];
}

function age(ms) {
  if (ms < 2000) return 'just now';
  if (ms < 60000) return Math.floor(ms / 1000) + 's ago';
  return Math.floor(ms / 60000) + ' min ago';
}

export function ControllerRow({ row, name, selected = false, disabled = false, children }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  if (!row) return children || null;
  const owner = row.owned ? 'This window · ' + row.label : row.label || (row.busy ? 'Busy' : 'No one has control');
  const release = async () => {
    setPending(true);
    setMessage('');
    try {
      const result = await releaseCardControl(controllerLink(row.id), { generation: row.generation });
      if (!result.ok) setMessage(result.message);
    } finally { setPending(false); }
  };
  const title = name || row.name || row.project || 'Card';
  const result = [owner, row.screen, row.source].filter(Boolean).join(' · ');
  return (
    <div role="group" aria-label={title + ' · ' + row.id} className="ct-control-row" data-testid="controller-row"
      data-card-id={row.id} data-stale={row.stale} data-owned={row.owned}>
      <div className="ct-head">
        <strong>{title}</strong>
        {row.owned && !selected && <button type="button" className="btn ghost-sm" data-testid="controller-row-release"
          aria-label={'Release control of ' + title + ' · ' + row.id} disabled={pending || row.busy || disabled} onClick={release}>Release</button>}
      </div>
      <div>{row.id}{row.revision != null && ' · Revision ' + row.revision}</div>
      {row.project && !row.stale && row.project !== title && <div>Installed · {row.project}</div>}
      {children || <strong>{row.stale ? 'Last known · ' : ''}{result}</strong>}
      <div>{row.stale ? 'Stale · Last reply ' : row.transport + ' · Checked '}{age(row.ageMs)}
        {row.localOnly && !selected ? ' · This browser only' : ''}{row.busy ? ' · Save or test in progress' : ''}</div>
      {message && <div role="status">{message}</div>}
    </div>
  );
}

// The owner may have no Studio editor. The room dialog also covers the
// bottom bar, so keep the same cards and release actions reachable here.
export function PlaceControllers({ pieces, cards, disabled }) {
  const [open, setOpen] = useState(false);
  const rows = useControllerRows(open);
  const verified = pieces?.filter(piece => piece.reachable);
  if (!verified?.length) return null;
  const selected = rows.filter(row => verified.some(piece => piece.cardId === row.id));
  return (
    <details className="ct-place-controllers" data-testid="place-controllers" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Who has control?</summary>
      {open && (selected.length ? (
        <div className="ct-place-rows">
          {selected.map(row => (
            <ControllerRow key={row.id} row={row} disabled={disabled}
              name={verified.find(piece => piece.cardId === row.id)?.name || cards?.find(card => card.cardId === row.id)?.name} />
          ))}
        </div>
      ) : <div>No cards verified.</div>)}
    </details>
  );
}
