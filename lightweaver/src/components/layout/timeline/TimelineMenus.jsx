import { useEffect, useLayoutEffect, useRef } from 'react';
import { handleMenuKey } from '../../../lib/menuNav.js';
import { JoinIcon } from './JoinIcons.jsx';

// A small popup menu at a point (or under a button). Closes on Escape, on an outside press, and after a choice.
export function PopMenu({ at, label, onClose, children, testId, className = '' }) {
  const ref = useRef(null);
  const typeAhead = useRef({});
  // Escape and a choice hand focus back to whatever had it when the menu opened.
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useEffect(() => () => {
    const back = opener.current;
    window.requestAnimationFrame(() => { if (back?.isConnected && (!document.activeElement || document.activeElement === document.body)) back.focus(); });
  }, []);
  useEffect(() => {
    const away = event => { if (!ref.current?.contains(event.target)) onClose(); };
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    ref.current?.querySelector('button:not([disabled])')?.focus();
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [onClose]);
  // Keep the whole menu on screen, whatever its height.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    if (box.bottom > window.innerHeight - 4) node.style.top = `${Math.max(4, window.innerHeight - 4 - box.height)}px`;
  });
  const left = Math.max(4, Math.min(at.x, window.innerWidth - 200));
  const top = Math.max(4, Math.min(at.y, window.innerHeight - 240));
  return (
    <div ref={ref} className={`tl-menu${className ? ` ${className}` : ''}`} role="menu" aria-label={label} data-testid={testId} style={{ left, top }}
         onKeyDown={event => { handleMenuKey(event, ref.current, typeAhead.current); }}>
      {children}
    </div>
  );
}

export const MenuItem = ({ children, onClick, disabled, checked, testId }) => (
  <button type="button" role={checked === undefined ? 'menuitem' : 'menuitemradio'} className="tl-menu-item" disabled={disabled} data-testid={testId}
          aria-checked={checked === undefined ? undefined : checked} onClick={onClick}>{children}</button>
);
export const MenuHead = ({ children }) => <div className="tl-menu-head" role="presentation">{children}</div>;
export const MenuRule = () => <div className="tl-menu-rule" role="separator"/>;

/** The plus menu: what a Moment can be made from. */
export function AddMenu({ at, library, onAdd, onClose }) {
  const group = (title, kind, items) => items.length > 0 && <>
    <MenuHead>{title}</MenuHead>
    {items.map(item => {
      const key = item.columnId ? `${item.id}-${item.columnId}` : item.id;
      return <MenuItem key={`${kind}-${key}`} testId={`timeline-add-${kind}-${key}`} onClick={() => { onAdd({ kind, id: item.id, ...(item.columnId ? { columnId: item.columnId } : {}) }); onClose(); }}>{item.name}</MenuItem>;
    })}
  </>;
  return (
    <PopMenu at={at} label="Add a Moment" onClose={onClose} testId="timeline-add-menu">
      {group('Comps', 'comp', library.comps)}
      {group('Saved looks', 'look', library.looks)}
      {group('Recordings', 'recording', library.recordings)}
      {group('Looks', 'pattern', library.patterns)}
    </PopMenu>
  );
}

/** A Moment's menu: Rename, Duplicate, Split here, Vary (comps), Fade, Tune, Remove. */
const WIPE_DIRECTIONS = [['forward', 'Forward'], ['back', 'Backward'], ['out', 'From the middle'], ['in', 'From the ends']];

// Wipe's four directions, shown under Wipe while it is the chosen kind.
function WipeDirections({ dir, onPick, idPrefix }) {
  return WIPE_DIRECTIONS.map(([value, label]) => (
    <MenuItem key={value} testId={`${idPrefix}-dir-${value}`} checked={(dir || 'forward') === value} onClick={() => onPick(value)}>{label}</MenuItem>
  ));
}

export function MomentMenu({ at, name, fadeKind, fadeDir, canSplit, canVary, onChoose, onClose }) {
  const go = (action, value) => () => { onClose(); onChoose(action, value); };
  // Choosing Wipe keeps the menu open so its direction can be chosen next.
  const stay = (action, value) => () => onChoose(action, value);
  return (
    <PopMenu at={at} label={`${name} actions`} onClose={onClose} testId="timeline-moment-menu">
      <MenuItem testId="timeline-menu-rename" onClick={go('rename')}>Rename</MenuItem>
      <MenuItem testId="timeline-menu-duplicate" onClick={go('duplicate')}>Duplicate</MenuItem>
      <MenuItem testId="timeline-menu-split" disabled={!canSplit} onClick={go('split')}>Split here</MenuItem>
      {canVary && <MenuItem testId="timeline-menu-vary" onClick={go('vary')}>Vary this Moment</MenuItem>}
      <MenuRule/>
      <MenuHead>Fade</MenuHead>
      <MenuItem testId="timeline-menu-fade-blend" checked={fadeKind === 'blend'} onClick={go('fade', 'blend')}>Blend</MenuItem>
      <MenuItem testId="timeline-menu-fade-wipe" checked={fadeKind === 'wipe'} onClick={stay('fade', 'wipe')}>Wipe</MenuItem>
      {fadeKind === 'wipe' && <WipeDirections dir={fadeDir} idPrefix="timeline-menu-fade-wipe" onPick={value => { onClose(); onChoose('fadeDir', value); }}/>}
      <MenuItem testId="timeline-menu-fade-dissolve" checked={fadeKind === 'dissolve'} onClick={go('fade', 'dissolve')}>Dissolve</MenuItem>
      <MenuItem testId="timeline-menu-fade-dark" checked={fadeKind === 'dark'} onClick={go('fade', 'dark')}>Through dark</MenuItem>
      <MenuItem testId="timeline-menu-fade-cut" checked={fadeKind === 'cut'} onClick={go('fade', 'cut')}>Cut</MenuItem>
      <MenuRule/>
      <MenuItem testId="timeline-menu-tune" onClick={go('tune')}>Tune</MenuItem>
      <MenuItem testId="timeline-menu-remove" onClick={go('remove')}>Remove</MenuItem>
    </PopMenu>
  );
}


const JOIN_KINDS = [['blend', 'Blend'], ['wipe', 'Wipe'], ['dissolve', 'Dissolve'], ['dark', 'Through dark'], ['cut', 'Cut']];
const WIPE_ORDER = ['forward', 'back', 'out', 'in'];
const WIPE_NAMES = { forward: 'forward', back: 'backward', out: 'from the middle', in: 'from the ends' };

/** A join's choices: icon buttons only, the names are tooltips. Wipe is one button; pressed again it turns to its next direction. */
export function JoinPopover({ at, name, kind, dir, onChoose, onClose }) {
  const current = dir || 'forward';
  const press = value => {
    if (value === 'wipe' && kind === 'wipe') onChoose({ kind: 'wipe', dir: WIPE_ORDER[(WIPE_ORDER.indexOf(current) + 1) % WIPE_ORDER.length] });
    else onChoose({ kind: value, ...(value === 'wipe' ? { dir: current } : {}) });
  };
  const left = Math.max(4, at.x - 4);
  return (
    <PopMenu at={{ x: left, y: Math.max(4, at.y - 8 - 34) }} label={`Join into ${name}`} onClose={onClose} testId="timeline-join-menu" className="tl-join-pop">
      {JOIN_KINDS.map(([value, label]) => {
        const text = value === 'wipe' ? `Wipe, ${WIPE_NAMES[current]}${kind === 'wipe' ? '. Press again to turn it.' : ''}` : label;
        return (
          <button key={value} type="button" role="menuitemradio" aria-checked={kind === value} className="tl-join-pick" title={text} aria-label={text}
                  data-testid={`timeline-join-kind-${value}`} onClick={() => press(value)}>
            <JoinIcon kind={value} dir={value === 'wipe' ? current : undefined}/>
          </button>
        );
      })}
    </PopMenu>
  );
}

/** A layer change's menu: how its swatch takes over, Blend, Wipe (with a direction) or Dissolve. */
export function ChangeMenu({ at, name, kind, dir, onChoose, onClose }) {
  return (
    <PopMenu at={at} label={`${name} change options`} onClose={onClose} testId="timeline-change-menu">
      <MenuHead>Takes over as</MenuHead>
      <MenuItem testId="timeline-change-mix-blend" checked={kind === 'blend'} onClick={() => { onClose(); onChoose({ kind: 'blend' }); }}>Blend</MenuItem>
      <MenuItem testId="timeline-change-mix-wipe" checked={kind === 'wipe'} onClick={() => onChoose({ kind: 'wipe', dir })}>Wipe</MenuItem>
      {kind === 'wipe' && <WipeDirections dir={dir} idPrefix="timeline-change-mix-wipe" onPick={value => { onClose(); onChoose({ kind: 'wipe', dir: value }); }}/>}
      <MenuItem testId="timeline-change-mix-dissolve" checked={kind === 'dissolve'} onClick={() => { onClose(); onChoose({ kind: 'dissolve' }); }}>Dissolve</MenuItem>
    </PopMenu>
  );
}

import { PLAYLIST_TUNING_LIMITS, normalizePlaylistTuning } from '../../../lib/cardPlaylist.js';

/** Speed, hue and brightness for one Moment: the same three the Playlist's Tune offers. */
export function TunePopover({ at, name, tuning, onChange, onClose }) {
  const limits = PLAYLIST_TUNING_LIMITS;
  const value = normalizePlaylistTuning({ speed: 1, hueShift: 0, brightness: 1, ...(tuning || {}) }) || { speed: 1, hueShift: 0, brightness: 1 };
  return (
    <PopMenu at={at} label={`Tune ${name}`} onClose={onClose} testId="timeline-tune">
      <div className="tl-tune">
        <label><span>Speed</span>
          <input type="range" min={Math.log2(limits.speedMin)} max={Math.log2(limits.speedMax)} step="0.05" value={Math.log2(value.speed)}
                 aria-label={`Speed for ${name}`} onChange={event => onChange({ speed: 2 ** Number(event.target.value) })}/>
          <output>{value.speed.toFixed(2)}x</output></label>
        <label><span>Hue</span>
          <input type="range" min={limits.hueMin} max={limits.hueMax} step="5" value={value.hueShift}
                 aria-label={`Hue for ${name}`} onChange={event => onChange({ hueShift: Number(event.target.value) })}/>
          <output>{value.hueShift}&deg;</output></label>
        <label><span>Brightness</span>
          <input type="range" min={limits.brightnessMin * 100} max={limits.brightnessMax * 100} step="1" value={Math.round(value.brightness * 100)}
                 aria-label={`Brightness for ${name}`} onChange={event => onChange({ brightness: Number(event.target.value) / 100 })}/>
          <output>{Math.round(value.brightness * 100)}%</output></label>
        <p className="tl-note" data-testid="timeline-tune-note">Shows on the card, not in this preview.</p>
        <button type="button" role="menuitem" className="tl-menu-item" disabled={!tuning} onClick={() => onChange(null)}>Reset</button>
      </div>
    </PopMenu>
  );
}

/** Asks before "Vary this Moment" replaces the layer changes a Moment already has. */
export function VaryConfirm({ at, name, count, onReplace, onClose }) {
  return (
    <PopMenu at={at} label={`Vary ${name}`} onClose={onClose} testId="timeline-vary-confirm">
      <p className="tl-note">Replace the {count} layer {count === 1 ? 'change' : 'changes'} in {name}?</p>
      <MenuItem testId="timeline-vary-replace" onClick={() => { onReplace(); onClose(); }}>Replace</MenuItem>
      <MenuItem testId="timeline-vary-cancel" onClick={onClose}>Cancel</MenuItem>
    </PopMenu>
  );
}
