import { useRef } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { projectSummaryLine } from '../../lib/projectSummary.js';
import { relativeTime } from '../../lib/homeItems.js';
import { HomeMenu } from './HomeItemMenu.jsx';
import { MoreIcon } from './MoreIcon.jsx';

const ROW_TESTID = { online: 'cloud-project-row', device: 'browser-project-row', file: 'file-project-row' };
const SOURCE_LABEL = { online: 'Online', device: 'This browser', file: 'File' };
const RENAME_LABEL = { online: 'Rename project', device: 'Rename browser project', file: 'Rename project' };

// One project: a big picture, its name, a line of facts, and a ⋯ menu.
// The picture and name together are the one button that opens it.
export function HomeCard({
  item, view, active, onCard, customer, now, opening, error,
  renaming, onRenameChange, onSaveRename, onCancelRename,
  menuItems, menuOpen, onMenuToggle, onOpen,
}) {
  const moreRef = useRef(null);
  const label = item.label || item.title;
  const summaryLine = item.summary ? projectSummaryLine(item.summary) : '';
  const when = relativeTime(item.updatedAt, now);
  const renamingThis = renaming?.key === item.key;

  return (
    <article
      className={`proj-card is-${view}${active ? ' is-active' : ''}${menuOpen ? ' has-menu' : ''}`}
      data-testid={ROW_TESTID[item.source]}
      data-source={item.source}
    >
      {renamingThis ? (
        <div className="proj-card-rename">
          <span className="proj-card-preview" aria-hidden="true"><ProjectPreview summary={item.summary} /></span>
          <div className="proj-card-rename-form">
            <input
              autoFocus
              className="pm-input"
              aria-label={RENAME_LABEL[item.source]}
              maxLength={160}
              value={renaming.name}
              onChange={event => onRenameChange(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); onSaveRename(); }
                else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancelRename(); }
              }}
            />
            <div className="proj-card-rename-actions">
              <button type="button" className="btn primary ghost-sm" onClick={onSaveRename}>Save name</button>
              <button type="button" className="btn ghost-sm" onClick={onCancelRename}>Cancel</button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="proj-card-open"
            aria-label={`Open ${label}`}
            disabled={opening}
            onClick={onOpen}
          >
            <span className="proj-card-preview"><ProjectPreview summary={item.summary} /></span>
            <span className="proj-card-name">{opening ? 'Opening…' : label}</span>
          </button>
          <div className="proj-card-meta">
            {summaryLine && <span className="proj-card-line">{summaryLine}</span>}
            <span className="proj-card-when">
              {when || 'Not dated'}
              {item.source === 'online' && item.raw?.revision != null && <span className="sr-only"> · revision {item.raw.revision}</span>}
            </span>
            <span className="proj-card-tags">
              <span className="home-badge" data-source={item.source}>{SOURCE_LABEL[item.source]}</span>
              {item.archived && <span className="home-badge">Archived</span>}
              {customer && item.source === 'online' && <em className="cloud-draft-label home-badge">Editing your draft</em>}
              {onCard && <span className="home-badge is-card cloud-on-card">On this card</span>}
              {active && <span className="home-badge is-open">Open now</span>}
            </span>
          </div>
          {menuItems.length > 0 && (
            <div className="proj-card-more">
              <button
                ref={moreRef}
                type="button"
                className="home-icon-btn"
                aria-label={`More for ${label}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title="More"
                onClick={onMenuToggle}
              ><MoreIcon /></button>
              <HomeMenu
                open={menuOpen}
                anchorRef={moreRef}
                label={`Actions for ${label}`}
                items={menuItems}
                onClose={refocus => {
                  onMenuToggle(false);
                  if (refocus) window.requestAnimationFrame(() => moreRef.current?.focus());
                }}
              />
            </div>
          )}
        </>
      )}
      {error && <p className="cloud-library-notice cloud-open-error proj-card-error" role="alert">{error}</p>}
    </article>
  );
}
