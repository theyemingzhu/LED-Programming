// The Lightweaver version stamp: a fixed-format record the firmware places at the
// very start of its read-only data, so a card's version can be read over USB with
// one small read instead of searching the whole program area.
//
// Layout (little-endian, 128 bytes), mirrored by LightweaverVersionStamp.h:
//    0  magic        "LWSTAMP1"            8
//    8  version      NUL-padded semver    24
//   32  buildId      NUL-padded           48   (40 hex characters, or "dev")
//   80  buildNumber  uint32                4   (0 for a bench build)
//   84  reserved     zero                 36
//  120  endMagic     "LWEND001"            8
//
// The stamp sits in the `.rodata_custom_desc` section, which the linker places
// directly after the 256-byte esp_app_desc_t that starts 32 bytes into the image.
// Readers therefore search the first STAMP_WINDOW_BYTES for the magic instead of
// trusting one exact offset.

export const STAMP_MAGIC = 'LWSTAMP1';
export const STAMP_END_MAGIC = 'LWEND001';
export const STAMP_SIZE = 128;
export const STAMP_WINDOW_BYTES = 4096;

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BUILD_ID = /^(?:[a-f0-9]{40}|dev)$/;

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function asciiAt(bytes, start, length) {
  let end = start;
  while (end < start + length && bytes[end] !== 0) end += 1;
  // Anything after the first NUL must also be NUL, or the field is not ours.
  for (let index = end; index < start + length; index += 1) if (bytes[index] !== 0) return null;
  let text = '';
  for (let index = start; index < end; index += 1) {
    if (bytes[index] < 0x20 || bytes[index] > 0x7e) return null;
    text += String.fromCharCode(bytes[index]);
  }
  return text;
}

function matchesAt(bytes, offset, text) {
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

/** Parse the stamp from the first bytes of an app image. Returns null when none is readable. */
export function parseFirmwareVersionStamp(value, { window = STAMP_WINDOW_BYTES } = {}) {
  const bytes = asBytes(value);
  if (!bytes) return null;
  const limit = Math.min(bytes.length, window) - STAMP_SIZE;
  for (let offset = 0; offset <= limit; offset += 1) {
    if (bytes[offset] !== 0x4c || !matchesAt(bytes, offset, STAMP_MAGIC)) continue;
    if (!matchesAt(bytes, offset + 120, STAMP_END_MAGIC)) continue;
    const firmwareVersion = asciiAt(bytes, offset + 8, 24);
    const buildId = asciiAt(bytes, offset + 32, 48);
    if (!firmwareVersion || !SEMVER.test(firmwareVersion) || !buildId || !BUILD_ID.test(buildId)) continue;
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset + 80, 4);
    const buildNumber = view.getUint32(0, true);
    if ((buildId === 'dev') !== (buildNumber === 0)) continue;
    return Object.freeze({ firmwareVersion, buildId, buildNumber });
  }
  return null;
}

/** Build the 128 bytes the firmware compiles in. Used by tests and the release check. */
export function encodeFirmwareVersionStamp({ firmwareVersion, buildId, buildNumber }) {
  const out = new Uint8Array(STAMP_SIZE);
  const put = (offset, text, max) => {
    if (text.length >= max) throw new Error(`Stamp field too long: ${text}`);
    for (let index = 0; index < text.length; index += 1) out[offset + index] = text.charCodeAt(index);
  };
  put(0, STAMP_MAGIC, 9);
  put(8, firmwareVersion, 24);
  put(32, buildId, 48);
  new DataView(out.buffer).setUint32(80, buildNumber >>> 0, true);
  put(120, STAMP_END_MAGIC, 9);
  return out;
}
