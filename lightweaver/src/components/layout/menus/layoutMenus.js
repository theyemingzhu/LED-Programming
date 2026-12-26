// The seven menus of the menu bar, built from what the Layout screen can do now.
// Pure: `c` carries the screen's state and commands, so the menus can be read in a
// unit test. Every command here already exists elsewhere (a button, a panel menu,
// a key); the menu is one more way to it, in the place Illustrator users look.

const press = (key, init = {}) => {
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  } catch { /* No window: a test. */ }
};
const mod = () => (/mac|iphone|ipad/i.test(globalThis.navigator?.platform || '') ? { metaKey: true } : { ctrlKey: true });

// The View list, once: the header's View menu and the zoom readout at the bottom of
// the canvas (canvas/ZoomMenu.jsx) both show exactly these items.
export function viewMenuItems(c) {
  const some = (c.selectedStripIds || []).length > 0;
  return [
    { id: 'view-zoom-in', label: 'Zoom in', shortcut: 'zoom-in', run: () => c.zoomBy?.(1.25) },
    { id: 'view-zoom-out', label: 'Zoom out', shortcut: 'zoom-out', run: () => c.zoomBy?.(0.8) },
    { id: 'view-fit', label: 'Fit all', shortcut: 'zoom-fit', run: c.fit },
    { id: 'view-actual', label: 'Actual size (100%)', run: c.actual },
    { id: 'view-selection', label: 'Zoom to selection', disabled: !some, run: c.zoomSelection },
    { sep: true },
    ...(c.openStage ? [{ id: 'view-stage', label: 'Stage', run: c.openStage }, { sep: true }] : []),
    ...(c.onToggleWallView ? [{ id: 'view-wall', label: 'Wall view', checked: c.wallView, run: c.onToggleWallView }] : []),
    { id: 'view-light', label: 'Light', checked: c.showLight, run: c.toggleLight },
    { id: 'view-leds', label: 'LEDs', checked: c.showLeds, run: c.toggleLeds },
    ...(c.onToggleLightsDown ? [{ id: 'view-lights-down', label: 'Lights down while playing', checked: c.lightsDown, run: c.onToggleLightsDown }] : []),
    { sep: true },
    ...(c.onToggleWires ? [{ id: 'view-wires', label: 'Wires', checked: c.wires, run: c.onToggleWires }] : []),
    ...(c.onToggleWireNumbers ? [{ id: 'view-wire-numbers', label: 'Wire numbers', checked: c.wireNumbers, run: c.onToggleWireNumbers }] : []),
    ...(c.onToggleArtboard ? [{ id: 'view-artboard', label: 'Show artboard', checked: c.artboard, run: c.onToggleArtboard }] : []),
    ...(c.onToggleFromBehind ? [{ id: 'view-from-behind', label: 'From behind', checked: c.fromBehind, run: c.onToggleFromBehind }] : []),
    ...(c.onToggleRulers ? [{ id: 'view-rulers', label: 'Rulers', checked: c.rulers, run: c.onToggleRulers }] : []),
    ...(c.onClearGuides ? [{ id: 'view-clear-guides', label: 'Clear guides', run: c.onClearGuides }] : []),
    { id: 'view-smart-guides', label: 'Smart guides', checked: c.smartGuides, run: c.onToggleGuides },
    { id: 'view-bounding-box', label: 'Bounding box', checked: c.boundingBox, run: c.onToggleBoundingBox },
    { id: 'view-show-selection', label: 'Selection on canvas', checked: c.showSelection, run: c.onToggleShowSelection },
    { sep: true },
    { id: 'view-panels', label: 'Hide panels', checked: Boolean(c.panelsHidden), run: c.onTogglePanels },
    ...(c.onToggleRail ? [{ id: 'view-rail', label: 'Collapse panels to icons', checked: c.railCollapsed, run: c.onToggleRail }] : []),
    { id: 'view-show-all', label: 'Show everything', disabled: !c.anyHidden, run: c.showAll },
    ...(c.setTheme ? [
      { sep: true },
      { heading: 'Interface brightness' },
      { id: 'view-theme-dark', label: 'Dark', radio: true, checked: c.theme !== 'daylight' && c.shade !== 'medium', run: () => c.setTheme('studio', 'full') },
      { id: 'view-theme-medium-dark', label: 'Medium dark', radio: true, checked: c.theme !== 'daylight' && c.shade === 'medium', run: () => c.setTheme('studio', 'medium') },
      { id: 'view-theme-medium-light', label: 'Medium light', radio: true, checked: c.theme === 'daylight' && c.shade === 'medium', run: () => c.setTheme('daylight', 'medium') },
      { id: 'view-theme-light', label: 'Light', radio: true, checked: c.theme === 'daylight' && c.shade !== 'medium', run: () => c.setTheme('daylight', 'full') },
    ] : []),
  ];
}

export function layoutMenus(c) {
  const selected = c.selectedStripIds || [];
  const some = selected.length > 0;
  const visible = (c.strips || []).filter(strip => !c.hidden?.[strip.id]);
  const turn = kind => c.transformSelection?.(selected.filter(id => !c.hidden?.[id]), kind);
  return [
    { id: 'file', label: 'File', items: [
      { id: 'file-new', label: 'New project…', run: () => c.openHome?.('recent') },
      { id: 'file-open', label: 'Open…', run: () => c.openHome?.('files') },
      { sep: true },
      { id: 'file-import', label: 'Place artwork (SVG)…', run: c.importArtwork },
      ...(c.makeShow ? [{ id: 'file-make-show', label: 'Make a show from this piece…', disabled: !c.strips?.length, run: c.makeShow }] : []),
      ...(c.mapLights ? [{ id: 'file-camera', label: 'Map lights with a camera…', disabled: !c.canFilm, run: c.mapLights }] : []),
      { sep: true },
      { id: 'file-install', label: 'Save to card…', disabled: !c.canInstall, run: c.install },
      ...(c.makeFilm ? [{ id: 'file-film', label: 'Make a film…', disabled: !c.canFilm, run: c.makeFilm }] : []),
      ...(c.breathe ? [{ id: 'file-breathe', label: 'Breathe with the piece…', disabled: !c.canFilm, run: c.breathe }] : []),
      ...(c.findFault ? [{ sep: true }, { id: 'file-find-fault', label: 'Find a dead light…', run: c.findFault }, { id: 'file-power-sheet', label: 'Power sheet…', run: c.powerSheet }] : []),
      { id: 'file-info', label: 'Installation info', attention: c.infoAttention, disabled: !c.canInfo, run: c.info },
      { sep: true },
      { id: 'file-preferences', label: 'Preferences…', run: c.openPreferences },
      ...(c.openWorkshop ? [{ sep: true }, { id: 'file-workshop', label: 'Workshop…', run: c.openWorkshop }] : []),
    ] },
    { id: 'edit', label: 'Edit', items: [
      { id: 'edit-undo', label: 'Undo', shortcut: 'undo', disabled: !c.canUndo, run: c.undo },
      { id: 'edit-redo', label: 'Redo', shortcut: 'redo', disabled: !c.canRedo, run: c.redo },
      { sep: true },
      { id: 'edit-copy', label: 'Copy', shortcut: 'copy', disabled: !some, run: () => press('c', mod()) },
      { id: 'edit-paste', label: 'Paste', shortcut: 'paste', run: () => press('v', mod()) },
      { id: 'edit-delete', label: 'Delete', shortcut: 'delete', disabled: !(some || c.overlaySelected) || !c.canDelete, run: () => press('Delete') },
    ] },
    { id: 'object', label: 'Object', items: [
      { heading: 'Transform' },
      { id: 'object-rotate-right', label: 'Rotate 90° right', disabled: !some, run: () => turn('rotate-right') },
      { id: 'object-rotate-left', label: 'Rotate 90° left', disabled: !some, run: () => turn('rotate-left') },
      { id: 'object-flip-h', label: 'Flip horizontal', disabled: !some, run: () => turn('flip-horizontal') },
      { id: 'object-flip-v', label: 'Flip vertical', disabled: !some, run: () => turn('flip-vertical') },
      { sep: true },
      { id: 'object-hide', label: 'Hide selection', disabled: !some, run: () => c.hideStrips?.(selected) },
      { id: 'object-show-all', label: 'Show all', disabled: !c.anyHidden, run: c.showAll },
    ] },
    { id: 'select', label: 'Select', items: [
      { id: 'select-all', label: 'All', shortcut: 'select-all', disabled: !visible.length, run: () => c.selectStrips?.(visible.map(strip => strip.id)) },
      { id: 'select-none', label: 'Deselect', shortcut: 'deselect', disabled: !some, run: c.deselect },
      { id: 'select-inverse', label: 'Inverse', disabled: !visible.length,
        run: () => c.selectStrips?.(visible.map(strip => strip.id).filter(id => !selected.includes(id))) },
    ] },
    { id: 'view', label: 'View', items: viewMenuItems(c) },
    { id: 'window', label: 'Window', items: [
      { id: 'window-tools', label: 'Tools', checked: c.toolsOpen, run: () => c.setToolsOpen?.(!c.toolsOpen) },
      ...(c.toolsOpen ? [
        { id: 'window-tools-strip', label: 'Tools beside the canvas', radio: true, checked: c.toolsMode === 'strip', run: () => c.placeTools?.('strip') },
        { id: 'window-tools-float', label: 'Tools floating', radio: true, checked: c.toolsMode === 'float', run: () => c.placeTools?.('float') },
      ] : []),
      { sep: true },
      { id: 'window-panels', label: 'Panels…', disabled: !c.openPanels, run: c.openPanels },
      { id: 'window-hide-panels', label: c.panelsHidden ? 'Show panels' : 'Hide panels', run: c.onTogglePanels },
    ] },
    { id: 'help', label: 'Help', items: [
      { id: 'help-keys', label: 'Keyboard shortcuts', shortcut: 'sheet', run: c.showShortcuts },
    ] },
  ];
}
