import { DockBarTools, DockTitle, useDockFold } from './dock/PanelDock.jsx';
import { EmptyHint } from './EmptyHint.jsx';
import { FlowRow } from './FlowRow.jsx';
import { FeelRow } from './FeelRow.jsx';
import { SoundRow } from './SoundRow.jsx';

// The Motion panel: how the selected layer's light moves and answers the room. It sits beside Swatches, like
// Illustrator's Appearance panel beside Swatches, so a pattern and its movement can be seen together.
//   Flow  : the one selected layer that can take a Flow (lib/groupings.js layerCanFlow), else nothing.
//   Feel  : a slow movement over the swatch; every layer using the swatch follows.
//   Sound : how the swatch answers the room; Listen and Test sound feed the preview.
// `swatch` is what Feel and Sound edit (editingSwatchOf in PatternPanel.jsx); the rows act as they did inside Swatches.
const COLLAPSED_KEY = 'lw_layout_motion_panel_collapsed';
const chevron = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>;

export function MotionPanel({ groupingId, update, flowLayer = null, swatch = null, onEditSwatch = null, onSelectLayer = null }) {
  const [collapsed, setCollapsed, barDouble] = useDockFold(COLLAPSED_KEY);
  const hasRows = Boolean(flowLayer || swatch);
  return (
    <section className={`ptn motion${collapsed ? ' is-collapsed' : ''}`} data-testid="motion-panel" aria-label="Motion">
      <div className="pnl-bar" data-testid="motion-titlebar" title="Double-click to fold or unfold" onDoubleClick={barDouble}>
        <button type="button" className="pnl-fold" data-testid="motion-fold" aria-expanded={!collapsed} aria-controls="motion-body"
                aria-label={collapsed ? 'Open the Motion panel' : 'Fold the Motion panel away'} title={collapsed ? 'Open the Motion panel' : 'Fold the Motion panel away'}
                onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{chevron}</button>
        <DockTitle title="Motion"/>
        <DockBarTools/>
      </div>
      {!collapsed && (
        <div className="ptn-body motion-body" id="motion-body">
          {flowLayer && <FlowRow layer={flowLayer} groupingId={groupingId} update={update}/>}
          {swatch && <FeelRow swatch={swatch} update={update}/>}
          {swatch && <SoundRow swatch={swatch} update={update} onOpenOptions={onEditSwatch}/>}
          {!hasRows && <EmptyHint className="motion-empty" testId="motion-empty"
                                  action={onSelectLayer ? { label: 'Select a layer', testId: 'motion-select-layer', onClick: onSelectLayer } : null}>Select a layer or a swatch to set how it moves.</EmptyHint>}
          {/* The foot names the swatch; with nothing chosen it would be an empty band, so it waits. */}
          {swatch && (
            <div className="ptn-foot motion-foot" role="toolbar" aria-label="Motion tools" data-testid="motion-foot">
              <span className="ptn-target" data-testid="motion-target" title={swatch.label}>{swatch.label}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
