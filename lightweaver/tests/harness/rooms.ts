import { openSavedLooks } from '../helpers/saved-looks';
import type { Page } from '@playwright/test';

// Studio's top-bar switch holds three pages (Card, Layout, Patterns); phones keep
// a bottom tab bar with the same items. Patterns has two tabs on its left panel, Library and Ideas. Specs still name the place they want the way
// owners did before the rooms (Patterns, Lab, Show), so this maps each old
// name onto a room click plus, where needed, a tab click. Play is not a page
// any more: its names open Layout with the Timeline up (the Playlist screen is
// retired), and the live show is a full screen behind Patterns, reached by its route.
type Place = { room: string; tab?: string; route?: string; click?: string; timeline?: boolean };
const PLACES: Record<string, Place> = {
  Card: { room: 'Card' },
  Layout: { room: 'Layout' },
  Looks: { room: 'Patterns' },
  Patterns: { room: 'Patterns' },
  Choose: { room: 'Patterns' },
  Library: { room: 'Patterns' },
  // Saved looks is a chip inside the Library, not a room tab.
  Stacks: { room: 'Patterns', tab: 'stacks' },
  // The full Lab opens from Adjust's On top row or Sculpt in Lab; specs go by its route.
  Lab: { room: 'Patterns', route: '#screen=pattern-lab' },
  Play: { room: 'Layout', timeline: true },
  Playlist: { room: 'Layout', timeline: true },
  Timeline: { room: 'Layout', timeline: true },
  Show: { room: 'Patterns', route: '#screen=show' },
  'Live sound': { room: 'Patterns', route: '#screen=show' },
};

export function roomForPlace(name: string) {
  return (PLACES[name] || { room: name }).room;
}

// The page switch in the top bar (desktop) or the tab bar (phone width).
export function railItem(page: Page, name: string) {
  return page.locator(`.room-switch-item[aria-label="${roomForPlace(name)}"], .rail-item[aria-label="${roomForPlace(name)}"]`).locator('visible=true');
}

export async function openStudioPlace(page: Page, name: string) {
  const place = PLACES[name] || { room: name };
  if (place.route) {
    await page.evaluate(route => { window.location.hash = route; }, place.route);
    await page.getByTestId('room-header-looks').waitFor();
    return;
  }
  await railItem(page, place.room).click();
  if (place.timeline) {
    // Layout can load on demand after a fresh Patterns start. A window
    // event sent before it mounts disappears. Use the worker's own control.
    const timeline = page.getByTestId('timeline');
    await timeline.waitFor({ state: 'visible' });
    if (await timeline.getAttribute('data-open') !== 'true') {
      await timeline.getByTestId('timeline-toggle').click();
    }
  }
  if (place.tab === 'stacks') await openSavedLooks(page);
  else if (place.tab) await page.getByTestId(`room-tab-${place.tab}`).click();
}
