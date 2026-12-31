import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  controllerLink, controllerListVersion, controllerRows, releaseCardControl, subscribeCardControllers,
} from '../../lib/cardController.js';
import { orderedPlaceControllers } from '../../lib/placeController.js';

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

function duration(ms, round) {
  if (ms < 1000) return 'under 1s';
  const seconds = round(ms / 1000);
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
}

function BeforeFirstStatus({ counts }) {
  if (!counts) return null;
  return (
    <div data-testid="before-first-status">
      Before first reading
      {counts.notFound > 0 && ' · ' + counts.notFound + (counts.notFound === 1 ? ' failed lookup' : ' failed lookups')}
      {counts.wrongCard > 0 && ' · ID mismatch × ' + counts.wrongCard}
      {counts.wifiPending > 0 && ' · Wi-Fi pending × ' + counts.wifiPending}
    </div>
  );
}

function StatusSamples({ readings }) {
  if (!readings) return null;
  const { count, spanMs, longestMs, missed, bootChanges, reconnects, output } = readings;
  return (
    <div data-testid="status-samples">
      This tab · {count} status {count === 1 ? 'reading' : 'readings in ' + duration(spanMs, Math.floor)}
      {count > 1 && ' · Longest gap ' + duration(longestMs, Math.ceil)}
      {missed > 0 && ' · ' + missed + (missed === 1 ? ' missed lookup' : ' missed lookups')}
      {reconnects > 0 && ' · ' + reconnects + (reconnects === 1 ? ' reconnect' : ' reconnects')}
      {bootChanges > 0 && ' · ' + bootChanges + (bootChanges === 1 ? ' boot change' : ' boot changes')}
      {output && <div data-testid="output-samples">
        Last output sample · {output.lastFps != null ? output.lastFps + ' fps' : 'No current reading'}
        {output.source && ' · ' + output.source}
        <div>{output.count} {output.count === 1 ? 'sample' : 'samples'} · {output.zero} at zero fps</div>
        {output.maxLoopUs != null && 'Longest loop ' + output.maxLoopUs / 1000 + ' ms'}
        {output.maxShowUs != null && (output.maxLoopUs != null ? ' · ' : '') + 'Longest show ' + output.maxShowUs / 1000 + ' ms'}
      </div>}
    </div>
  );
}

export function ControllerRow({ row, name, selected = false, disabled = false, keepHeight = false, onControl, children }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const rowRef = useRef(null);
  // The menu is anchored at the bottom. Keep space for Release and the
  // wrapped owner label until it closes, even if this lease expires first.
  useLayoutEffect(() => {
    const node = rowRef.current;
    if (keepHeight && row?.owned && node) {
      node.style.minHeight = `${node.getBoundingClientRect().height}px`;
    }
  }, [keepHeight, row?.owned, row?.label, row?.screen, row?.source, row?.project, name]);
  if (!row) return children || null;
  const owner = row.owned ? 'This window · ' + row.label : row.label || (row.busy ? 'Busy' : 'No one has control');
  const changeControl = async () => {
    setPending(true);
    setMessage('');
    try {
      if (onControl) return await onControl();
      const result = await releaseCardControl(controllerLink(row.id), { generation: row.generation });
      if (!result.ok) setMessage(result.message);
    } finally { setPending(false); }
  };
  const title = name || row.name || row.project || 'Card';
  const result = [owner, row.screen, row.source].filter(Boolean).join(' · ');
  return (
    <div ref={rowRef} role="group" aria-label={title + ' · ' + row.id} className="ct-control-row" data-testid="controller-row"
      data-card-id={row.id} data-stale={row.stale} data-owned={row.owned}>
      <div className="ct-head">
        <strong>{title}</strong>
        {row.owned && !selected && <button type="button" className="btn ghost-sm" data-testid="controller-row-release"
          aria-label={'Release control of ' + title + ' · ' + row.id} disabled={pending || row.busy || disabled} onClick={changeControl}>Release</button>}
        {onControl && row.rejoin && <button type="button" className="btn ghost-sm" data-testid="controller-row-take"
          aria-label={'Take control of ' + title + ' · ' + row.id} disabled={pending || row.busy || disabled}
          onClick={changeControl}>Take control</button>}
      </div>
      <div>{row.id}{row.revision != null && ' · Revision ' + row.revision}</div>
      {!row.stale && (row.bootLabel || row.buildNumber) && <div>
        {[row.buildNumber && 'Firmware build ' + row.buildNumber, row.bootLabel && 'Boot ' + row.bootLabel].filter(Boolean).join(' · ')}
      </div>}
      {row.project && !row.stale && row.project !== title && <div>Installed · {row.project}</div>}
      {children || <strong>{row.stale ? 'Last known · ' : ''}{result}</strong>}
      <div>{row.stale ? 'Stale · Last reply ' : row.transport + ' · Checked '}{age(row.ageMs)}
        {row.localOnly && !selected ? ' · This browser only' : ''}{row.busy ? ' · Save or test in progress' : ''}</div>
      <BeforeFirstStatus counts={row.readings?.beforeFirst} />
      {onControl && <StatusSamples readings={row.readings} />}
      {message && <div role="status">{message}</div>}
    </div>
  );
}

// The owner may have no Studio editor. The room dialog also covers the
// bottom bar, so keep the same cards and release actions reachable here.
export function PlaceControllers({ pieces, cards, disabled, onControl, required }) {
  const [open, setOpen] = useState(false);
  const rows = useControllerRows(open);
  useEffect(() => { if (required) setOpen(true); }, [required]);
  if (!pieces?.some(piece => piece.reachable)) return null;
  const selected = orderedPlaceControllers(pieces, rows);
  return (
    <details open={open} className="ct-place-controllers" data-testid="place-controllers" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Who has control?</summary>
      {open && (selected.length ? (
        <div className="ct-place-rows">
          {selected.map(({ piece, row, duplicate }) => (
            <ControllerRow key={row.id} row={row} disabled={disabled || (duplicate && !row.owned)}
              onControl={() => onControl(piece, row)} name={piece.name || cards?.find(card => card.cardId === row.id)?.name} />
          ))}
        </div>
      ) : <div>No cards verified.</div>)}
    </details>
  );
}
