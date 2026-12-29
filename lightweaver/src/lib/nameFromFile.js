export const UNNAMED_PROJECT = 'Untitled Project';

// "Moon_mandala-final (1).svg" -> "Moon mandala final". A file nobody named gives nothing.
export function nameFromFile(fileName) {
  const words = String(fileName || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\s*\(\d+\)$/, '').replace(/[_\-\s]+/g, ' ').trim().slice(0, 60).trim();
  if (!words || /^(untitled|unnamed|artwork|drawing|image|download|file|export)( \d+)?$/i.test(words)) return '';
  return words[0].toUpperCase() + words.slice(1);
}
