// The menus of the page on screen, told by the Menu button, so the Find box can run the same commands.
let menus = [];
export const publishMenus = next => { menus = next || []; };
export const currentMenus = () => menus;

/** A pattern picked in the Find box. A page that plays patterns itself sets `detail.handled`. */
export const FIND_PATTERN_EVENT = 'lw:find-pattern';
