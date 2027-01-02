// The two tabs on the left panel of Patterns: choose a pattern, or get new ones.
// `tab` is the route key (#screen=pattern&tab=ideas, lib/studioRoute.js).
export const PATTERN_TABS = Object.freeze([
  { id: 'choose', label: 'Library', tab: '' },
  { id: 'ideas', label: 'Ideas', tab: 'ideas' },
]);
// All comps (tab=stacks) is a list inside the Library, so Library stays lit.
export const patternTabOf = tab => PATTERN_TABS.find(item => item.tab && item.tab === tab) || PATTERN_TABS[0];

// The shelf stays open while editing. Its boards must yield the stage to
// the editor's preview. An empty id is a new look, null closes the editor.
export const showCompBoards = (libraryTab, expandedStackId) => libraryTab === 'stacks' && expandedStackId === null;

// The full screens behind Patterns. Each shows the two tabs, as the way back, and
// then its own name.
export const PATTERN_FULL_SCREENS = Object.freeze({
  'look-design': { id: 'design', label: 'Look designer' },
  'pattern-lab': { id: 'lab', label: 'Full Lab' },
  show: { id: 'live-sound', label: 'Live show' },
});
