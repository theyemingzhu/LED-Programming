import { PATTERNS as LIBRARY_PATTERNS } from './patterns-library.js';
import { PATTERN_PACK } from './patternPack.js';
import { loadCustomPatterns } from './customPatterns.js';
import { builtPatternEntry } from './builtPatternRegistry.js';
import { bank2CardPatternEntry } from './cardPatternBank2Registry.js';

// The library first, then the shape pack. Ids never collide (patternPack.test.js).
const BUILT_IN_PATTERNS = [...LIBRARY_PATTERNS, ...PATTERN_PACK];
// Capture the shipped bytes before an editor can change a registry entry.
const SHIPPED_CODE = new Map(BUILT_IN_PATTERNS.map(pattern => [pattern.id, pattern.code]));

export function listBuiltInPatterns() {
  return BUILT_IN_PATTERNS;
}

export function listPatterns(options = {}) {
  return [...BUILT_IN_PATTERNS, ...loadCustomPatterns(options)];
}

function registeredPattern(id) {
  // A built id (Explore) is remembered by the built registry, not stored as a custom pattern.
  const built = builtPatternEntry(id);
  if (built) return built;
  // 'lw2-<id>': a bank 2 card pattern as the card plays it (lib/cardPatternBank2.js).
  const bank = bank2CardPatternEntry(id);
  if (bank) return bank;
  return BUILT_IN_PATTERNS.find(pattern => pattern.id === id) || null;
}

export function getPatternById(id, options = {}) {
  // Same precedence as listPatterns. Avoid parsing the entire custom
  // workspace to look up an already-known pattern on every frame.
  return registeredPattern(id) || loadCustomPatterns(options).find(pattern => pattern.id === id) || null;
}

export function getPatternCode(id, options = {}) {
  return getPatternById(id, options)?.code || '';
}

export function isBuiltInPattern(id) {
  return BUILT_IN_PATTERNS.some(pattern => pattern.id === id);
}

// Only unchanged, bundled source or a real card-bank generator may retry an
// interrupted preview. A name, category or ID prefix cannot grant a retry.
export function isShippedPreviewSource(id, expectedCode) {
  const entry = registeredPattern(id);
  const code = entry?.code;
  return Boolean(code) && (expectedCode === undefined || code === expectedCode)
    && (SHIPPED_CODE.get(id) === code || bank2CardPatternEntry(id) === entry);
}
