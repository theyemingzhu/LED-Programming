import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './inspector-section.css';

export function InspectorChevron() {
  return <svg className="inspector-chevron" aria-hidden="true" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" /></svg>;
}

export function SliderHelp({ label, hint }) {
  if (!hint) return <span className="k">{label}</span>;
  return (
    <details className="inspector-help">
      <summary className="k" title={hint}>{label}</summary>
      <span className="hint">{hint}</span>
    </details>
  );
}

// Avoid scrollIntoView here: the containing page and stage must not move.
export function revealInspectorSection(section) {
  const column = section?.closest('.sh-insp-body, .pm-aside');
  if (!column?.clientHeight || column.scrollHeight <= column.clientHeight) return;
  const viewport = column.getBoundingClientRect();
  const bounds = section.getBoundingClientRect();
  const delta = Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top);
  if (delta > 0) column.scrollTop += Math.ceil(delta);
}

// Keep a folded section mounted so sliders, expanded details and file pickers
// retain their state. Actions alongside the disclosure are independent buttons.
export function InspectorSection({ title, value, action, className = '', headingClass = '',
  headingId, reveal = false, children, ...props }) {
  const bodyId = useId();
  const section = useRef(null);
  const userOpened = useRef(false);
  const [expanded, setExpanded] = useState(true);
  // A failed audio start can come from outside a folded Sound group. Keep the
  // group open after recovery so focus can return to its source button.
  useEffect(() => { if (reveal) setExpanded(true); }, [reveal]);
  const open = expanded || reveal;
  useLayoutEffect(() => {
    if (open && userOpened.current) revealInspectorSection(section.current);
    userOpened.current = false;
  }, [open]);
  return (
    <section ref={section} className={`inspector-section ${className}`} {...props}>
      <div className={`sec-h inspector-heading ${headingClass}`} data-testid={headingId}>
        <button type="button" className="inspector-disclosure" aria-expanded={open} aria-controls={bodyId}
          aria-disabled={reveal || undefined} onClick={() => {
            if (reveal) return;
            userOpened.current = !expanded;
            setExpanded(!expanded);
          }}>
          <InspectorChevron />
          <span className="t">{title}</span>
          {value != null && <span className="m">{value}</span>}
        </button>
        {action}
      </div>
      <div id={bodyId} className="inspector-content" hidden={!open}>{children}</div>
    </section>
  );
}
