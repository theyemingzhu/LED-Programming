import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ELEMENT_NAMES } from '../../../data/element-names.js';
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

// Atomic number order, as in ELEMENT_NAMES. The mark is only an illustration
// of the display name. It never identifies a device or chooses a card.
const symbols = `H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar
  K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr
  Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe
  Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn
  Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og`.split(/\s+/);

function DeviceChip({ title }) {
  const base = title.split(' · ')[0].trim().replace(/ \d+$/, '');
  const symbol = symbols[ELEMENT_NAMES.indexOf(base)] || Array.from(base)[0]?.toUpperCase() || '·';
  const pair = symbol.length > 1;
  return (
    <svg className="ct-device-chip" viewBox="0 0 44 44" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path strokeWidth="2.2" d="M13 2v5m6-5v5m6-5v5m6-5v5M13 37v5m6-5v5m6-5v5m6-5v5
        M2 13h5m-5 6h5m-5 6h5m-5 6h5m30-18h5m-5 6h5m-5 6h5m-5 6h5" />
      <path fill="currentColor" fillOpacity=".12" strokeWidth="1.5"
        d="M10 6h22l6 6v22q0 4-4 4H10q-4 0-4-4V10q0-4 4-4Z" />
      <path opacity=".65" d="M10 17v14q0 3 3 3h9m-6-24h14l4 4v13m-4 5h-3l-2 2" />
      <circle cx="11" cy="11" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="32" cy="32" r="1.5" />
      <text x="22" y={pair ? 27 : 28} data-pair={pair} textAnchor="middle" fill="currentColor" stroke="none">{symbol}</text>
    </svg>
  );
}

function DeviceSummary({ row, title, project, firmware, freshness }) {
  return <>
    <div className="ct-device-head">
      <DeviceChip title={title} />
      <div className="ct-device-name">
        <strong>{title}</strong>
        <code>{row.id}</code>
      </div>
      <div className="ct-device-signal">
        <span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            {row.stale ? <path d="M8 2 1 14h14L8 2Zm0 4v3m0 2.5v.1" />
              : row.transport === 'Wi-Fi' ? <path d="M1 6a11 11 0 0 1 14 0M3.5 8.5a7 7 0 0 1 9 0M6 11a3 3 0 0 1 4 0M8 13.5h.01" />
                : <path d="M1.5 3h13v10h-13zM2 6h12" />}
          </svg>
          {row.stale ? 'Stale' : row.transport}
        </span>
        <span>{freshness}</span>
      </div>
    </div>
    {(project || row.revision != null || firmware) && <div className="ct-device-info">
      {(project || row.revision != null) && <div>
        {project && <span>Installed <b>{project}</b></span>}
        {row.revision != null && <span>Revision <b>{row.revision}</b></span>}
      </div>}
      {firmware && <div>
        {row.buildNumber && <span>Firmware build <b>{row.buildNumber}</b></span>}
        {row.bootLabel && <span>Boot <code>{row.bootLabel}</code></span>}
      </div>}
    </div>}
  </>;
}

export function ControllerRow({ row, name, menu = false, selected = false, disabled = false, keepHeight = false, onControl, children }) {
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
  const project = !row.stale && row.project !== title && row.project;
  const firmware = !row.stale && (row.buildNumber || row.bootLabel);
  const freshness = (row.stale ? 'Last reply ' : 'Checked ') + age(row.ageMs);
  const result = [owner, row.screen, row.source].filter(Boolean).join(' · ');
  const release = row.owned && !selected && <button type="button" className="btn ghost-sm" data-testid="controller-row-release"
    aria-label={'Release control of ' + title + ' · ' + row.id} disabled={pending || row.busy || disabled} onClick={changeControl}>Release</button>;
  const ownership = children || <strong>{row.stale ? 'Last known · ' : ''}{result}</strong>;
  return (
    <div ref={rowRef} role="group" aria-label={title + ' · ' + row.id} className="ct-control-row" data-testid="controller-row"
      data-card-id={row.id} data-stale={row.stale} data-owned={row.owned}>
      {menu ? <>
        <DeviceSummary row={row} title={title} project={project} firmware={firmware} freshness={freshness} />
        <div className="ct-device-owner">
          {ownership}
          {release}
          {row.localOnly && !selected && <span>This browser only</span>}
        </div>
        {row.busy && <div>Save or test in progress</div>}
      </> : <>
        <div className="ct-head">
          <strong>{title}</strong>
          {release}
          {onControl && row.rejoin && <button type="button" className="btn ghost-sm" data-testid="controller-row-take"
            aria-label={'Take control of ' + title + ' · ' + row.id} disabled={pending || row.busy || disabled}
            onClick={changeControl}>Take control</button>}
        </div>
        <div>{row.id}{row.revision != null && ' · Revision ' + row.revision}</div>
        {firmware && <div>
          {[row.buildNumber && 'Firmware build ' + row.buildNumber, row.bootLabel && 'Boot ' + row.bootLabel].filter(Boolean).join(' · ')}
        </div>}
        {project && <div>Installed · {project}</div>}
        {ownership}
        <div>{row.stale ? 'Stale' : row.transport} · {freshness}
          {row.localOnly && !selected ? ' · This browser only' : ''}{row.busy ? ' · Save or test in progress' : ''}</div>
      </>}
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
