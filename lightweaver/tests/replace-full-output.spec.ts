import { expect, test } from '@playwright/test';
import { installReplacementFixture, openReplacementDiscovery } from './harness/replacementFixture';
import { openCardSettings } from './helpers/card-home';
import { ControllerGuard } from './harness/controllerGuard';

test('a replacement keeps its exact controller through staging and confirms only the new trial boot', async ({ page }, info) => {
  const { card, planned, pins, counts } = await installReplacementFixture(page);
  const guard = new ControllerGuard();
  card.state.controllerGuard = guard;
  await openReplacementDiscovery(page);
  const originalBoot = card.state.bootId;
  const records = () => card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'));
  await page.getByRole('button', { name: 'Replace GPIO ' + pins[2], exact: true }).click();
  await page.getByRole('button', { name: 'Test replacement', exact: true }).click();
  await expect.poll(() => records().map(r => r.path), { timeout: 8_000 })
    .toEqual(['/api/wiring/candidate', '/api/wiring/activate']);
  const keep = page.getByRole('button', { name: 'Keep this pin', exact: true });
  await expect(keep).toBeVisible({ timeout: 30_000 });
  const pending = guard.status(card.state);
  expect(card.state.bootId).not.toBe(originalBoot);
  expect(card.state.wiringTestActive).toBe(true);
  expect(pending.busy).toBe(true);
  expect(pending.active).toBe(false);
  expect(guard.visits.filter(v => v.action === 'claim' && v.status === 200)).toHaveLength(1);
  await page.screenshot({ path: info.outputPath('replacement-probation.png') });
  const proof = card.state.activationId;
  expect(proof).toBeTruthy();
  await keep.click();
  await expect(page.getByTestId('replacement-status')).toHaveText('GPIO ' + planned[2] + ' saved and verified on the card.');
  expect(records().map(r => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm']);
  expect(records().slice(1).map(r => (r.body as { activationId?: string })?.activationId)).toEqual([proof, proof]);
  expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual([pins[0], pins[1], planned[2], pins[3]]);
  expect(card.state.explicitOutputs?.map(output => output.pixels)).toEqual(counts);
  expect(guard.status(card.state).busy).toBe(false);
  expect(guard.visits.filter(v => v.action === 'take' || v.status >= 400)).toEqual([]);
  expect(card.requests.some(r => r.method === 'POST' && ['/api/config', '/api/clear-project'].includes(r.path))).toBe(false);
  await page.screenshot({ path: info.outputPath('replacement-confirmed.png') });
});

test('a delayed named route keeps its exact replacement through restart even when a second address is fast', async ({ page }, info) => {
  const { card, planned, pins } = await installReplacementFixture(page);
  await openReplacementDiscovery(page);
  let heldUntil = 0;
  let slowReads = 0;
  const writes: string[] = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const { pathname, hostname } = new URL(request.url());
    if (request.method() === 'POST' && pathname.includes('/wiring/')) {
      writes.push(hostname + pathname);
      if (pathname.endsWith('/wiring/activate')) heldUntil = Date.now() + 3500;
    }
    // The same card also answers on its station address. A passive poll
    // must not switch the selected route while we are proving the new boot.
    if (request.method() === 'GET' && hostname === 'lightweaver.local'
        && pathname.endsWith('/status') && Date.now() < heldUntil) {
      slowReads++;
      await new Promise(resolve => setTimeout(resolve, Math.min(1000, heldUntil - Date.now())));
    }
    return route.fallback();
  });
  await page.getByRole('button', { name: 'Replace GPIO 38', exact: true }).click();
  await page.getByRole('button', { name: 'Test replacement', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'Keep this pin', exact: true });
  await expect(confirm).toBeVisible({ timeout: 25000 });
  expect(card.state.wiringTestActive).toBe(true);
  expect(slowReads).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('stable-replacement-route.png') });
  await confirm.click();
  await expect(page.getByTestId('replacement-status')).toHaveText('GPIO 17 saved and verified on the card.');
  expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual([pins[0], pins[1], planned[2], pins[3]]);
  expect(writes).toEqual(['candidate', 'activate', 'confirm'].map(step => 'lightweaver.local/api/wiring/' + step));
});

async function startLayoutPinTest(page: import('@playwright/test').Page) {
  await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Connect this card', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Card settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Layout', exact: true }).first().click();
  await page.getByTestId('mode-wiring').click();
  const target = page.getByRole('group', { name: 'GPIO 17', exact: true })
    .getByRole('button', { name: 'Test this pin', exact: true });
  await expect(target).toBeVisible({ timeout: 6_000 });
  await target.click();
}

test('Layout pin test refuses an unrelated change to the installed design without a write', async ({ page }) => {
  const { card } = await installReplacementFixture(page, { savedComp: true });
  card.state.controllerGuard = new ControllerGuard();
  card.state.projectFingerprint = 'b'.repeat(64);
  await startLayoutPinTest(page);
  await expect(page.getByText('The open project differs from the card beyond pin assignments.', { exact: false })).toBeVisible();
  expect(card.requests.filter(r => r.method === 'POST' && r.path !== '/api/controller')).toEqual([]);
});

for (const [answer, savedComp] of [['No', true], ['Yes', true], ['No', false]] as const) {
  const context = savedComp ? 'with saved GPIO layers' : 'without a stored comp';
  test('Layout pin test returns to the exact four outputs after ' + answer + ' ' + context, async ({ page }, info) => {
    const { card, pins, planned, counts } = await installReplacementFixture(page, { savedComp });
    const guard = new ControllerGuard();
    card.state.controllerGuard = guard;
    const initial = card.state.bootId;
    const records = () => card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'));
    await startLayoutPinTest(page);
    if (!savedComp) {
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')
        .layout?.groupings?.groupings?.[0]?.layers?.length || 0)).toBe(0);
    }
    await expect.poll(() => records().map(r => r.path), { timeout: 8_000 })
      .toEqual(['/api/wiring/candidate', '/api/wiring/activate']);
    const question = page.getByRole('group', { name: 'Is the strip lit?', exact: true });
    await expect(question).toBeVisible({ timeout: 30_000 });
    const proof = card.state.activationId;
    const boot = card.state.bootId;
    expect(proof).toBeTruthy();
    expect(boot).not.toBe(initial);
    expect(card.state.wiringTestActive).toBe(true);
    expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual([pins[0], pins[1], planned[2], pins[3]]);
    expect(guard.status(card.state)).toMatchObject({ active: false, busy: true });
    await page.screenshot({ path: info.outputPath('pin-temporary.png') });
    const cue = page.getByTestId('piece-status');
    await expect(cue).toHaveAttribute('data-follow', 'light-test', { timeout: 2_000 });
    await expect(cue.getByRole('button')).toBeDisabled();
    const row = page.getByRole('group', { name: 'GPIO 17', exact: true });
    await expect(row).toContainText(/testing/i);
    await expect(row).not.toContainText('not on card');
    await expect(page.getByTestId('wire-check')).toBeDisabled();
    await expect(page.getByTestId('wire-colors-check')).toBeDisabled();
    await question.getByRole('button', { name: answer, exact: true }).click();
    await expect(page.getByText(answer === 'No' ? 'Check the wire is on that pin' : 'Pin 17 works.', { exact: false })).toBeVisible({ timeout: 25_000 });
    expect(records().map(r => r.path)).toEqual(['/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/rollback']);
    expect(records().slice(1).map(r => (r.body as { activationId?: string })?.activationId)).toEqual([proof, proof]);
    expect(card.state.wiringTestActive).toBe(false);
    expect(card.state.bootId).not.toBe(boot);
    expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual(pins);
    expect(card.state.explicitOutputs?.map(output => output.pixels)).toEqual(counts);
    expect(guard.status(card.state).busy).toBe(false);
    expect(guard.visits.filter(v => v.action === 'take' || v.status >= 400)).toEqual([]);
    expect(card.requests.some(r => r.method === 'POST' &&
      (r.path.startsWith('/api/stream/') || ['/api/config', '/api/clear-project'].includes(r.path)))).toBe(false);
    await expect(cue).not.toHaveAttribute('data-follow', 'light-test', { timeout: 10_000 });
    await expect(row).not.toContainText(/testing/i);
    await page.screenshot({ path: info.outputPath('pin-rolled-back.png') });
  });
}

test('four occupied slots block a fifth addition but offer a direct replacement', async ({ page }) => {
  const { card } = await installReplacementFixture(page, { timing: 'real' });
  await openReplacementDiscovery(page);
  const pin = page.getByRole('group', { name: 'Eligible LED pins', exact: true })
    .getByRole('button', { name: 'GPIO 17', exact: true })
    .or(page.getByTestId('discovery-pin-map').getByRole('button', { name: 'Pin 17', exact: true }));
  await pin.click();
  await expect(page.getByTestId('discovery-start')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replace GPIO 38', exact: true })).toBeVisible();
  expect(card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'))).toEqual([]);
});

for (const [label, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(label, () => {
    test.use({ viewport, isMobile: label === 'phone', hasTouch: label === 'phone' });
    test('keeps the installed project at four slots after two visibly confirmed replacements and reload', async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      const alternate = label === 'phone';
      const { card, pins, planned, counts, project } = await installReplacementFixture(page, { timing: alternate ? 'fast' : 'real', alternate });
      await openReplacementDiscovery(page);
      const originalOutputs = card.state.explicitOutputs!;
      const originalPatterns = card.state.patterns.map(pattern => pattern.id);
      const mutations = () => card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'));
      for (const index of alternate ? [0, 2] : [2, 3]) {
        await page.getByRole('button', { name: `Replace GPIO ${pins[index]}`, exact: true }).click();
        await expect(page.getByRole('combobox', { name: 'New pin' })).toHaveValue(String(planned[index]));
        await expect(page.getByRole('option', { name: 'GPIO 5', exact: true })).toHaveCount(0);
        await expect(page.getByRole('option', { name: 'GPIO 42', exact: true })).toHaveCount(0);
        const beforeCheck = card.requests.length;
        await page.getByRole('button', { name: 'Test replacement', exact: true }).click();
        const confirm = page.getByRole('button', { name: 'Keep this pin', exact: true });
        await expect(confirm, await page.getByTestId('replacement-flow').textContent() || '').toBeVisible({ timeout: 45_000 });
        // Allow startup reads and the two separate status confirmations, but
        // never a tight loop of hundreds of reads while the card reboots.
        const reads = card.requests.slice(beforeCheck).filter(r => r.path === '/api/status' && r.method === 'GET');
        const spanMs = (reads.at(-1)?.at || 0) - (reads[0]?.at || 0);
        expect(reads.length).toBeLessThanOrEqual(16 + Math.ceil(spanMs / 200));
        await expect(page.getByText(`Check those lights on the strip you moved to GPIO ${planned[index]}.`, { exact: false })).toBeVisible();
        expect(card.state.wiringTestActive).toBe(true);
        expect(card.state.explicitOutputs?.map(output => output.pixels)).toEqual(counts);
        await page.screenshot({ path: testInfo.outputPath(`test-gpio-${planned[index]}.png`) });
        await confirm.click();
        await expect(page.getByTestId('replacement-status')).toHaveText(`GPIO ${planned[index]} saved and verified on the card.`, { timeout: 45_000 });
      }
      expect(card.state.explicitOutputs).toEqual(originalOutputs.map((output, index) => ({ ...output, pin: planned[index] })));
      expect(card.state.projectId).toBe(project.id);
      expect(card.state.patterns.map(pattern => pattern.id)).toEqual(originalPatterns);
      expect(card.state.wiringTestActive).toBe(false);
      expect(card.state.wiringTransactionOpen).toBe(false);
      expect(mutations().map(request => request.path)).toEqual([
        '/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm',
        '/api/wiring/candidate', '/api/wiring/activate', '/api/wiring/confirm',
      ]);
      const stageIndex = card.requests.findIndex(request => request.method === 'POST' && request.path === '/api/wiring/candidate');
      const activateIndex = card.requests.findIndex(request => request.method === 'POST' && request.path === '/api/wiring/activate');
      expect(card.requests.slice(stageIndex + 1, activateIndex).some(request => request.method === 'GET' && request.path === '/api/wiring/status')).toBe(true);
      const candidates = mutations().filter(request => request.path === '/api/wiring/candidate').map(request => (request.body as any).candidate);
      expect(candidates.map(candidate => candidate.led.outputs.length)).toEqual([4, 4]);
      expect(candidates[1].led.outputs.map((output: { pin: number }) => output.pin)).toEqual(planned);
      expect(card.requests.some(request => request.method === 'POST' && ['/api/config', '/api/clear-project'].includes(request.path))).toBe(false);
      await expect.poll(() => page.evaluate(() => {
        const draft = JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}');
        return draft.portRoles.filter((role: { role: string }) => role.role === 'strip')
          .map((role: { pin: number }) => role.pin);
      })).toEqual([...planned].sort((a, b) => a - b));
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}')
        .portRoles.find((role: { pin: number }) => role.pin === 15).pixelCount)).toBe(11);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: `Replace GPIO ${planned[0]}`, exact: true })).toBeVisible();
      for (const pin of pins.filter(pin => !planned.includes(pin))) {
        await expect(page.getByRole('button', { name: `Replace GPIO ${pin}`, exact: true })).toHaveCount(0);
      }
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('lw_autosave_v3') || '{}').layout.wiring.outputs
        .map((output: { pin: number }) => output.pin))).toEqual(planned);
    });
  });
}

test('an unverified card pin menu cannot stage a replacement', async ({ page }) => {
  const { card } = await installReplacementFixture(page, { capabilities: false });
  await openReplacementDiscovery(page);
  await page.getByRole('button', { name: 'Replace GPIO 38', exact: true }).click();
  await expect(page.getByText('Studio has no verified pin list for this card.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Test replacement', exact: true })).toBeDisabled();
  expect(card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'))).toEqual([]);
});

test('cancel leaves storage alone and rejected or expired tests recover the working outputs', async ({ page }) => {
  const { card, pins } = await installReplacementFixture(page);
  await openReplacementDiscovery(page);
  const choose = page.getByRole('button', { name: 'Replace GPIO 38', exact: true });
  const testReplacement = page.getByRole('button', { name: 'Test replacement', exact: true });
  const restore = page.getByRole('button', { name: 'Restore previous setup', exact: true });
  const keep = page.getByRole('button', { name: 'Keep this pin', exact: true });
  const mutations = () => card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'));
  await choose.click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(choose).toBeVisible();
  expect(mutations()).toEqual([]);

  await choose.click();
  card.refuse('/api/wiring/candidate', { status: 422, body: { ok: false, error: 'Candidate refused by card' } });
  await testReplacement.click();
  await expect(page.getByRole('alert').getByText('Candidate refused by card', { exact: false })).toBeVisible();
  expect(mutations().map(request => request.path)).toEqual(['/api/wiring/candidate']);

  await testReplacement.click();
  await expect(keep).toBeVisible();
  await restore.click();
  await expect(page.getByTestId('replacement-status')).toHaveText('The card confirmed its previous setup.');
  expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual(pins);
  expect(mutations().at(-1)?.path).toBe('/api/wiring/rollback');

  await testReplacement.click();
  await expect(keep).toBeVisible();
  card.expireWiringProbation();
  await keep.click();
  await expect(page.getByText('The card no longer verifies the tested outputs.', { exact: false })).toBeVisible();
  await restore.click();
  await expect(page.getByTestId('replacement-status')).toHaveText('The card confirmed its previous setup.');
  expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual(pins);
  expect(mutations().some(request => request.path === '/api/wiring/confirm')).toBe(false);
  expect(await page.evaluate(cardId => JSON.parse(localStorage.getItem('lw_port_roles_v1:' + cardId) || '[]')
    .filter((entry: { role: string }) => entry.role === 'strip').map((entry: { pin: number }) => entry.pin), card.state.cardId)).toEqual(pins);
});

test('the known legacy release verifies a replacement even if its confirmation reply is lost', async ({ page }) => {
  const { card } = await installReplacementFixture(page, { legacy: true });
  await openReplacementDiscovery(page);
  await page.getByRole('button', { name: 'Close light check' }).click();
  await page.goto('/#screen=discovery&installer=1&replace=38&pin=17', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('combobox', { name: 'New pin' })).toHaveValue('17');
  await expect(page.getByRole('option', { name: 'GPIO 5', exact: true })).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'GPIO 39', exact: true })).toHaveCount(1);
  expect(card.requests.filter(request => request.method === 'POST' && request.path === '/api/beacon/port')).toEqual([]);
  await page.getByRole('button', { name: 'Test replacement', exact: true }).click();
  const keep = page.getByRole('button', { name: 'Keep this pin', exact: true });
  await expect(keep).toBeVisible();
  card.respondThenDrop('/api/wiring/confirm');
  await keep.click();
  await expect(page.getByTestId('replacement-status')).toHaveText('GPIO 17 saved and verified on the card.');
  expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual([15, 16, 17, 41]);
  expect(card.requests.filter(request => request.method === 'POST' && request.path === '/api/wiring/confirm')).toHaveLength(1);
});

test.describe('phone with a Wi-Fi interruption', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('losing the card before confirmation explains what happened and allows restore', async ({ page }) => {
    const { card, pins } = await installReplacementFixture(page);
    await openReplacementDiscovery(page);
    await page.getByRole('button', { name: 'Replace GPIO 38', exact: true }).tap();
    await page.getByRole('button', { name: 'Test replacement', exact: true }).tap();
    const keep = page.getByRole('button', { name: 'Keep this pin', exact: true });
    await expect(keep).toBeVisible();

    card.goOffline();
    await keep.tap();
    const alert = page.getByTestId('replacement-error');
    await expect(alert).toHaveText('Studio verified the light test, then lost contact before sending confirmation. Keep the card powered. Reconnect to the card’s network, then choose Restore previous setup.');
    expect(card.requests.filter(request => request.method === 'POST' && request.path === '/api/wiring/confirm')).toEqual([]);
    expect(await page.evaluate(cardId => JSON.parse(localStorage.getItem('lw_port_roles_v1:' + cardId) || '[]')
      .filter((entry: { role: string }) => entry.role === 'strip').map((entry: { pin: number }) => entry.pin), card.state.cardId)).toEqual(pins);

    card.goOnline();
    await page.getByRole('button', { name: 'Restore previous setup', exact: true }).tap();
    await expect(page.getByTestId('replacement-status')).toHaveText('The card confirmed its previous setup.');
    expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual(pins);
    expect(card.requests.filter(request => request.method === 'POST' && request.path === '/api/wiring/rollback')).toHaveLength(1);
  });
});

test.describe('phone from Card Home', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('direct replacement links return to the current slots after saving and reopening', async ({ page }) => {
    const { card, planned, project } = await installReplacementFixture(page);
    await page.goto('/#screen=card&section=setup', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Connect this card', exact: true }).tap();
    await page.goto('/#screen=card&section=overview');
    const link = page.getByTestId('fact-outputs').getByRole('link', { name: 'Replace GPIO 38', exact: true });
    const writes = () => card.requests.filter(request => request.method === 'POST' && request.path.startsWith('/api/wiring/'));

    const overlay = page.getByTestId('card-setup-overlay');
    const slots = overlay.getByTestId('replacement-slots');
    await openCardSettings(page);
    await link.tap();
    await expect(page.getByRole('combobox', { name: 'New pin' })).toHaveValue('17');
    expect(writes()).toEqual([]);
    for (const [from, to] of [[38, 17], [41, 18]]) {
      if (from === 41) await page.getByRole('button', { name: 'Replace GPIO 41', exact: true }).tap();
      await expect(page.getByRole('combobox', { name: 'New pin' })).toHaveValue(String(to));
      await page.getByRole('button', { name: 'Test replacement', exact: true }).tap();
      await page.getByRole('button', { name: 'Keep this pin', exact: true }).tap();
      await expect(page.getByTestId('replacement-status')).toHaveText(`GPIO ${to} saved and verified on the card.`);
      await expect(slots.getByRole('heading', { name: 'Configured pins' })).toBeFocused();
      await expect(slots.getByRole('listitem')).toHaveCount(4);
      await expect(overlay.getByRole('button', { name: `Test GPIO ${from}`, exact: true })).toHaveCount(0);
      await expect(overlay.getByRole('button', { name: `Replace GPIO ${from}`, exact: true })).toHaveCount(0);
      await expect(overlay.getByTestId(`discovery-probe-${to}`)).toHaveCount(1);

      if (from === 38) {
        await slots.getByRole('button', { name: 'Test GPIO 17', exact: true }).tap();
        await expect(overlay.getByRole('heading', { name: 'Did the strip on GPIO 17 light up?', exact: true })).toBeFocused();
        await expect(overlay.getByRole('button', { name: 'Yes', exact: true })).toBeEnabled();
        await expect(overlay.getByRole('button', { name: 'Stop lights', exact: true })).toBeInViewport();
        await overlay.getByRole('button', { name: 'Try another pin', exact: true }).tap();
        await expect(slots.getByRole('listitem')).toHaveCount(4);
        expect(writes()).toHaveLength(3);
      }
    }

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(slots.getByRole('button', { name: 'Replace GPIO 18', exact: true })).toBeVisible({ timeout: 5000 });
    await expect(slots.getByRole('button', { name: 'Replace GPIO 38', exact: true })).toHaveCount(0);
    await expect(slots.getByRole('button', { name: 'Replace GPIO 41', exact: true })).toHaveCount(0);
    expect(card.state.explicitOutputs?.map(output => output.pin)).toEqual(planned);
    expect(card.state.projectId).toBe(project.id);
    const writesAfterSaving = writes().length;

    await page.goBack();
    await expect(page).toHaveURL(/#screen=card&section=overview$/);
    await expect(page.getByRole('dialog', { name: 'Find my strips' })).toHaveCount(0);
    await page.goForward();
    await expect(slots.getByRole('button', { name: 'Replace GPIO 18', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Close light check', exact: true }).tap();
    await page.goto('/#screen=discovery&replace=38');
    await expect(page.getByText('This pin is not configured on the connected card.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Test replacement', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show configured outputs', exact: true }).press('Enter');
    await expect(slots.getByRole('heading', { name: 'Configured pins' })).toBeFocused();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(slots.getByRole('button', { name: 'Replace GPIO 18', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Close light check', exact: true }).tap();
    await page.goto('/#screen=discovery&replace=18&pin=21');
    await expect(page.getByRole('combobox', { name: 'New pin' })).toHaveValue('21');
    await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(slots.getByRole('heading', { name: 'Configured pins' })).toBeFocused();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(slots.getByRole('button', { name: 'Replace GPIO 18', exact: true })).toBeVisible();
    expect(writes()).toHaveLength(writesAfterSaving);
  });
});
