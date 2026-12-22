// Which of Layout's two modes, Wiring or Arrange, a project opens in.
const modeKey = projectId => `lw_layout_mode:${String(projectId || 'default')}`;

export function readLayoutMode(projectId) {
  try {
    const value = window.localStorage.getItem(modeKey(projectId));
    return value === 'wiring' || value === 'arrange' ? value : null;
  } catch { return null; }
}

export function writeLayoutMode(projectId, mode) {
  try { window.localStorage.setItem(modeKey(projectId), mode); } catch { /* Kept in memory for this visit. */ }
}
