import { useEffect, useRef, useState } from 'react';
import { BackChevron } from '../components/ui/BackChevron.jsx';

// The aggregate row has no pattern when the sections differ, even by tuning.
export function SectionPatternName({ row, all }) {
  const shared = all?.patternId && row.id !== all.id && row.patternId === all.patternId;
  return <span className={shared ? 'sr-only' : 'pm-section-pattern-name'}
    data-testid={`section-pattern-${row.id}`}>{row.lookLabel || 'Choose pattern'}</span>;
}

// Keep all buttons tabbable. Arrow keys browse without applying a filter.
export function focusCategory(event) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const buttons = event.currentTarget.children;
  const index = Array.prototype.indexOf.call(buttons, event.target);
  if (index < 0) return;
  const last = buttons.length - 1;
  const next = { Home: 0, End: last, ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(last, index + 1) }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  buttons[next].focus();
}

export function compactBankContext({ connected, held, label, all, origin, invalid }) {
  return !connected && !held && label === 'Previewing in Studio' && all && !origin && !invalid;
}

export function PatternCategories({ categories, selected, onSelect }) {
  const list = useRef(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  useEffect(() => {
    const node = list.current;
    const measure = () => {
      const start = node.scrollLeft < 1;
      const end = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
      setEdges(old => old.start === start && old.end === end ? old : { start, end });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    node.addEventListener('scroll', measure);
    return () => {
      node.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, []);
  const step = direction => list.current.scrollBy({ left: direction * list.current.clientWidth * 0.75 });
  const activeLabel = selected !== 'all' && categories.find(c => c.id === selected)?.label;
  const overflow = !edges.start || !edges.end;
  return <div className="pt-tools pm-categories" role="group" aria-label="Pattern categories">
    {overflow && <button type="button" className="pl-icon-btn" aria-label="Previous pattern categories"
      disabled={edges.start} onClick={() => step(-1)}><BackChevron /></button>}
    <div className="chips" ref={list} onKeyDown={focusCategory} data-filtered={activeLabel ? true : undefined} data-more-left={!edges.start || undefined} data-more-right={!edges.end || undefined}>
      {categories.map(c => <button key={c.id} type="button" className={selected === c.id ? 'chip on' : 'chip'}
        aria-keyshortcuts="ArrowLeft ArrowRight Home End" title={c.id === 'all' && activeLabel
          ? `Clear the ${activeLabel} category filter` : 'Use the arrow keys to browse. Enter selects a category.'}
        onClick={event => {
          if (c.id === 'all') list.current.scrollLeft = 0;
          else if (overflow) event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          onSelect(c.id);
        }} aria-pressed={selected === c.id}>{c.label}</button>)}
    </div>
    {overflow && <button type="button" className="pl-icon-btn is-next" aria-label="More pattern categories"
      disabled={edges.end} onClick={() => step(1)}><BackChevron /></button>}
    <span className="pm-category-hint" aria-hidden="true">Arrow keys to browse · Enter to select</span>
  </div>;
}
