// The boot choice of an ESP32 with two software slots, as bytes. The bootloader
// and esp_ota_set_boot_partition() keep it at 0xe000: two entries in two
// sectors, the higher sequence number wins, and the state says whether that
// version is new, on trial, approved or sent back. Runs in Node and in a browser
// (the card test page, card-test-page/).

export const OTADATA_OFFSET = 0xe000;
export const OTADATA_BYTES = 0x2000;
export const SECTOR = 0x1000;
export const SLOT_OFFSETS = [0x10000, 0x650000];
export const SLOT_BYTES = 0x640000;
export const STATES = { 0: 'new', 1: 'on-trial', 2: 'approved', 3: 'sent-back', 4: 'stopped', 0xffffffff: 'undefined' };

// The bootloader's check value: CRC-32 of the four sequence bytes, started at
// 0xffffffff the way esp_rom_crc32_le() does it.
const sequenceCrc = sequence => {
  let crc = 0;
  for (let at = 0; at < 4; at += 1) {
    crc ^= (sequence >>> (8 * at)) & 0xff;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
};
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function readEntry(otadata, index) {
  const at = index * SECTOR;
  const data = view(otadata);
  const sequence = data.getUint32(at, true);
  const state = data.getUint32(at + 24, true);
  const valid = sequence !== 0xffffffff && sequence !== 0 && data.getUint32(at + 28, true) === sequenceCrc(sequence);
  return { sequence, state: STATES[state] ?? `unknown ${state}`, valid, slot: valid ? (sequence - 1) % 2 : null };
}

// { slot, entry, sequence } that the bootloader starts now. The two states that
// mean "do not start this" are passed over, as the bootloader does.
export function activeChoice(otadata) {
  const usable = [0, 1].map(index => ({ entry: index, ...readEntry(otadata, index) }))
    .filter(entry => entry.valid && entry.state !== 'sent-back' && entry.state !== 'stopped')
    .sort((a, b) => b.sequence - a.sequence);
  return usable[0] || null;
}

// What esp_ota_set_boot_partition() writes: the other slot, one step up, state new.
export function chooseOtherSlot(otadata) {
  const now = activeChoice(otadata);
  if (!now) throw new Error('the card has no readable boot choice');
  const slot = 1 - now.slot;
  let sequence = Math.max(...[0, 1].map(index => readEntry(otadata, index)).filter(e => e.valid).map(e => e.sequence)) + 1;
  while ((sequence - 1) % 2 !== slot) sequence += 1;
  const entry = 1 - now.entry;
  const next = Uint8Array.from(otadata);
  next.fill(0xff, entry * SECTOR, (entry + 1) * SECTOR);
  view(next).setUint32(entry * SECTOR, sequence, true);
  view(next).setUint32(entry * SECTOR + 24, 0, true);
  view(next).setUint32(entry * SECTOR + 28, sequenceCrc(sequence), true);
  return { otadata: next, slot, entry };
}

// Does the chip's own number, as esptool prints it, belong to this card id?
export function chipIsCard(output, cardId) {
  const mac = /MAC:\s*([0-9a-f:]{17})/i.exec(output)?.[1]?.toLowerCase().split(':');
  if (!mac) return false;
  const id = String(cardId).replace(/^lw-/, '');
  return mac.join('') === id || [...mac].reverse().join('') === id;
}
