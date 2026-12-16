import { useState } from 'react';
import { HomeCard } from './HomeCard.jsx';

// The project cards, as a grid of big pictures or as compact rows.
export function HomeGallery({
  items, view, now, connectedCardId, customer = false, isActive, openingKey, openErrors,
  renaming, onRenameChange, onSaveRename, onCancelRename,
  menuFor, onOpen, emptyText, emptyAction,
}) {
  const [menuKey, setMenuKey] = useState('');
  if (!items.length) {
    return (
      <div className="home-empty">
        <p>{emptyText}</p>
        {emptyAction}
      </div>
    );
  }
  return (
    <div className={`home-gallery is-${view}`} data-view={view}>
      {items.map(item => (
        <HomeCard
          key={item.key}
          item={item}
          view={view}
          now={now}
          customer={customer}
          active={isActive(item)}
          onCard={Boolean(connectedCardId) && item.source === 'online'
            && String(item.boundCardId || '').toLowerCase() === connectedCardId.toLowerCase()}
          opening={openingKey === item.key}
          error={openErrors?.[item.key]}
          renaming={renaming}
          onRenameChange={onRenameChange}
          onSaveRename={onSaveRename}
          onCancelRename={onCancelRename}
          menuItems={menuFor(item)}
          menuOpen={menuKey === item.key}
          onMenuToggle={arg => setMenuKey(current => (arg === false || current === item.key ? '' : item.key))}
          onOpen={() => onOpen(item)}
        />
      ))}
    </div>
  );
}
