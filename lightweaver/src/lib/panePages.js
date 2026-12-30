// Which panels each page of Studio has, how big they usually are and which ready
// arrangements its button offers. Layout is not here: it has its own dock, and
// layoutSides.js says where its big parts sit.
import { leaf, paneSet, split } from './paneDock.js';

const row = (...kids) => split('row', kids);
const col = (...kids) => split('col', kids);

export const PATTERN_PANES = paneSet({
  key: 'lw_patterns_panes_v1',
  gap: 8,
  ids: ['piece', 'library', 'adjust', 'plays'],
  names: { library: 'Library', piece: 'the piece', plays: 'What plays', adjust: 'Adjust' },
  usual: { library: { row: 460, col: 260 }, piece: { row: 480, col: 360 }, adjust: { row: 320, col: 260 }, plays: { row: 420, col: 152 } },
  least: { library: { row: 220, col: 150 }, piece: { row: 240, col: 180 }, adjust: { row: 280, col: 96 }, plays: { row: 240, col: 64 } },
  fitMost: { plays: 220, adjust: 360 },
  // The parts of the page that are panels, what in each tells how tall it wants to be, and what it is carried by.
  // A bar may hold buttons: a click stays a click.
  parts: { library: '.pm-library-col', piece: '.pl-stage', plays: '.pl-comps', adjust: '.pm-aside' },
  holds: { plays: '.cg-table', adjust: '.pd-panel' },
  bars: { library: '.pt-tabs', adjust: '.pd-bar', plays: '.cg-gutter--bar', piece: '.pl-caption' },
  presets: [
    { id: 'standard', name: 'Side by side', tree: row(leaf('library'), col(leaf('piece'), leaf('plays')), leaf('adjust')) },
    { id: 'plays-wide', name: 'What plays across the bottom', tree: col(row(leaf('library'), leaf('piece'), leaf('adjust')), leaf('plays')) },
    { id: 'library-wide', name: 'Library across the bottom', tree: col(row(col(leaf('piece'), leaf('plays')), leaf('adjust')), leaf('library')) },
    { id: 'big-piece', name: 'Big piece, the rest on the right', tree: row(col(leaf('piece'), leaf('plays')), split('col', [leaf('library'), leaf('adjust')], 340)) },
  ],
});

// A page with the piece and one panel of controls. The panel starts on `side`.
function twoPanes({ key, side, width, parts, tall = 280 }) {
  const beside = at => (at === 'left' ? row(leaf('controls'), leaf('piece')) : row(leaf('piece'), leaf('controls')));
  const other = side === 'left' ? 'right' : 'left';
  return paneSet({
    key,
    gap: 1,
    ids: ['piece', 'controls'],
    names: { piece: 'the piece', controls: 'Controls' },
    usual: { piece: { row: 480, col: 360 }, controls: { row: width, col: tall } },
    least: { piece: { row: 320, col: 200 }, controls: { row: 260, col: 140 } },
    parts,
    bars: { controls: '.pdk-bar' },
    presets: [
      { id: 'standard', name: `Controls on the ${side}`, tree: beside(side) },
      { id: 'other-side', name: `Controls on the ${other}`, tree: beside(other) },
      { id: 'controls-wide', name: 'Controls across the bottom', tree: col(leaf('piece'), leaf('controls')) },
    ],
  });
}
export const LOOK_DESIGN_PANES = twoPanes({ key: 'lw_look_design_panes_v1', side: 'right', width: 340, parts: { piece: '.look-design-stage', controls: '.look-design-side' } });
export const SHOW_PANES = twoPanes({ key: 'lw_show_panes_v1', side: 'right', width: 300, parts: { piece: '.sh-piece', controls: '.sh-insp' } });
export const LAB_PANES = twoPanes({ key: 'lw_lab_panes_v1', side: 'left', width: 300, tall: 320, parts: { piece: '.plab-piece', controls: '.plab-controls' } });

// Home is a menu beside a page: its width is yours, its place is not.
export const HOME_PANES = paneSet({
  key: 'lw_home_panes_v1',
  gap: 1,
  ids: ['page', 'menu'],
  names: { page: 'the page', menu: 'the menu' },
  usual: { page: { row: 480, col: 360 }, menu: { row: 240, col: 200 } },
  least: { page: { row: 480, col: 200 }, menu: { row: 180, col: 140 } },
  parts: { page: '.home-main', menu: '.home-side' },
  bars: {},
  presets: [{ id: 'standard', name: 'Menu on the left', tree: row(leaf('menu'), leaf('page')) }],
});
