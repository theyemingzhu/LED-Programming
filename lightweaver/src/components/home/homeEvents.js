import { signedOutOnlineCopyFor } from '../../state/CloudLibraryContext.jsx';
import { projectCopyKind, projectCopyLabel } from '../../lib/projectCopyLabel.js';

// Preferences (and any other surface) asks the shell to open Home by
// dispatching this event, the same pattern the Connect panel uses. A page
// name in the detail opens that page; no detail opens Recent.
export const OPEN_PROJECTS_PANEL_EVENT = 'lightweaver-open-projects-panel';

export function requestProjectsPanel(detail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_PROJECTS_PANEL_EVENT, { detail }));
}

// Defect C1b: the kind itself is decided by projectCopyKind (which also
// checks `project.origin`, see projectCopyLabel.js), so a project
// reconstructed from a card's own readback and not yet carrying real artwork
// reads as "Card copy (partial, no artwork)" wherever else it has also been
// saved, instead of the destination label it would otherwise get.
export function describeAssociation({ project, activeRemoteProject, browserRecord, persistedDestination, openedFromFile, recovered }) {
  const association = { activeRemoteProject, browserRecord, persistedDestination };
  const kind = projectCopyKind(project, association);
  if (kind === 'cloud') return 'Linked to the online library';
  if (!activeRemoteProject && signedOutOnlineCopyFor(project?.id)) return 'Saved online. Sign in to keep it in sync.';
  if (kind === 'browser' && browserRecord?.name === project.name) return 'Saved in this browser';
  if (kind === 'none' && openedFromFile) return 'Opened from file';
  if (kind === 'none' && recovered) return 'No file selected';
  return projectCopyLabel(kind, browserRecord?.name || '');
}
