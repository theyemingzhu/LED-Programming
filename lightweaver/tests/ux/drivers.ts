// Owner-journey drivers shared by the measurement specs (tests/ux/*.measure.spec.ts)
// and the press-count gate (tests/simpler-journeys.spec.ts).
//
// Each driver takes the SHORTEST path the screen offers a first-time client:
// the visible primary, and a step only when the screen actually shows it. That
// is what lets one driver measure both the old and the new flow — a press the
// product no longer asks for is simply never shown, so never pressed.
import { expect, type Locator, type Page } from '@playwright/test';
import type { recordJourney } from './journeyRecorder';

type Journey = ReturnType<typeof recordJourney>;

async function shown(locator: Locator, timeout = 0) {
  if (!timeout) return locator.isVisible().catch(() => false);
  return locator.waitFor({ state: 'visible', timeout }).then(() => true, () => false);
}

/**
 * Press whichever of `steps` the screen shows, each at most once, until
 * `done()` holds. A step never shown is never pressed or counted.
 */
async function pressAsShown(page: Page, j: Journey, steps: { locator: Locator; label: string }[], done: () => Promise<boolean>, timeoutMs = 45_000) {
  const pressed = new Set<string>();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await done()) return;
    let acted = false;
    for (const step of steps) {
      if (pressed.has(step.label)) continue;
      if (await shown(step.locator)) {
        await j.press(step.locator, step.label);
        pressed.add(step.label);
        acted = true;
        break;
      }
    }
    if (!acted) await page.waitForTimeout(250);
  }
  throw new Error(`journey did not finish at ${page.url()}; pressed ${[...pressed].join(', ') || 'nothing'}`);
}

type PressRecorder = { press: (target: Locator, label: string) => Promise<unknown> };
const plainPress: PressRecorder = { press: target => target.click() };

/**
 * Find my strips, combined flow (todo/plans/find-strips-redesign.md §6-7):
 * from the open discovery screen to the count confirmed.
 *
 * via 'sweep': wait for the card's sweep to light `pin`, then "That's mine".
 * via 'tap':   tap `pin` on the card drawing, then "Yes".
 * The running light is stopped at `count` and the end check's − / + settle a
 * late Stop. Those nudges are fine-tuning, like typing a number, so they are
 * clicked directly and not counted as presses.
 */
export async function findStrip(page: Page, {
  pin = 18, count = 41, via = 'sweep', colours = 'rgb', j = plainPress, addAnother = false,
}: { pin?: number; count?: number; via?: 'sweep' | 'tap'; colours?: string; j?: PressRecorder; addAnother?: boolean } = {}) {
  if (via === 'sweep') {
    const lit = page.locator(`[data-testid="discovery-pin-map"] .is-pulse[data-pin="${pin}"]`);
    await expect(lit, `the sweep reaches GPIO ${pin}`).toBeVisible({ timeout: 60_000 });
    // A press within 500 ms of a change means the pin before; look first.
    await page.waitForTimeout(700);
    await j.press(page.getByTestId('discovery-sweep-mine'), "That's mine");
  } else {
    await j.press(page.getByTestId(`discovery-probe-${pin}`), `Tap the pin where the strip plugs in`);
    await j.press(page.getByTestId('discovery-start'), 'Yes, it lit');
  }
  // The colour is measured once per setup; a further strip goes straight to its count.
  const colourStep = page.getByTestId('discovery-color-proof');
  await expect(colourStep.or(page.getByTestId('discovery-run'))).toBeVisible({ timeout: 60_000 });
  if (await colourStep.isVisible()) await j.press(page.getByTestId(`discovery-colour-row-${colours}`), 'Tap the colours you see');
  await stopRunAt(page, count, j);
  await settleEndCheck(page, count);
  await j.press(page.getByTestId(addAnother ? 'discovery-end-add-strip' : 'discovery-end-yes'), addAnother ? 'Yes, and find another strip' : 'Yes, the next light is dark');
}

/**
 * Way in 1's light check after a blank card's first save: the colour row as
 * sent (red, green, blue), every strip's end, then on to Patterns. Frames only.
 */
export async function answerFirstInstallCheck(page: Page, { timeout = 120_000 } = {}) {
  const row = page.getByTestId('first-install-colour-row-rgb');
  await expect(row).toBeEnabled({ timeout });
  await row.click();
  await expect(page.getByTestId('first-install-ends-yes')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('first-install-ends-yes').click();
  await page.getByTestId('first-install-check-done').click();
}

/** Press Stop once the running light shows `count` (or the closest it gets). */
export async function stopRunAt(page: Page, count: number, j: PressRecorder = plainPress) {
  const shownCount = page.getByTestId('discovery-run-count');
  await expect(shownCount).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Number(await shownCount.textContent()), { timeout: 120_000, intervals: [50] })
    .toBeGreaterThanOrEqual(Math.max(1, count - 1));
  await j.press(page.getByTestId('discovery-run-stop'), 'Stop at the end');
}

/** − / + until the end check holds `count`. */
export async function settleEndCheck(page: Page, count: number) {
  const current = page.getByTestId('discovery-end-count');
  await expect(current).toBeVisible({ timeout: 20_000 });
  for (let guard = 0; guard < 400; guard += 1) {
    const value = Number(await current.textContent());
    if (value === count) return;
    await page.getByTestId(value < count ? 'discovery-end-plus' : 'discovery-end-minus').click();
    await expect(current).not.toHaveText(String(value), { timeout: 10_000 });
  }
  throw new Error(`the end check never reached ${count}`);
}

/** First setup from a blank card: pair, count the lights, save to card, confirm the light test. */
export async function driveFirstSetup(page: Page, j: Journey, { stopBeforeConfirm = false } = {}) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.locator('main h1').first().waitFor({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await j.land('opens led.mandalacodes.com');
  const pair = page.getByRole('button', { name: 'Connect this card', exact: true });
  if (!(await shown(pair, 8000))) await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await j.press(pair, 'Connect this card');
  await j.press(page.getByTestId('setup-lights-action'), 'Find and count the lights');
  await findStrip(page, { pin: 18, count: 41, j });
  const done = page.getByTestId('discovery-done');
  const manualRecord = page.getByTestId('discovery-record-save').and(page.locator('button:enabled'));
  // Before C8 the record step required a press. During automatic recording
  // the button can stay visible but disabled while the light stream stops.
  if (!(await shown(done, 4000)) && await shown(manualRecord)) await j.press(manualRecord, 'Save what we found');
  await expect(done).toBeVisible({ timeout: 20_000 });
  const save = page.getByTestId('discovery-save-to-card');
  if (await shown(save)) {
    await j.press(save, 'Save to card');
  } else {
    await j.press(page.getByTestId('discovery-continue-layout'), 'Continue to Layout');
    await page.waitForTimeout(1000);
    await j.land('Layout (nothing required here)');
    await j.press(page.getByRole('button', { name: /^card$/i }).first(), 'Back to Card');
    await j.press(page.getByTestId('setup-verify-action'), 'Save and open Patterns');
  }
  await finishCardSave(page, j, { stopBeforeConfirm, done: async () => /#screen=pattern$/.test(page.url()) });
}

/** After an owner's Save to card: whatever the screens still ask for, up to the confirmed light test. */
export async function finishCardSave(page: Page, j: Journey, { stopBeforeConfirm = false, done, timeoutMs = 60_000 }: { stopBeforeConfirm?: boolean; done: () => Promise<boolean>; timeoutMs?: number }) {
  const confirm = page.getByTestId('wiring-test-confirm');
  await pressAsShown(page, j, [
    { locator: page.getByTestId('replace-card-project'), label: 'Replace the temporary setup' },
    { locator: page.getByTestId('wiring-test-start'), label: 'Start light test' },
    ...(stopBeforeConfirm ? [] : [{ locator: confirm, label: 'The lights look correct' }]),
  ], stopBeforeConfirm ? () => shown(confirm) : done, timeoutMs);
  await page.waitForTimeout(stopBeforeConfirm ? 0 : 1000);
}

/** Change the LED count on an installed card (to `pixels`) and get it onto the card. */
export async function driveChangeCount(page: Page, j: Journey, card: { state: { pixels: number; wiringTestActive: boolean } }, pixels = 60) {
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('play-patterns')).toBeVisible({ timeout: 20_000 });
  await j.land('Card Home, connected');
  await j.press(page.getByRole('button', { name: 'Card settings', exact: true }), 'Card settings');
  await expect(page.getByTestId('card-installed-home')).toBeVisible();
  const row = page.getByTestId('fact-lights');
  const stepper = row.getByTestId('fact-lights-stepper');
  if (await shown(stepper)) {
    await j.type(stepper.getByLabel('Light count'), String(pixels), `Type ${pixels} in the Lights row`);
    await j.press(stepper.getByTestId('fact-lights-set'), 'Save to card');
  } else {
    await j.press(row.getByRole('button', { name: 'Change count' }), 'Change count');
    await j.type(page.getByLabel('Total LEDs'), String(pixels), `Type ${pixels} in Project LEDs (Layout)`);
    await j.press(page.getByRole('button', { name: 'Install on card', exact: true }).first(), 'Install on card');
  }
  await finishCardSave(page, j, { done: async () => card.state.pixels === pixels && !card.state.wiringTestActive });
}

/** A fresh browser opens Patterns, connects the card it finds, and plays a tile. */
export async function driveFreshBrowserPickup(page: Page, j: Journey, card: { waitForPlaying(id: string, ms?: number): Promise<void> }, patternId: string) {
  await page.goto('/#screen=pattern', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await j.land('opens led.mandalacodes.com/#screen=pattern');
  const linkState = async () => page.evaluate(async () => String((await import('/src/lib/cardLink.js')).getSharedCardLink().getState()?.state || ''));
  const connected = async () => /^connected-/.test(await linkState());
  await j.press(page.getByTestId('card-link-status'), 'Footer chip: Found, pair');
  // Whatever the screens still ask for to finish connecting: the dialog's own primary.
  const deadline = Date.now() + 20_000;
  while (!(await connected()) && Date.now() < deadline) {
    const dialog = page.getByRole('dialog');
    const primary = dialog.locator('.btn.primary:visible').filter({ hasNotText: /^Save project$/ }).first();
    if (await shown(primary)) {
      await j.press(primary, ((await primary.textContent()) || '').replace(/\s+/g, ' ').trim());
    }
    await page.waitForTimeout(400);
  }
  if (!(await connected())) throw new Error(`not connected: ${await linkState()}`);
  await j.land('connected');
  await j.press(page.locator(`.pm-cards .pmcard[data-pattern-id="${patternId}"]`).first(), `Tap pattern tile "${patternId}"`);
  await card.waitForPlaying(patternId, 8000);
}

/** Update the card's firmware over Wi-Fi from Card Home. */
export async function driveCardUpdate(page: Page, j: Journey) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await j.land('opens Studio; card connected, firmware older than release');
  await j.press(page.getByRole('button', { name: 'Card settings', exact: true }), 'Card settings');
  // Card Home's own update door ("Update card" in This card); older builds
  // showed it as a "1392 → 2407" link.
  const door = page.getByRole('button', { name: 'Update card', exact: true })
    .or(page.getByRole('button', { name: /^\s*\d+\s*→\s*\d+/ })).first();
  await j.press(door, 'Card Home: Update card');
  const panel = page.getByTestId('preserving-update-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  const reveal = panel.getByRole('button', { name: 'Update over Wi-Fi' });
  const start = panel.getByRole('button', { name: 'Start secure Wi-Fi update' });
  await expect(reveal.or(start).first()).toBeVisible({ timeout: 15_000 });
  if (await shown(reveal) && !(await shown(start))) await j.press(reveal, 'Update over Wi-Fi');
  await j.press(start, 'Start secure Wi-Fi update');
  await expect(panel).toContainText(/Restarting card|restart/i, { timeout: 20_000 });
}

/** Rename the project from Card Home and save the name to the card. */
export async function driveRename(page: Page, j: Journey, card: { state: { projectName: string } }, name = 'Gallery north wall') {
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('play-patterns')).toBeVisible({ timeout: 20_000 });
  await j.land('Card Home, connected');
  await j.press(page.getByRole('button', { name: 'Card settings', exact: true }), 'Card settings');
  await expect(page.getByTestId('card-installed-home')).toBeVisible();
  const edit = page.getByTestId('setup-project-name-edit');
  if (!(await shown(edit))) await j.press(page.getByRole('button', { name: 'Review checks', exact: true }), 'Review checks');
  await j.press(edit, 'Tap the project name');
  const input = page.getByTestId('setup-project-name-input');
  await j.type(input, name, 'Type the new name');
  await input.press('Enter');
  j.record.presses += 1;
  j.note('Enter counted as one press');
  await page.waitForTimeout(800);
  await j.press(page.getByRole('button', { name: 'Save to card', exact: true }).first(), 'Save to card');
  await finishCardSave(page, j, { done: async () => card.state.projectName === name });
}
