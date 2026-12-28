// Only these known safety checks can supply user-facing text. Arbitrary
// serial errors and data from the subsequent Wi-Fi setup stay private.
const SETUP_WARNINGS = new Set([
  'The USB connection changed. Select the card again. Nothing was erased.',
  'The card on the cable is the one you are connected to. Nothing was erased. Plug in the card you want to set up, then look again.',
  'Studio could not create a browser recovery copy before installing.',
  'Another tab saved a newer browser copy. Reopen that copy before installing.',
  'Studio could not safely save this project in the browser.',
  'Studio could not save the card setup recovery step. Make browser storage available, then find this exact card and retry. Nothing was written',
  'Card setup storage is full with active restores. Finish or recover an active setup before starting another.',
  'This card setup state is stale. Reload its authoritative progress before continuing.',
  'Atomic card setup storage is unavailable in this browser.',
  'Commissioning storage verification failed. Nothing was changed.',
]);
const CHECK_SAME_CARD = 'Reload this tab and check the same card’s firmware. Do not erase it again.';
const WRONG_BYTES = 'MD5 of file does not match data in flash!';
const REJECTED = /^Failed to (erase flash|enter compressed flash mode|write compressed data to flash after seq \d{1,8}|leave compressed flash mode) failed with status \d{1,3},\d{1,3}$/;
const USB_ERRORS = new Set([
  'The device has been lost.',
  'Serial data stream stopped: Possible serial noise or corruption.',
  'No serial data received.',
  'invalid response',
  'unsupported command error',
]);

export function factoryInstallIssue({ writeStarted, writeFinished, released, error }) {
  const reason = typeof error?.message === 'string' ? error.message : '';
  const usb = released === true ? 'USB was released.' : 'USB release could not be confirmed.';
  if (!writeStarted) {
    const warning = SETUP_WARNINGS.has(reason) ? reason : 'Studio could not finish its safety checks.';
    const text = /Nothing was (written|erased)/.test(warning) ? warning : warning + ' Nothing was written.';
    return { message: text.replace(/\.?$/, '.') + ' ' + usb + (released ? '' : ' Reload this tab and check the same card.'), detail: '' };
  }
  if (writeFinished) {
    // The original port can already have reopened for Wi-Fi setup.
    const status = released === true ? 'Studio could not confirm setup.' : usb;
    return { message: 'The firmware write finished. ' + status + ' ' + CHECK_SAME_CARD, detail: '' };
  }
  const rejected = REJECTED.test(reason);
  const summary = reason === WRONG_BYTES ? 'Firmware verification failed.'
    : rejected ? 'The card reported that the firmware write failed.' : 'Studio could not confirm the firmware write.';
  return {
    message: summary + ' The card may have changed. ' + usb + ' ' + CHECK_SAME_CARD,
    detail: rejected || reason === WRONG_BYTES || USB_ERRORS.has(reason) ? reason : '',
  };
}
