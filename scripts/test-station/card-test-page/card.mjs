// The spare card over USB, in Chrome or Edge. Uses Studio's own connection code.
import { connectESP, disconnectESP, inspectConnectedESP } from '../../../lightweaver/src/lib/flash.js';
import { writeVerifiedFlash } from '../../../lightweaver/src/lib/flashPlan.js';
import { helloUsbCard } from '../../../lightweaver/src/lib/usbCardHello.js';
import { resetEspIntoApp } from '../../../packages/installer-core/src/flash-workflow.js';

export const USB_FILTERS = [{ usbVendorId: 0x303a }, { usbVendorId: 0x1a86 }];
const CHUNK = 0x10000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Studio's code refuses a port for good once it failed to close, which is right
// for Studio. Here the card restarts under an open port on purpose, so every
// use gets its own handle on the same port.
function handleOn(port) {
  return {
    get readable() { return port.readable; },
    get writable() { return port.writable; },
    get connected() { return port.connected; },
    getInfo: () => port.getInfo(),
    open: options => port.open(options),
    close: () => port.close(),
    setSignals: signals => port.setSignals(signals),
    getSignals: () => port.getSignals(),
  };
}

export function createUsbCard({ port, cardId, onNote = () => {} }) {
  let known = port;
  // A restarted card can come back as another port object.
  const ports = async () => {
    const info = port.getInfo();
    const same = (await navigator.serial.getPorts()).filter(item => item.connected !== false
      && item.getInfo().usbVendorId === info.usbVendorId && item.getInfo().usbProductId === info.usbProductId);
    return [...same].sort((a, b) => Number(b === known) - Number(a === known));
  };
  const free = async item => { if (item.readable || item.writable) { try { await item.close(); } catch { /* it went away with the card */ } } };

  async function hold(item) {
    await free(item);
    const { loader, transport } = await connectESP({ port: handleOn(item) });
    const release = async () => { await disconnectESP(loader, transport); await free(item); };
    try {
      const seen = await inspectConnectedESP(loader);
      if (seen.cardId !== cardId) {
        await resetEspIntoApp(transport, loader).catch(() => {});
        throw Object.assign(new Error(`This is another card (${seen.cardId || 'no number'}), not the spare test card. Nothing was put on it.`), { wrongCard: true });
      }
    } catch (error) { await release(); throw error; }
    known = item;
    const read = async (address, size, report = () => {}) => {
      const all = new Uint8Array(size);
      for (let at = 0; at < size; at += CHUNK) {
        const want = Math.min(CHUNK, size - at);
        const got = await loader.readFlash(address + at, want);
        if (got?.length !== want) throw new Error('The card stopped answering while it was read.');
        all.set(got, at);
        report(at + want);
      }
      return all;
    };
    const write = async (parts, report = () => {}) => {
      const total = parts.reduce((sum, part) => sum + part.data.length, 0);
      let done = 0;
      for (const part of parts) {
        await writeVerifiedFlash(loader, {
          fileArray: [{ data: part.data, address: part.address }],
          flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
          reportProgress: (_file, written, size) => report((done + part.data.length * (size ? written / size : 0)) / total),
        });
        done += part.data.length;
      }
    };
    return { read, write, restart: () => resetEspIntoApp(transport, loader), release };
  }

  return {
    cardId,
    async session(work) {
      let last = null;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const all = await ports();
        const item = all[attempt % Math.max(1, all.length)];
        if (item) {
          let chip = null;
          try { chip = await hold(item); } catch (error) {
            last = error;
            onNote(`${error.message}`);
            if (error.wrongCard && all.length < 2) throw error;
          }
          if (chip) {
            try {
              const result = await work(chip);
              await chip.restart();
              return result;
            } finally { await chip.release(); }
          }
        }
        await pause(2500);
      }
      throw new Error(`The card did not answer over USB. ${last?.message || 'Check the cable.'}`);
    },
    async hello(seconds) {
      const end = Date.now() + seconds * 1000;
      do {
        const all = await ports();
        for (const item of all) {
          await free(item);
          const who = await helloUsbCard({ port: handleOn(item), timeoutMs: 4000 }).catch(() => null);
          await free(item);
          if (who?.cardId === cardId) return who;
          // The only card there is another one: no use waiting, the caller says so.
          if (who && all.length < 2) return who;
          if (who) onNote(`${who.cardId} answered, which is not the spare card.`);
        }
        await pause(1000);
      } while (Date.now() < end);
      return null;
    },
  };
}
