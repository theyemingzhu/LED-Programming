import { useEffect, useRef, useState } from 'react';
import { BackChevron } from '../components/ui/BackChevron.jsx';

// The aggregate row has no pattern when the sections differ, even by tuning.
export function SectionPatternName({ row, all }) {
  const shared = all?.patternId && row.id !== all.id && row.patternId === all.patternId;
  return <span className={shared ? 'sr-only' : 'pm-section-pattern-name'}
    data-testid={`section-pattern-${row.id}`}>{row.lookLabel || 'Choose pattern'}</span>;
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
  const overflow = !edges.start || !edges.end;
  return <div className="pt-tools pm-categories" role="group" aria-label="Pattern categories">
    {overflow && <button type="button" className="pl-icon-btn" aria-label="Previous pattern categories"
      disabled={edges.start} onClick={() => step(-1)}><BackChevron /></button>}
    <div className="chips" ref={list}>
      {categories.map(c => <button key={c.id} type="button" className={selected === c.id ? 'chip on' : 'chip'}
        onClick={() => onSelect(c.id)} aria-pressed={selected === c.id}>{c.label}</button>)}
    </div>
    {overflow && <button type="button" className="pl-icon-btn is-next" aria-label="More pattern categories"
      disabled={edges.end} onClick={() => step(1)}><BackChevron /></button>}
  </div>;
}
