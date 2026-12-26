import React from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';

// Saved pieces as pictures. One press picks; nothing is written here.
export function PiecePicker({ items, onPick, onCancel, disabled = false }) {
  return (
    <div className="piece-picker" data-testid="piece-picker">
      {items.length === 0 && <p>No saved pieces yet.</p>}
      {items.length > 0 && (
        <ul aria-label="Saved pieces">
          {items.map(item => (
            <li key={item.key}>
              <button type="button" disabled={disabled} onClick={() => onPick(item)}>
                <ProjectPreview summary={item.summary} />
                <span><strong>{item.label || item.title}</strong>{item.note && <small>{item.note}</small>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {onCancel && <button type="button" className="btn" disabled={disabled} onClick={onCancel}>Back</button>}
    </div>
  );
}
