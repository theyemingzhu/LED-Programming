import type { Page } from '@playwright/test';

// Studio's rail holds four rooms (Card, Layout, Looks, Play). Looks and Play
// split their jobs into tabs. Specs still name the place they want the way
// owners did before the rooms (Patterns, Lab, Show), so this maps each old
// name onto a room click plus, where needed, a tab click. The Play rail entry
// opens Layout with the Timeline up (the Playlist screen is retired), so the
// Show screen's tabs are reached by their route, which is what a link does.
type Place = { room: string; tab?: string; route?: string };
const PLACES: Record<string, Place> = {
  Card: { room: 'Card' },
  Layout: { room: 'Layout' },
  Looks: { room: 'Looks' },
  Patterns: { room: 'Looks' },
  Choose: { room: 'Looks' },
  Stacks: { room: 'Looks', tab: 'stacks' },
  Lab: { room: 'Looks', tab: 'lab' },
  Play: { room: 'Play' },
  Playlist: { room: 'Play' },
  Timeline: { room: 'Play' },
  Scenes: { room: 'Play', tab: 'scenes', route: '#screen=show&tab=scenes' },
  Show: { room: 'Play', tab: 'live-sound', route: '#screen=show' },
  'Live sound': { room: 'Play', tab: 'live-sound', route: '#screen=show' },
};

export function roomForPlace(name: string) {
  return (PLACES[name] || { room: name }).room;
}

export function railItem(page: Page, name: string) {
  return page.locator(`.rail-item[aria-label="${roomForPlace(name)}"]`);
}

export async function openStudioPlace(page: Page, name: string) {
  const place = PLACES[name] || { room: name };
  if (place.route) {
    await page.evaluate(route => { window.location.hash = route; }, place.route);
    await page.getByTestId('room-header-play').waitFor();
    return;
  }
  await page.locator(`.rail-item[aria-label="${place.room}"]`).click();
  if (place.tab) await page.getByTestId(`room-tab-${place.tab}`).click();
}
