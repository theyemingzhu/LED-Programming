import './canvas-polish.css';
import { tip } from '../../../lib/shortcuts.js';

// The tools a viewer reaches with V, H and Z. Icons only, small, like the rest
// of the toolbar; the title names the key and the pressed state shows the tool.
const ICONS = {
  select: <path d="M4 2.500v10l2.600-2.500 1.900 3.900 1.700-.8-1.900-3.800H12z"/>,
  hand: <path d="M5.500 8.500V4.200a1 1 0 0 1 2 0V7M7.500 7V3a1 1 0 0 1 2 0v4M9.500 7V3.800a1 1 0 0 1 2 0V8M11.500 6.200a1 1 0 0 1 2 0V10a4.500 4.500 0 0 1-4.500 4.500h-.700a4 4 0 0 1-2.800-1.200L2.800 10.400a1 1 0 0 1 1.400-1.400l1.300 1.300"/>,
  zoom: <path d="M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM10.300 10.300 14 14M5 7h4M7 5v4"/>,
};

const TOOLS = [
  { id: 'select', label: 'Selection', register: 'tool-select', note: '' },
  { id: 'hand', label: 'Hand', register: 'tool-hand', note: ' Double-click fits everything.' },
  { id: 'zoom', label: 'Zoom', register: 'tool-zoom', note: ' Alt-click zooms out.' },
];

export function CanvasToolButtons({ tool, onTool, onFitAll }) {
  return (
    <div className="tb-group la-tool-group" role="group" aria-label="Tools">
      {TOOLS.map(item => (
        <button key={item.id} type="button"
                className={`tb-btn icon${tool === item.id ? ' active' : ''}`}
                data-testid={`layout-tool-${item.id}`}
                aria-pressed={tool === item.id}
                aria-label={item.label}
                title={`${tip(item.register, item.label)}.${item.note}`.replace(/\.$/, '')}
                onClick={() => onTool(item.id)}
                onDoubleClick={item.id === 'hand' ? onFitAll : undefined}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
               strokeWidth="1.300" strokeLinecap="round" strokeLinejoin="round">{ICONS[item.id]}</svg>
        </button>
      ))}
    </div>
  );
}
