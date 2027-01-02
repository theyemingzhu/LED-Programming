export function openProblem(source, result) {
  if (result?.ok !== false || ['cancelled', 'superseded', 'busy'].includes(result.reason)) return '';
  if (source === 'file') {
    if (result.reason === 'denied') return 'Access blocked. Reopen the file and allow access.';
    if (result.reason === 'missing') return 'File not found. Choose Open file to locate it.';
    return 'Could not open this file. Choose a Lightweaver project backup.';
  }
  if (source === 'device') {
    return (result.error?.message || 'Could not open this project.') + ' For a backup, choose Save a copy to computer from its menu.';
  }
  return result.error?.message || 'Could not open this project. Check your connection and try again.';
}

// A cancelled picker resolves without a value. Only explicit failures need help.
export function copyProblem(saved, fromLibrary = false) {
  if (saved !== false) return '';
  return fromLibrary
    ? 'Copy failed. Check disk space and try again from the project menu.'
    : 'Copy failed. Keep Studio open and try Save project.';
}
