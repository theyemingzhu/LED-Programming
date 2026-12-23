import { createRoot } from 'react-dom/client';
import { bootstrapCardHostFromLocation } from './lib/cardConnection.js';
// Exact v3 design: the mockup's own verbatim CSS + its own component files
// (converted to ES modules, bodies unchanged). This IS the code that renders
// /v3-mock/, so the look is guaranteed identical. Real-data wiring is layered
// on top of these exact components, not a rebuild of them.
import './v3/v3-styles.css';
import './v3/v3-screens.css';
import './v3/timeline.css';
// Live-only Layout controls (Light disclosure, per-strip expander, wire editor,
// canvas wire overlay, marching-ants) in the v3 token idiom. The real-engine
// Layout screen renders the exact mockup markup + these classes.
import './styles/v3-layout-extra.css';
// Layout mode shell (Draw | Size | Wire) — the mode switch + per-mode panel
// stubs; grows across the remaining layout-redesign-plan.md Phase 2 steps.
import './styles/v3-layout-modes.css';
// Live-only Settings widgets (card connection actions + status banner, ring
// hardware summary, project library rows, hardware layout editor lists,
// advanced JSON disclosure) in the v3 token idiom. The six mockup cards still
// use the mockup's own .set-* classes; these only style genuinely live-only UI.
import './styles/v3-settings-extra.css';
// The "Console" visual treatment for Settings: machined modules with a status
// LED, physical-feeling controls, amber for what the card is doing right now.
// Scoped entirely under .set, tokens only, so no other screen and neither
// theme is affected. Loads after the extras so it can override them.
import './styles/v3-settings-console.css';
// The same treatment across the rest of the Card page — identity strip, phase
// ladder, evidence panels, support tiles, folds — so the screen reads as one
// instrument instead of two designs meeting halfway down.
import './styles/v3-card-console.css';
// Live-only Patterns controls (connection/repair status strip, multi-section
// target tabs, Advanced disclosure, live card summary, load-more / empty state)
// — the .pmx-*/.tc-* classes lw-pattern.jsx emits that the static mockup has no
// slot for. Without this import those controls render unstyled.
import './styles/v3-patterns-extra.css';
// ── The console vocabulary, carried past the Card page ──────────────
// Card and Settings got the "console" treatment first, which left every
// other screen speaking a different language. These four layers finish
// the job: one shared token block, then one dressing layer per screen.
// All of them are CSS over the existing markup, scoped to that screen's
// root class, tokens only, so both themes keep working.
import './styles/v3-console-shared.css';
// Patterns and Playlist both render under .pm and share their parts. The
// chrome they genuinely share lives in one file; each screen's own furniture
// lives in its own, so the two can be worked on at the same time without two
// people editing the same stylesheet. Load shared first — the per-screen
// layers are written to override it.
import './styles/v3-pm-console.css';
import './styles/v3-patterns-console.css';
// Show: chrome only — its selectable chips are drawn by an inline
// chipStyle() in lw-show.jsx, which no stylesheet can reach.
import './styles/v3-show-console.css';
// Layout: physical chrome from the Console candidate, measured register
// from the Blueprint one. The canvas renderer is deliberately untouched.
import './styles/v3-layout-console.css';
// The notice layer loads last so its floating stack wins the cascade over
// every screen stylesheet that used to draw its own in-flow message box.
import './styles/lw-notice.css';
import './styles/lw-loader.css';
// Approved public Studio polish. Kept out of card-main.jsx so it cannot alter
// the signed embedded card bundle.
import './styles/approved-ui-refinements.css';
import './styles/card-page.css';
// The phone shell (≤ 640px): tab bar, status line on top, notices that never
// cover a control. Last, so it wins; public Studio only, like the line above.
import './styles/lw-phone.css';
// The installed app's own window: the top bar becomes the title bar.
import './styles/installed-app.css';
// Fit and finish: one focus ring, eased hovers, field feel (steps, scrub, Enter and Escape).
import './polish.js';
import App, { openingStudioInvitation, prepareInitialScreen } from './v3/app.jsx';
import { createOfflineUpdateController } from './lib/offlineUpdate.js';
import { startInstallApp } from './lib/installApp.js';
import { detectRuntimeMode } from './lib/runtimeMode.js';
import { createIndexedDbProjectRepository, migrateLocalStorageProjects } from './lib/indexedDbProjectRepository.js';

// Before anything waits: the browser's install offer and a project file opened
// from Finder are each delivered once, early.
if (!openingStudioInvitation) startInstallApp();

if (import.meta.env.DEV && !openingStudioInvitation) {
  const { installDevCardPreview } = await import('./lib/devCardPreview.js');
  await installDevCardPreview();
}
// Preview seeds used to run after app.jsx had already adopted ?cardHost=
// and then wipe that host. Re-read the URL after any seed so Connect still
// targets the card on this machine.
if (!openingStudioInvitation) bootstrapCardHostFromLocation();

const root = createRoot(document.getElementById('root'));

const runtimeMode = detectRuntimeMode();
const offlineUpdate = createOfflineUpdateController({
  runtimeMode,
  // The server's current build, read fresh, against the build this page is.
  pageIsNewest: async () => {
    const own = typeof __LIGHTWEAVER_STUDIO_RELEASE__ === 'object' ? __LIGHTWEAVER_STUDIO_RELEASE__?.buildId : '';
    if (!own) return false;
    const response = await fetch('/studio-release.json', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return response.ok && (await response.json())?.buildId === own;
  },
});
void offlineUpdate.register();
let projectRepository = null;
if (!openingStudioInvitation) {
  try {
    projectRepository = createIndexedDbProjectRepository();
    void migrateLocalStorageProjects(projectRepository).catch(() => {});
  } catch { /* localStorage compatibility remains available */ }
}
globalThis.__LW_RUNTIME_MODE__ = runtimeMode;
globalThis.__LW_OFFLINE_UPDATE__ = offlineUpdate;

void prepareInitialScreen().then(() => {
  root.render(<App projectRepository={projectRepository} offlineUpdateController={offlineUpdate} />);
}).catch(() => window.showStudioStartupFailure());
