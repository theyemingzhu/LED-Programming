import { ESPLoader, Transport } from 'esptool-js';
import {
  connectEspWithResetSequence,
  makeEspConnectTerminal,
  releaseEspTransport,
} from './flashConnection.js';
import { writeVerifiedFlash } from './flashPlan.js';
import { cardIdFromEspMac } from './cardCommissioningFlow.js';
import { espCanReportFirmwareIdentity, readLightweaverFirmwareIdentity } from './usbFirmwareIdentity.js';
import { espFlashBaudRate, isCh340Port, openEspSerial, selectEspSerialPort } from './serialPortSelection.js';

export { espCanReportFirmwareIdentity };

const WLED_API_URL = 'https://api.github.com/repos/wled/WLED/releases/latest';

// The loader opens the browser port twice when changing baud. Each open
// must succeed before this transport owns a close. Closing an unopened
// handle can fail and permanently block an otherwise healthy next Find.
class StudioFlashTransport extends Transport {
  async connect(...args) {
    try {
      await openEspSerial(this.device, () => super.connect(...args));
      this.ownsPort = true;
    } catch (cause) {
      const message = cause?.name === 'NotFoundError' || this.device.connected === false
        ? 'This USB card is no longer available. Check its cable and try again.'
        : cause?.name === 'SecurityError' || cause?.name === 'NotAllowedError'
          ? 'Studio needs permission to open this USB card. Check the browser permission and try again.'
          : 'Studio could not open this USB card. Close any other serial connection and try again.';
      throw Object.assign(new Error(message, { cause }), { code: 'usb-open-failed' });
    }
  }

  async disconnect() {
    if (!this.ownsPort) return;
    await super.disconnect();
    this.ownsPort = false;
  }
}

export async function connectESP({ port: suppliedPort = null, onAttempt, onLog } = {}) {
  const port = await selectEspSerialPort({ suppliedPort });
  return connectEspWithResetSequence({
    port,
    onAttempt,
    attemptTimeoutMs: 45_000,
    disconnectTimeoutMs: 5_000,
    createTransport: selectedPort => new StudioFlashTransport(selectedPort, false),
    createLoader: ({ transport }) => new ESPLoader({
      transport,
      baudrate: espFlashBaudRate(port),
      // A full readback arrives as back-to-back 4 KiB packets. Give the
      // CH340 room for a burst while Chrome is painting or collecting.
      ...(isCh340Port(port) ? { serialOptions: { bufferSize: 64 * 1024 } } : {}),
      debugLogging: false,
      terminal: makeEspConnectTerminal(onLog),
    }),
  });
}

// Identifying the card is three quick register reads. Reading back which
// firmware version it is carrying is a multi-megabyte serial scan, so it is a
// separate call: nothing about connecting, confirming or installing needs the
// version, and making the connect step wait for it turned a two-second action
// into a minute of a button that looked dead.
export async function inspectConnectedESP(loader, chipDescription = '') {
  if (!loader) throw new Error('The connected card could not be inspected');
  const flashSize = await loader.detectFlashSize();
  const mac = await loader.chip?.readMac?.(loader);
  const chipName = String(loader.chip?.CHIP_NAME || '');
  return {
    chipDescription: String(chipDescription || loader.chip?.CHIP_NAME || 'Unknown chip'),
    chipName,
    flashSize,
    mac: String(mac || ''),
    cardId: cardIdFromEspMac(mac),
  };
}

// Runs only against a card already identified by inspectConnectedESP, and only
// while no write is in flight — a read and a write cannot share the serial line.
export async function readConnectedEspFirmwareIdentity(loader, hardware, options = {}) {
  if (!loader || !espCanReportFirmwareIdentity(hardware)) return null;
  return readLightweaverFirmwareIdentity(loader, options);
}

export async function disconnectESP(loader, transport) {
  return releaseEspTransport(transport, { timeoutMs: 5_000 });
}

export async function flashFirmware(loader, file, address, eraseAll, onProgress) {
  const data = new Uint8Array(await file.arrayBuffer());
  await writeVerifiedFlash(loader, {
    fileArray: [{ data, address }],
    flashMode: 'keep',
    flashFreq: 'keep',
    flashSize: 'keep',
    eraseAll,
    compress: true,
    reportProgress(_fileIndex, written, total) {
      onProgress(total > 0 ? written / total : 0);
    },
  });
  await loader.after('hard_reset');
}

// Preserving bootstrap needs to read back the exact application bytes before
// reset. Keep that bounded write separate from the technician/factory helper,
// which intentionally resets as soon as its write completes.
export async function writeApplicationWithoutReset(loader, data, address, eraseAll, onProgress) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  if (address !== 0x10000 || eraseAll !== false || bytes.byteLength < 1) {
    throw new Error('Preserving firmware writes are restricted to app0 with erase disabled.');
  }
  await writeVerifiedFlash(loader, {
    fileArray: [{ data: bytes, address }],
    flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
    reportProgress(_fileIndex, written, total) {
      onProgress?.(total > 0 ? written / total : 0);
    },
  });
}

export async function fetchLatestWLEDRelease() {
  const res = await fetch(WLED_API_URL, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const release = await res.json();

  const bins = release.assets.filter(a => /\.bin$/i.test(a.name));
  const asset =
    bins.find(a => /esp32.?s3/i.test(a.name) && /16mb/i.test(a.name)) ??
    bins.find(a => /esp32.?s3/i.test(a.name)) ??
    null;

  if (!asset) throw new Error(`No ESP32-S3 binary in release ${release.tag_name}`);

  return {
    tagName: release.tag_name,
    date: new Date(release.published_at).toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
    }),
    asset: {
      name: asset.name,
      size: asset.size,
      downloadUrl: asset.browser_download_url,
    },
  };
}
