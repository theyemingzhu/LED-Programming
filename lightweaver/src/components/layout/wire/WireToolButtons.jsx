import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { useProject } from '../../../state/ProjectContext.jsx';
import { getCardLinkState, subscribeCardLink } from '../../../lib/cardLink.js';
import { StripColorOrderCheck } from './StripColorOrderCheck.jsx';
import { InstallerWiringSheetButton } from './InstallerWiringSheet.jsx';
import { setWirePref, useWirePrefs, useWireTestOn, wireTestHandle } from './wireToolsStore.js';
import './wire-tools.css';

// The left strip in Wiring: a toolkit, icons only, each titled with its own name.
// Tools stay chosen until another is; the switches and the two menus act at once.
const GROUPS = [
  ['select', 'wire', 'reverse', 'scissors', 'join'],
  ['find', 'test'],
  ['behind', 'colour', 'export'],
];
const TOOLS = {
  select: { label: 'Select', icon: 'select', tool: true },
  wire: { label: 'Wire', icon: 'wireTool', tool: true },
  reverse: { label: 'Reverse', icon: 'reverseEnds', tool: true },
  scissors: { label: 'Cut', icon: 'scissors', tool: true },
  join: { label: 'Join', icon: 'joinStrips', tool: true },
  find: { label: 'Find on the wall', icon: 'findWall', tool: true },
  test: { label: 'Test lights', icon: 'testDots' },
  behind: { label: 'From behind', icon: 'fromBehind' },
  colour: { label: 'Colour order', icon: 'colourOrder' },
  export: { label: 'Export', icon: 'exportOut' },
};

function useAway(open, close, rootRef) {
  useEffect(() => {
    if (!open) return undefined;
    const away = event => { if (!rootRef.current?.contains(event.target)) close(); };
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [open, close, rootRef]);
}

export function WireToolButtons({ tool, onTool, onOpenSpecs, cardHost }) {
  const { fromBehind } = useWirePrefs();
  const testOn = useWireTestOn();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const { standaloneController, setStandaloneController } = useProject();
  const [open, setOpen] = useState(null); // 'colour' | 'export'
  const rootRef = useRef(null);
  useAway(Boolean(open), () => setOpen(null), rootRef);

  const press = (id, item) => {
    if (item.tool) { onTool(id); return; }
    if (id === 'test') wireTestHandle()?.toggle?.();
    else if (id === 'behind') setWirePref('fromBehind', !fromBehind);
    else setOpen(current => (current === id ? null : id));
  };
  const pressed = (id, item) => (item.tool ? tool === id : id === 'test' ? testOn : id === 'behind' ? fromBehind : open === id);

  return (
    <div className="tb-group la-tool-group wt-tools" role="group" aria-label="Wiring tools" ref={rootRef}>
      {GROUPS.map((ids, index) => (
        <span key={ids[0]} className="wt-group">
          {index > 0 && <span className="la-tool-strip-sep" role="separator" aria-orientation="horizontal"/>}
          {ids.map(id => {
            const item = TOOLS[id];
            const menu = id === 'colour' || id === 'export';
            return (
              <span key={id} className="wt-slot">
                <button type="button" className={`tb-btn icon${pressed(id, item) ? ' active' : ''}`}
                        data-testid={`wire-tool-${id}`} aria-pressed={pressed(id, item)} aria-label={item.label} title={item.label} data-tooltip={item.label}
                        aria-haspopup={menu ? 'menu' : undefined} aria-expanded={menu ? open === id : undefined}
                        onClick={() => press(id, item)}>
                  <LwIcon name={item.icon}/>
                </button>
                {id === 'colour' && open === 'colour' && (
                  <div className="la-tool-popout wt-pop" role="dialog" aria-label="Colour order" data-testid="wire-colour-pop">
                    <StripColorOrderCheck quick cardHost={cardHost} cardLink={cardLink} controller={standaloneController} setController={setStandaloneController}/>
                  </div>
                )}
                {id === 'export' && open === 'export' && (
                  <div className="la-tool-popout wt-pop wt-menu" role="menu" aria-label="Export" data-testid="wire-export-menu">
                    <button type="button" role="menuitem" className="btn" data-testid="wire-export-build" title="Build sheet" data-tooltip="Build sheet" onClick={() => { setOpen(null); onOpenSpecs?.(); }}>Build sheet</button>
                    <button type="button" role="menuitem" className="btn" data-testid="wire-export-installer" title="Installer sheet" data-tooltip="Installer sheet"
                            onClick={() => { setOpen(null); rootRef.current?.querySelector('[data-testid="installer-wiring-sheet-trigger"]')?.click(); }}>Installer sheet</button>
                    <button type="button" role="menuitem" className="btn" data-testid="wire-export-map" title="LED map" data-tooltip="LED map" onClick={() => { setOpen(null); onOpenSpecs?.(); }}>LED map</button>
                  </div>
                )}
              </span>
            );
          })}
        </span>
      ))}
      {/* The sheet's own button stays mounted (hidden) so its dialog outlives the menu. */}
      <span hidden><InstallerWiringSheetButton/></span>
    </div>
  );
}
