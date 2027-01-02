export function openProblem(source, result) {
  if (result?.ok !== false || ['cancelled', 'superseded', 'busy'].includes(result.reason)) return '';
  if (source === 'file') {
    if (result.reason === 'denied') return 'Access was blocked. Open the file again and allow access when prompted.';
    if (result.reason === 'missing') return 'File not found. Use Open file to choose its new location.';
    return 'Could not open this file. Use Open file to choose a compatible Lightweaver project backup.';
  }
  if (source === 'device') {
    return (result.error?.message || 'Could not open this project.') + ' Use Save a copy to computer in its menu to keep a backup.';
  }
  return result.error?.message || 'Could not open this project. Check your connection and try again.';
}

// A cancelled picker resolves without a value. Only explicit failures need help.
export function copyProblem(saved, fromLibrary = false) {
  if (saved !== false) return '';
  return fromLibrary
    ? 'Could not save a copy. Check your available disk space and try again from the project menu.'
    : 'Could not save a copy. Keep Studio open and try Save project or choose another folder.';
}
