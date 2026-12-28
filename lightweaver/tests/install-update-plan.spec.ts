import { test, expect } from '@playwright/test';
import { encodeFirmwareVersionStamp } from '../../packages/installer-core/src/firmware-stamp.js';

// The install screen used to state only the firmware it was about to write. This
// covers the sentence that answers the question an owner is actually asking:
// what is on this card now, and which way does installing move it.
const CARD_ID = 'lw-plan-test';

async function openInstall(page: any, identity: object | null) {
  await page.addInitScript((card) => {
    localStorage.clear();
    if (card) localStorage.setItem('lw_card_identity_v1', JSON.stringify(card));
  }, identity);
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible({ timeout: 15_000 });
}

function remembered(buildNumber: number, buildId = 'b'.repeat(40)) {
  return {
    version: 1,
    id: CARD_ID,
    name: 'Plan test card',
    hostname: '',
    address: '',
    firmwareVersion: '1.0.0',
    buildId,
    buildNumber,
    acknowledgedAt: '2026-08-07T00:00:00.000Z',
  };
}

// The manifest the site serves is the target; the number in it is whatever the
// last signed release published, so the test reads it rather than hard-coding.
// Read OUT of the page: addInitScript re-runs on every navigation and clears
// storage, so the seeded identity has to be right before the first load.
async function availableRelease(request: any) {
  const manifest = await (await request.get('/firmware/release-manifest.json')).json();
  return {
    buildNumber: manifest.buildNumber as number,
    firmwareVersion: manifest.firmwareVersion as string,
  };
}

test('an older card is told which build it is on and which build it is getting', async ({ page, request }) => {
  const target = await availableRelease(request);
  await openInstall(page, remembered(1));
  const plan = page.getByTestId('install-update-plan');
  await expect(plan).toBeVisible();
  await expect(plan).toContainText('Last known firmwareBuild 1');
  await expect(plan).toContainText(`Build ${target.buildNumber}`);
  await expect(plan).not.toContainText('This will update the card');
});

// The case that matters most: reinstalling the build already on the card still
// wipes it, and must never read as an upgrade.
test('reinstalling the same build says so instead of implying an upgrade', async ({ page, request }) => {
  const target = await availableRelease(request);
  await openInstall(page, remembered(target.buildNumber));

  const plan = page.getByTestId('install-update-plan');
  await expect(plan).toContainText('Matches the last known build. Reinstalling still erases the card.');
  await expect(plan).not.toContainText('updates it to');
});

test('every setup step is clickable so an already-installed card can skip ahead or go back', async ({ page, request }) => {
  const target = await availableRelease(request);
  await openInstall(page, remembered(target.buildNumber));
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible();

  for (const label of ['Connect card', 'Install safely', 'Set up card', 'Check lights']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeEnabled();
  }

  await page.getByRole('button', { name: 'Set up card', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();

  await page.getByRole('button', { name: 'Check lights', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check lights' })).toBeVisible();

  await page.getByRole('button', { name: 'Install safely', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible();

  await page.getByRole('button', { name: 'Connect card', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect card', exact: true })).toHaveAttribute('aria-current', 'step');
});

test('a card running newer firmware is warned it is going backwards', async ({ page }) => {
  await openInstall(page, remembered(999999));
  const plan = page.getByTestId('install-update-plan');
  await expect(plan).toContainText('older than the last known build');
  await expect(plan).toHaveClass(/is-downgrade/);
});

// Never let the target read as the answer to "what is on it".
test('a card this browser has never met is reported as unknown', async ({ page, request }) => {
  const target = await availableRelease(request);
  await page.addInitScript((cardId) => {
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: { loader: {}, transport: { disconnect: async () => true } },
      hardware: {
        cardId, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
        flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
      },
    });
  }, CARD_ID);
  await openInstall(page, null);
  const plan = page.getByTestId('install-update-plan');
  await expect(plan).toContainText('Current firmwareNot checked yet');
  await expect(plan).toContainText(`Build ${target.buildNumber}`);
  await expect(page.locator('.install-card-check')).toContainText(`Official Lightweaver ${target.firmwareVersion}`);
  await expect(page.locator('.install-card-check')).toContainText('Current firmware');
  await expect(page.locator('.install-intro .install-release.ready')).toHaveCount(0);
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText(CARD_ID);
  await expect(plan).toContainText('Current firmwareUnknown');
  await expect(plan.getByText(/unknown/i)).toHaveCount(1);
  await expect(plan).not.toContainText('No boot firmware detected');
  await expect(page.getByRole('button', { name: 'Set up card', exact: true })).toBeEnabled();
});

// The live screen printed official 1.1.30, "already on 1.1.30", and then
// "Installed firmware v1.1.15" for the same build. One status, no second version.
test('USB discovery names the card and does not print a second firmware version', async ({ page, request }) => {
  const target = await availableRelease(request);
  await page.addInitScript(({ card }) => {
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(card));
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: {
        loader: {},
        transport: { disconnect: async () => true },
      },
      hardware: {
        cardId: card.id,
        chipName: 'ESP32-S3',
        chipDescription: 'ESP32-S3',
        flashSize: '16MB',
        flashBytes: 16 * 1024 * 1024,
      },
    });
  }, { card: { ...remembered(target.buildNumber), firmwareVersion: '9.9.9' } });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Find connected card' }).click();

  const identity = page.getByTestId('install-card-identity');
  await expect(identity).toContainText(CARD_ID);
  await expect(identity).toContainText('ESP32-S3 · 16 MB');
  await expect(page.locator('.install-card-check')).toContainText('Current firmware');
  await expect(page.locator('.install-card-check')).toContainText(`Official Lightweaver ${target.firmwareVersion}`);
  await expect(identity).not.toContainText('Installed firmware');
  await expect(identity).not.toContainText('Current firmware');
  await expect(page.locator('body')).not.toContainText('9.9.9');
  // The test loader identified the chip. It did not return a firmware
  // identity. A matching serial number alone cannot confirm the old build.
  const plan = page.getByTestId('install-update-plan');
  await expect(plan).toContainText('Current firmwareUnknown');
  await expect(plan).not.toContainText(/already on the card|Matches the last known build/);
  await expect(page.getByTestId('footer-firmware-status')).toHaveAttribute('data-state', 'disconnected');
});

// Find Connected Card already named the bench firmware. The footer used to keep
// saying "Card firmware unknown" because it only trusted a live Wi-Fi link and
// treated buildId "dev" as malformed.
test('after Find Connected Card the footer names the same bench firmware the panel just showed', async ({ page, request }) => {
  const manifest = await (await request.get('/firmware/release-manifest.json')).json();
  await page.addInitScript(({ card }) => {
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(card));
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: {
        loader: {},
        transport: { disconnect: async () => true },
      },
      hardware: {
        cardId: card.id,
        chipName: 'ESP32-S3',
        chipDescription: 'ESP32-S3',
        flashSize: '16MB',
        flashBytes: 16 * 1024 * 1024,
        source: 'usb-runtime',
        buildId: 'dev',
        buildNumber: 0,
      },
    });
  }, { card: remembered(1729) });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Find connected card' }).click();

  await expect(page.getByTestId('footer-firmware-status')).toHaveAccessibleName(new RegExp(`Update ready.*Card firmware dev → ${manifest.buildNumber} · USB verified`));
  await expect(page.getByTestId('footer-firmware-status')).not.toContainText('unknown');
});

// Once a signed preserving update ticket is published for the current release,
// a USB-identified card is offered that update instead of the destructive
// install plan — so the proven-semver recommendation is read off the preserving
// panel here. `describeFirmwareUpdate`'s usb-flash semver branch keeps its own
// coverage in src/lib/firmwareUpdatePlan.test.js.
test('USB flash identity outranks remembered firmware and clearly recommends a proven semver update', async ({ page, request }) => {
  const manifest = await (await request.get('/firmware/release-manifest.json')).json();
  await page.addInitScript(({ card }) => {
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(card));
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: { loader: {}, transport: { disconnect: async () => true } },
      hardware: {
        cardId: card.id, chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
        flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
        firmwareVersion: '1.1.1', buildId: '1366faf23a29a815044bae2e50405ff14b424e42',
        source: 'usb-flash',
      },
    });
  }, { card: remembered(1198, 'a'.repeat(40)) });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();

  const identity = page.getByTestId('install-card-identity');
  await expect(identity).toContainText(CARD_ID);
  await expect(identity).not.toContainText('v1.0.0');
  await expect(identity).not.toContainText('Installed firmware');

  const panel = page.getByTestId('preserving-update-panel');
  await expect(panel.getByRole('heading', { name: 'On this card' })).toBeVisible();
  await expect(panel).toContainText('1.1.1 · Build 1366faf23a29');
  await expect(panel).toContainText(`${manifest.firmwareVersion} · Build ${manifest.buildNumber}`);
  await expect(panel).not.toContainText('replaces it with');
  // The destructive plan must not also be on screen offering the erasing path.
  await expect(page.getByTestId('install-update-plan')).toHaveCount(0);
});

test('Find explains a denied serial open without trying a bootloader reset or closing the port', async ({ page }) => {
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());
  await page.addInitScript(() => {
    localStorage.clear();
    const counts = (window as any).__denied = { prompt: 0, opens: 0, closes: 0 };
    const port = {
      getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
      open: async () => { counts.opens++; throw new DOMException('Blocked', 'SecurityError'); },
      close: async () => { counts.closes++; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {
      getPorts: async () => [port], requestPort: async () => { counts.prompt++; return port; },
    } });
  });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByText(/permission to open this USB card/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__denied)).toEqual({ prompt: 0, opens: 1, closes: 0 });
  await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
});

test('a rejected USB open never closes an unowned port or blocks the next Find', async ({ page }) => {
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const attempts = await page.evaluate(async () => {
    const { connectESP } = await import('/src/lib/flash.js');
    const { serialPortCleanupState } = await import('/src/lib/flashConnection.js');
    const results = [];
    for (const name of ['NotFoundError', 'InvalidStateError', 'SecurityError']) {
      let opens = 0;
      let closes = 0;
      const port = {
        getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
        async open() { opens++; throw new DOMException('Unavailable', name); },
        async close() { closes++; throw new DOMException('Not open', 'InvalidStateError'); },
      };
      for (const attempt of [1, 2]) {
        const error = await connectESP({ port }).then(() => null, error => error);
        results.push({ name, attempt, opens, closes, lease: serialPortCleanupState(port), code: error?.code });
      }
    }
    return results;
  });
  expect(attempts).toHaveLength(6);
  for (const row of attempts) {
    expect(row, row.name).toMatchObject({ opens: row.attempt, closes: 0, lease: '', code: 'usb-open-failed' });
  }
});

for (const previous of ['new', 'remembered']) {
  test(`an erased boot area stays on the inspected USB connection without another reset or port open (${previous})`, async ({ page }) => {
    await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());
    await page.addInitScript(saved => {
      localStorage.clear();
      if (saved) localStorage.setItem('lw_card_identity_v1', JSON.stringify(saved));
      const w = window as any;
      const log = w.__erased = { reads: [] as number[], disconnects: 0, opens: 0, writes: 0 };
      const port = { open: async () => { log.opens++; }, close: async () => {} };
      Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
      w.__LW_CONNECT_ESP_FOR_TEST__ = async () => { throw new Error('Unexpected second ROM connection'); };
      w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
        probeCurrentRuntime: true,
        connection: {
          loader: {
            readFlash: async (address: number, size: number) => {
              log.reads.push(address);
              return new Uint8Array(size).fill(0xff);
            },
            writeFlash: async () => { log.writes++; },
          },
          transport: { device: port, disconnect: async () => { log.disconnects++; } },
        },
        hardware: { cardId: 'lw-b0fe81f61b44', chipName: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
      });
    }, previous === 'remembered' ? { ...remembered(1729), id: 'lw-b0fe81f61b44' } : null);
    await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Find connected card' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__erased), { timeout: 5000 })
      .toEqual({ reads: [0, 0x8000, 0x10000], disconnects: 0, opens: 0, writes: 0 });
    await expect(page.getByTestId('install-card-identity')).toContainText('lw-b0fe81f61b44');
    await expect(page.getByRole('checkbox', { name: /I understand this will erase/ })).not.toBeChecked();
    await expect(page.getByRole('button', { name: /Erase card/ })).toBeDisabled();
    const plan = page.getByTestId('install-update-plan');
    if (process.env.LW_CARD_SHOTS) await page.screenshot({ path: test.info().outputPath('installer-' + previous + '.png'), fullPage: true });
    await expect(plan).toContainText('No boot firmware detected', { timeout: 2500 });
    await expect(plan).not.toContainText(/Unknown|1729|already on the card|This will update/i);
    await expect(page.getByRole('heading', { name: 'USB card confirmed', level: 2 })).toBeVisible();
    await expect(page.getByTestId('card-link-status')).toContainText('No Wi-Fi link');
    await expect(page.getByTestId('footer-firmware-status')).not.toContainText(/unknown|1729/i);
    await expect(page.getByTestId('preserving-update-panel')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change connected card' })).toBeEnabled();
    for (const name of ['Set up card', 'Check lights']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeDisabled({ timeout: 2000 });
    }
  });
}

test('a failed ROM recheck after a silent application releases the same port for a clean retry', async ({ page }) => {
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());
  await page.addInitScript(() => {
    localStorage.clear();
    const w = window as any;
    const events: string[] = w.__recheckEvents = [];
    const port = { open: async () => { events.push('app'); }, close: async () => { events.push('app closed'); } };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    w.__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      probeCurrentRuntime: true,
      connection: { loader: {}, transport: { device: port, disconnect: async () => { events.push('first closed'); } } },
      hardware: { cardId: 'lw-b0fe81f61b44', chipName: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
    });
    let first = true;
    w.__LW_CONNECT_ESP_FOR_TEST__ = async ({ port: selected }: any) => {
      if (selected !== port) throw new Error('Port changed');
      events.push('recheck');
      return {
        loader: {
          chip: { CHIP_NAME: 'ESP32-S3', readMac: async () => '44:1b:f6:81:fe:b0' },
          detectFlashSize: async () => {
            if (first) { first = false; throw new Error('Flash size unavailable'); }
            return '16MB';
          },
        },
        transport: { device: port, disconnect: async () => { events.push('recheck closed'); } },
      };
    };
  });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  const find = page.getByRole('button', { name: 'Find connected card' });
  await find.click();
  await expect(page.getByText('Flash size unavailable').first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).__recheckEvents))
    .toEqual(['first closed', 'app', 'app closed', 'recheck', 'recheck closed']);
  await expect(page.getByRole('button', { name: /Erase card/ })).toHaveCount(0);
  await find.click();
  await expect(page.getByTestId('install-card-identity')).toContainText('lw-b0fe81f61b44');
  await expect(page.getByRole('button', { name: /Erase card/ })).toBeDisabled();
});

test('a USB version stamp keeps an unavailable update on the preserving path through retry', async ({ page }) => {
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());
  let tickets = 0;
  const images: string[] = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path.endsWith('.bin')) images.push(path);
  });
  await page.route('**/firmware-update-ticket.sig', route => {
    tickets += 1;
    return tickets === 1 ? route.fulfill({ status: 503, body: 'Try later' }) : route.continue();
  });
  const stamp = encodeFirmwareVersionStamp({ firmwareVersion: '1.1.1', buildId: 'a'.repeat(40), buildNumber: 1198 });
  await page.addInitScript(record => {
    localStorage.clear();
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    const bytes = new Uint8Array(4096);
    bytes.set(record, 288);
    (window as any).__findCalls = 0;
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
      (window as any).__findCalls += 1;
      return {
        connection: { loader: { readFlash: async () => bytes }, transport: { disconnect: async () => true } },
        hardware: {
          cardId: 'lw-b0fe81f61b44', chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
          flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
        },
      };
    };
  }, Array.from(stamp));
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  const panel = page.getByTestId('preserving-update-panel');
  await expect(panel.getByTestId('install-card-identity')).toContainText('1.1.1 · Build 1198');
  await expect(panel).toContainText('Update unavailable');
  await expect(page.getByTestId('install-update-plan')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Erase card|Start preserving update/ })).toHaveCount(0);
  await expect(page.getByText('Factory reset and reinstall', { exact: true })).toBeHidden();
  await panel.getByRole('button', { name: 'Retry official firmware' }).click();
  await expect(panel).toContainText('Verified official update');
  await expect(panel.getByRole('button', { name: 'Start preserving update' })).toBeDisabled();
  await expect(panel.getByRole('checkbox', { name: /selected USB card/i })).not.toBeChecked();
  expect(tickets).toBe(2);
  expect(images).toEqual([expect.stringMatching(/-factory\.bin$/)]);
  expect(await page.evaluate(() => (window as any).__findCalls)).toBe(1);
});

test('stored app0 bytes with an unproven boot slot never become current firmware or a preserving update', async ({ page }) => {
  const previous = { ...remembered(2070), id: 'lw-301bd5a172e0' };
  await page.addInitScript(card => {
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify(card));
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: { loader: {}, transport: { disconnect: async () => true } },
      hardware: {
        cardId: card.id, chipName: 'ESP32-S3', flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
        firmwareVersion: '1.1.42', buildId: '64b1f5da6725d472d54e59cfa8352c8b0bf864d9',
        buildNumber: 2070, source: 'usb-app0-image',
      },
    });
  }, previous);
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-update-plan')).toContainText('Current firmwareUnknown');
  await expect(page.getByTestId('preserving-update-panel')).toHaveCount(0);
  const footer = page.getByTestId('footer-firmware-status');
  await expect(footer).toHaveAttribute('data-state', 'disconnected');
  await expect(footer).toContainText('Latest firmware');
  await expect(footer).not.toContainText('2070');
  // Opening Setup must not silently set a newer target than the board
  // last ran. Require a fresh exact match before setup can continue.
  await page.getByRole('button', { name: 'Set up card', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible({ timeout: 3500 });
  const setup = await page.evaluate(async () => (await import('/src/lib/cardCommissioningFlow.js')).readCardCommissioning());
  expect(setup).toMatchObject({
    stage: 'set-up-card',
    installTarget: { id: previous.id, buildId: previous.buildId, firmwareVersion: previous.firmwareVersion },
    expectedCard: { id: previous.id, buildId: previous.buildId, firmwareVersion: previous.firmwareVersion },
    cardAcknowledgedAt: null,
  });
});

test('LAN connection explains and releases an active USB inspection before any status probe', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    (window as any).__usbInspectionDisconnects = 0;
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: {
        loader: {},
        transport: {
          disconnect: async () => {
            (window as any).__usbInspectionDisconnects += 1;
            return true;
          },
        },
      },
      hardware: {
        cardId: 'lw-b0fe81f61b44', chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
        flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
      },
    });
  });
  let statusProbes = 0;
  await page.route('http://lightweaver.local/api/status', route => {
    statusProbes += 1;
    return route.abort();
  });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText('lw-b0fe81f61b44');
  statusProbes = 0;

  await page.getByRole('button', { name: 'Connect Lightweaver' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect Lightweaver' });
  await expect(dialog.getByRole('heading', { name: 'Card is in USB install mode' })).toBeVisible();
  await expect(dialog).toContainText('Its Wi-Fi is temporarily off.');
  await expect(dialog).toContainText('This does not mean its firmware is out of date.');
  await expect(dialog.getByRole('button', { name: 'Continue firmware update' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Restart card for Wi-Fi connection' })).toBeVisible();
  await expect(dialog.locator('.card-condition-choices')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Blank or not responding' })).toHaveCount(0);
  await expect(dialog).not.toContainText('Studio could not reach the card directly');
  expect(statusProbes).toBe(0);

  await dialog.getByRole('button', { name: 'Restart card for Wi-Fi connection' }).click();
  await expect(dialog).toContainText('Card restarted. Its Wi-Fi may take a moment.');
  await expect.poll(() => page.evaluate(() => (window as any).__usbInspectionDisconnects)).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Find card already on Wi-Fi' })).toBeVisible();
  await expect(page.getByTestId('install-card-identity')).toHaveCount(0);
  expect(statusProbes).toBe(0);
});

test('opening Set up card releases the USB loader so the card application can restart', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    (window as any).__usbSetupRelease = { resets: 0, disconnects: 0, reads: 0 };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => ({
      connection: {
        loader: {
          chip: { CHIP_NAME: 'ESP32-S3' },
          readFlash: async () => {
            (window as any).__usbSetupRelease.reads += 1;
            await new Promise(resolve => setTimeout(resolve, 50));
            return new Uint8Array(0x10000);
          },
          writeReg: async () => { (window as any).__usbSetupRelease.resets += 1; },
        },
        transport: {
          setDTR: async () => {},
          disconnect: async () => { (window as any).__usbSetupRelease.disconnects += 1; },
        },
      },
      hardware: {
        cardId: 'lw-301bd5a172e0', chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
        flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
      },
    });
  });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByTestId('install-card-identity')).toContainText('lw-301bd5a172e0');
  await expect(page.getByTestId('install-card-installed-firmware')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__usbSetupRelease.reads)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(async () => (await import('/src/lib/usbInspection.js')).getActiveUsbInspection()?.cardId)).toBe('lw-301bd5a172e0');

  await page.getByRole('button', { name: 'Set up card', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__usbSetupRelease.resets)).toBe(4);
  await expect.poll(() => page.evaluate(() => (window as any).__usbSetupRelease.disconnects)).toBe(1);
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  const setupFlow = await page.evaluate(async () => (await import('/src/lib/cardCommissioningFlow.js')).readCardCommissioning());
  expect(setupFlow).toMatchObject({
    installTarget: { id: 'lw-301bd5a172e0' },
    expectedCard: null,
    cardAcknowledgedAt: null,
  });
});

for (const failure of ['read-error', 'incomplete-read'] as const) {
  test(`failed USB firmware ${failure} releases the held card and requires a fresh chooser before any write`, async ({ page }) => {
    await page.addInitScript(({ failure }) => {
      localStorage.clear();
      (window as any).__failedUsbRead = { finds: 0, resets: 0, disconnects: 0, writes: 0, restoredTimeout: false };
      Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
      (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = async () => {
        const state = (window as any).__failedUsbRead;
        state.finds += 1;
        const loader = {
          FLASH_READ_TIMEOUT: 100_000,
          readFlash: async (_address: number, size: number) => {
            if (state.finds === 1) {
              if (failure === 'read-error') throw new Error('USB read timed out');
              return new Uint8Array(4);
            }
            return new Uint8Array(size).fill(0xff);
          },
          flashBegin: async () => { state.resets += 1; },
          flashFinish: async () => { state.resets += 1; },
          writeFlash: async () => { state.writes += 1; },
        };
        if (state.finds === 1) state.firstLoader = loader;
        return {
          connection: { loader, transport: { disconnect: async () => { state.disconnects += 1; } } },
          hardware: { cardId: 'lw-301bd5a172e0', chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
            flashSize: '16MB', flashBytes: 16 * 1024 * 1024 },
        };
      };
    }, { failure });
    await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Find connected card' }).click();
    await expect(page.getByText(/USB firmware inspection stopped after a read error/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__failedUsbRead.disconnects)).toBe(1);
    expect(await page.evaluate(() => (window as any).__failedUsbRead.firstLoader.FLASH_READ_TIMEOUT)).toBe(100_000);
    await expect(page.getByTestId('install-card-identity')).toHaveCount(0);
    await expect(page.getByTestId('preserving-update-panel')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Erase card and install/i })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__failedUsbRead.writes)).toBe(0);
    await page.getByRole('button', { name: 'Find connected card' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__failedUsbRead.finds)).toBe(2);
  });
}

test('Set up card waits for a pending USB find before a loader can be left behind', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    (window as any).__pendingUsbFind = { disconnects: 0, finish: null };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: {} });
    (window as any).__LW_FIND_INSTALL_CARD_FOR_TEST__ = () => new Promise(resolve => {
      (window as any).__pendingUsbFind.finish = () => resolve({
        connection: {
          loader: {},
          transport: { disconnect: async () => { (window as any).__pendingUsbFind.disconnects += 1; } },
        },
        hardware: {
          cardId: 'lw-301bd5a172e0', chipName: 'ESP32-S3', chipDescription: 'ESP32-S3',
          flashSize: '16MB', flashBytes: 16 * 1024 * 1024,
        },
      });
    });
  });
  await page.goto('/#screen=flash&mode=install', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Find connected card' }).click();
  await expect(page.getByRole('button', { name: 'Checking this card…' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up card', exact: true })).toBeDisabled();
  await page.evaluate(() => (window as any).__pendingUsbFind.finish());
  await expect(page.getByTestId('install-card-identity')).toContainText('lw-301bd5a172e0');
  await page.getByRole('button', { name: 'Set up card', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__pendingUsbFind.disconnects)).toBe(1);
  await expect(page.getByRole('heading', { name: 'Set up card' })).toBeVisible();
  const setupFlow = await page.evaluate(async () => (await import('/src/lib/cardCommissioningFlow.js')).readCardCommissioning());
  expect(setupFlow).toMatchObject({ installTarget: { id: 'lw-301bd5a172e0' }, expectedCard: null });
});

// F11 — a browser that remembers a configured card (identity AND the host it
// last reached, as the card-state-matrix spec's seedKnownCard does) must not
// headline the destructive factory installer while the card link is still
// settling a few seconds after e.g. a power cycle. Real bug: Adrian opened
// #screen=card&section=install while the card was still reconnecting and saw
// "Install Lightweaver … erases the card's Wi-Fi, its piece and its
// settings" with "Find connected card" as primary, when the card was in fact
// about to answer as update-capable.
const SETTLING_CARD_ID = 'lw-f11-settling';

async function seedRememberedCardWithHost(page: any) {
  await page.addInitScript(({ id }) => {
    localStorage.clear();
    localStorage.setItem('lw_card_identity_v1', JSON.stringify({
      version: 1, id, name: 'F11 card', hostname: '', address: '',
      firmwareVersion: '1.0.0', buildId: 'c'.repeat(40), buildNumber: 1,
      acknowledgedAt: '2026-08-07T00:00:00.000Z',
    }));
    // The real storage key `readStoredCardHost` reads is `lw_chip_card_host`
    // (see src/lib/cardConnection.js CARD_HOST_STORAGE_KEY); `lw_card_host`
    // is set alongside it to match the matrix spec's seedKnownCard exactly.
    localStorage.setItem('lw_card_host', 'lightweaver.local');
    localStorage.setItem('lw_chip_card_host', 'lightweaver.local');
  }, { id: SETTLING_CARD_ID });
}

function settlingCardStatus() {
  return {
    app: 'Lightweaver', provisioningContractVersion: 1,
    cardId: SETTLING_CARD_ID, bootId: 'boot-f11', projectHead: 'a'.repeat(64), projectFingerprint: 'b'.repeat(64),
    projectId: 'lwproj-f11', projectRevision: 1,
    firmwareVersion: '1.0.0', buildId: 'c'.repeat(40), buildNumber: 1,
    runtimePhase: 'ready', knownGoodProject: true, commandReady: true,
    outputReady: true, playbackReady: true,
    capabilities: { firmwareUpdate: { version: 1, network: true, softwareGrant: true } },
  };
}

test('a remembered card headlines Checking card while the link settles, then the preserving update once it answers', async ({ page }) => {
  await seedRememberedCardWithHost(page);
  // Count the offline interval from the first probe. Bundling and
  // navigation happen before Studio can ask the card anything.
  let firstProbe: number | undefined;
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => {
    firstProbe ??= performance.now();
    if (performance.now() - firstProbe < 3000) return route.abort();
    if (route.request().url().includes('/api/status')) return route.fulfill({ json: settlingCardStatus() });
    return route.abort();
  });

  await page.goto('/#screen=card&section=install', { waitUntil: 'domcontentloaded' });

  await expect(page.getByTestId('install-checking-card')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Checking card…', level: 1 })).toBeVisible();
  await expect(page.getByTestId('install-checking-card')).toContainText(SETTLING_CARD_ID);
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find connected card' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText("erases the card's Wi-Fi");

  await expect(page.getByTestId('preserving-update-panel')).toBeVisible({ timeout: 20_000 });
});

test('a remembered card offers Try again once the link genuinely cannot reach it', async ({ page }) => {
  await seedRememberedCardWithHost(page);
  await page.route(/lightweaver\.local|192\.168\.4\.1/, route => route.abort());

  await page.goto('/#screen=card&section=install', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('install-checking-card')).toBeVisible();

  const notice = page.getByTestId('install-remembered-card-unreachable');
  await expect(notice).toBeVisible({ timeout: 18_000 });
  await expect(notice).toContainText(SETTLING_CARD_ID);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  // Factory install stays reachable — it is not the headline of the
  // settling window, but it is not stranded either.
  await expect(page.getByRole('heading', { name: 'Install Lightweaver' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find connected card' })).toBeVisible();
});
