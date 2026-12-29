// The four tabs on the left panel of Patterns. `tab` is the route key
// (#screen=pattern&tab=lab, lib/studioRoute.js); `full` is the full screen with
// everything that panel is the short form of.
export const PATTERN_TABS = Object.freeze([
  { id: 'choose', label: 'Library', tab: '', full: '' },
  { id: 'design', label: 'Design', tab: 'design', full: 'look-design' },
  { id: 'lab', label: 'Lab', tab: 'lab', full: 'pattern-lab' },
  { id: 'live-sound', label: 'Sound', tab: 'sound', full: 'show' },
]);
// All comps (tab=stacks) is a list inside the Library, so Library stays lit.
export const patternTabOf = tab => PATTERN_TABS.find(item => item.tab && item.tab === tab) || PATTERN_TABS[0];
