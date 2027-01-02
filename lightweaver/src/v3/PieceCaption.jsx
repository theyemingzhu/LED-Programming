import { BackChevron } from '../components/ui/BackChevron.jsx';

const VIEW_KEY = 'lw_pattern_stage_v1';
export const readStageView = () => {
  try { return localStorage.getItem(VIEW_KEY) === 'lights' ? 'lights' : 'wood'; } catch { return 'wood'; }
};
export const writeStageView = view => {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* keep it for this page */ }
  return view;
};

const LIGHTS_ICON = <svg viewBox="0 0 16 16" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6, 7].map(i => (
  <circle key={i} cx={8 + 5.4 * Math.cos(i * Math.PI / 4)} cy={8 + 5.4 * Math.sin(i * Math.PI / 4)} r="1.1" />))}</svg>;

// Keep the selection in the toolbar's accessible context even when its
// visible title is already under the artwork. Strip mode has no caption.
export function PreviewMeta({ target, selection, caption, shift, connected }) {
  const repeated = !shift && selection && selection === caption;
  return <div className="pm-preview-meta" data-testid="pattern-preview-meta" title={shift || [target, selection].filter(Boolean).join(' · ')}>
    {repeated && <span className="pm-preview-label" aria-hidden="true">{connected ? 'Preview' : 'Studio preview'}</span>}
    <span className={repeated ? 'sr-only' : 't'}>{shift ? 'Shift colors' : 'Studio preview'}</span>
    <span className={repeated ? 'sr-only' : 'm'}>{shift || selection}</span>
  </div>;
}

// Under the large picture: what is playing, the pattern before and after it, and
// whether the piece is shown in wood or as its single lights.
export function PieceCaption({ name, text, view, onView, onStep, before = null }) {
  const lights = view === 'lights';
  return <div className="pl-caption" data-testid="pattern-caption">
    <div className="pl-caption-words" aria-live="polite"><h2>{name}</h2>{text && <p title={text}>{text}</p>}</div>
    {before}
    <button type="button" className={`pl-icon-btn${lights ? ' on' : ''}`} aria-pressed={lights} title="Show single lights" aria-label="Show single lights"
      data-testid="pattern-stage-lights" onClick={() => onView(lights ? 'wood' : 'lights')}>{LIGHTS_ICON}</button>
    {onStep && <>
      <button type="button" className="pl-icon-btn" title="Previous pattern" aria-label="Previous pattern" onClick={() => onStep(-1)}><BackChevron /></button>
      <button type="button" className="pl-icon-btn is-next" title="Next pattern" aria-label="Next pattern" onClick={() => onStep(1)}><BackChevron /></button>
    </>}
  </div>;
}
