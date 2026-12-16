export function formatBrowserProjectSaveLabel(record = {}) {
  const name = String(record.name || '').trim();
  return `${name || 'Project'} saved in browser library`;
}
