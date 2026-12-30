import { DockBarTools, DockTitle, useDockFold, useDockRest } from './dock/PanelDock.jsx';
import { AdjustRows } from './AdjustRows.jsx';

// The Adjust panel (it was called Motion, and keeps that id in saved panel arrangements): the settings of what the
// selected rows play, or of a swatch clicked while nothing is selected. The rows are AdjustRows.jsx, the same as on
// the Patterns page.
const COLLAPSED_KEY = 'lw_layout_motion_panel_collapsed';
const chevron = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>;

export function MotionPanel({ adjust }) {
  const [collapsed, setCollapsed, barDouble] = useDockFold(COLLAPSED_KEY);
  useDockRest(!adjust.refs?.length && !adjust.focusId);
  const fold = collapsed ? 'Open the Adjust panel' : 'Fold the Adjust panel away';
  return (
    <section className={`ptn motion${collapsed ? ' is-collapsed' : ''}`} data-testid="motion-panel" aria-label="Adjust">
      <div className="pnl-bar" data-testid="motion-titlebar" title="Double-click to fold or unfold" onDoubleClick={barDouble}>
        <button type="button" className="pnl-fold" data-testid="motion-fold" aria-expanded={!collapsed} aria-controls="motion-body"
                aria-label={fold} title={fold} onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{chevron}</button>
        <DockTitle title="Adjust"/>
        <DockBarTools/>
      </div>
      {!collapsed && (
        <div className="ptn-body motion-body" id="motion-body">
          <AdjustRows {...adjust} nameTestId="motion-target" emptyTestId="motion-empty"/>
        </div>
      )}
    </section>
  );
}
