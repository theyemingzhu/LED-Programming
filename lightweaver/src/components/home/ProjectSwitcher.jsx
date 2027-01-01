import { useEffect, useRef, useState } from 'react';
import { useHomeItems } from './useHomeItems.js';
import { recentMenuItems } from './recentMenuItems.js';
import { HomeMenu } from './HomeItemMenu.jsx';

const SOURCE_LABEL = { online: 'Online', device: 'This browser', file: 'File' };

export function SwitcherMenu({ open = true, ...props }) {
  const { items, library } = useHomeItems({ warmOnly: !open });
  return open && <RecentMenu {...props} items={items} session={library.session} />;
}

function RecentMenu({ items, session, anchorRef, onClose, onOpenItem, onOpenHome, onOpenFile }) {
  const [held, setHeld] = useState(null);
  const recent = held && held.session !== session ? null : recentMenuItems(items, held);
  useEffect(() => {
    if (!recent) onClose(true);
  }, [recent, onClose]);
  if (!recent) return null;

  const hold = actions => {
    if (held?.actions || (!actions && !held?.automatic && held?.keys.length === recent.length)) return;
    setHeld({ keys: recent.map(item => item.key), actions, session });
  };
  // The initial automatic focus is not a choice. Once someone points at a
  // row or moves through the menu, keep the targets where they saw them.
  const keepPosition = actions => ({
    onPointerEnter: () => hold(actions),
    onFocus: event => {
      if (event.relatedTarget?.parentElement === event.currentTarget.parentElement) hold(actions);
      else if (!actions && !held) setHeld({ keys: [recent[0].key], automatic: true, session });
    },
  });
  const entries = [
    ...recent.map(item => ({
      ...keepPosition(false),
      id: item.key,
      label: item.label || item.title,
      title: item.source === 'file' ? item.label : undefined,
      badge: SOURCE_LABEL[item.source],
      onSelect: () => void onOpenItem(item),
    })),
    { ...keepPosition(true), id: 'all', label: 'All projects…', onSelect: () => onOpenHome('recent') },
    { ...keepPosition(true), id: 'file', label: 'Open file…', onSelect: () => onOpenFile() },
  ];
  return <HomeMenu open onClose={onClose} anchorRef={anchorRef} label="Recent projects" items={entries} className="home-switcher-menu" fixed />;
}

// The crumb word "Projects": a quick hop between the last few projects
// without leaving the screen you are on.
export function ProjectSwitcher({ onOpenItem, onOpenHome, onOpenFile }) {
  const [open, setOpen] = useState(false);
  const [warm, setWarm] = useState(false);
  const buttonRef = useRef(null);
  return (
    <span className="home-switcher">
      <button
        ref={buttonRef}
        type="button"
        className="home-switcher-btn"
        data-testid="topbar-project-switcher"
        aria-label="Switch project"
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={() => setWarm(true)}
        onPointerLeave={() => setWarm(false)}
        onFocus={() => { if (!open) setWarm(true); }}
        onBlur={() => setWarm(false)}
        onClick={() => setOpen(value => !value)}
      >Projects</button>
      {(warm || open) && (
        <SwitcherMenu
          open={open}
          anchorRef={buttonRef}
          onClose={refocus => {
            setOpen(false);
            if (refocus) window.requestAnimationFrame(() => buttonRef.current?.focus());
          }}
          onOpenItem={onOpenItem}
          onOpenHome={onOpenHome}
          onOpenFile={onOpenFile}
        />
      )}
    </span>
  );
}
