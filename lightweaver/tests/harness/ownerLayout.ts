// Opt a spec out of the legacy Layout inspector.
//
// The Playwright test server still builds with VITE_LW_LAYOUT_LEGACY_INSPECTOR=1
// so older specs open Layout on the old inspector. A spec that is written for
// the current Layout (Wiring and Arrange tabs, Layers panel, Strip options)
// calls this first: it sets the browser flag the app reads (see
// legacyInspectorDefault in src/lib/layoutSideTab.js). When every spec has
// moved over, the build variable can go and this helper with it.
import type { Page } from '@playwright/test';

export const OWNER_LAYOUT_FLAG = 'lw_layout_owner_mode';

export async function useOwnerLayout(page: Page) {
  await page.addInitScript(key => {
    try { localStorage.setItem(key, '1'); } catch { /* storage can be blocked */ }
  }, OWNER_LAYOUT_FLAG);
}
