import { useRef, useState } from 'react';
import { useHomeItems } from './useHomeItems.js';
import { recentHomeItems } from '../../lib/homeItems.js';
import { HomeMenu } from './HomeItemMenu.jsx';

const SOURCE_LABEL = { online: 'Online', device: 'This browser', file: 'File' };

export function SwitcherMenu({ anchorRef, onClose, onOpenItem, onOpenHome, onOpenFile }) {
  const { items } = useHomeItems();
  const recent = recentHomeItems(items, 5);
  const entries = [
    ...recent.map(item => ({
      id: item.key,
      label: item.label || item.title,
      title: item.source === 'file' ? item.label : undefined,
      badge: SOURCE_LABEL[item.source],
      onSelect: () => void onOpenItem(item),
    })),
    { id: 'all', label: 'All projects…', onSelect: () => onOpenHome('recent') },
    { id: 'file', label: 'Open file…', onSelect: () => onOpenFile() },
  ];
  return <HomeMenu open onClose={onClose} anchorRef={anchorRef} label="Recent projects" items={entries} className="home-switcher-menu" fixed />;
}

// The crumb word "Projects": a quick hop between the last few projects
// without leaving the screen you are on.
export function ProjectSwitcher({ onOpenItem, onOpenHome, onOpenFile }) {
  const [open, setOpen] = useState(false);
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
        onClick={() => setOpen(value => !value)}
      >Projects</button>
      {open && (
        <SwitcherMenu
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
