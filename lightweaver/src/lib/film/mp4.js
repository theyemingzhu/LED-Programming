// Puts finished video frames into an MP4 file: one picture track, no sound. The index
// comes first, so the film starts playing in a browser or a message before it has all
// arrived. `samples` are { data: Uint8Array, key, timestamp } in microseconds, in the order
// the encoder gave them; `description` is the encoder's own setup record.
const text = value => Uint8Array.from(value, letter => letter.charCodeAt(0));
const u8 = (...values) => Uint8Array.from(values);
const u16 = value => u8(value >>> 8 & 255, value & 255);
const u32 = (...values) => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value >>> 0));
  return out;
};
const join = parts => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
};
const box = (name, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(name), body]); };
const full = (name, version, flags, ...parts) => box(name, u32(version * 0x1000000 + flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
const TIMESCALE = 90000;

const CODES = {
  primaries: { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 },
  transfer: { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 },
  matrix: { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 },
};

function runs(values) {
  const out = [];
  for (const value of values) { const last = out[out.length - 1]; if (last?.[1] === value) last[0] += 1; else out.push([1, value]); }
  return out;
}

function setupBox(codec, description) {
  if (codec.startsWith('avc1')) return ['avc1', box('avcC', new Uint8Array(description))];
  // VP9, for browsers that cannot make H.264: vp09.<profile>.<level>.<bits>
  const [, profile = 0, level = 40, bits = 8] = codec.split('.').map(Number);
  return ['vp09', full('vpcC', 1, 0, u8(profile, level, bits << 4 | 1 << 1, 1, 1, 1), u16(0))];
}

/** Returns the file as parts for a Blob, so a long film is never copied twice. */
export function mp4Parts({ samples, width, height, fps, codec, description = null, colorSpace = null }) {
  if (!samples.length) throw new Error('A film needs at least one picture.');
  const each = Math.round(TIMESCALE / fps);
  const duration = each * samples.length;
  const seconds = Math.round(duration / TIMESCALE * 1000);
  const offsets = samples.map((sample, i) => Math.round(sample.timestamp * TIMESCALE / 1e6) - i * each);
  const [entryName, setup] = setupBox(codec, description);
  const colour = colorSpace?.primaries && colorSpace?.matrix ? [box('colr', text('nclx'),
    u16(CODES.primaries[colorSpace.primaries] ?? 2), u16(CODES.transfer[colorSpace.transfer] ?? 2), u16(CODES.matrix[colorSpace.matrix] ?? 2),
    u8(colorSpace.fullRange ? 128 : 0))] : [];
  const entry = box(entryName, new Uint8Array(6), u16(1), new Uint8Array(16), u16(width), u16(height),
    u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24), u16(0xffff), setup, ...colour);
  const keys = samples.map((sample, i) => (sample.key ? i + 1 : 0)).filter(Boolean);
  const index = start => {
    // One second of film to a chunk, as players expect.
    const chunks = [];
    let at = start;
    for (let i = 0; i < samples.length; i += fps) {
      chunks.push(at);
      for (let k = i; k < Math.min(samples.length, i + fps); k += 1) at += samples[k].data.byteLength;
    }
    const last = samples.length % fps;
    const layout = last && chunks.length > 1 ? [1, fps, 1, chunks.length, last, 1] : [1, last || fps, 1];
    const table = box('stbl',
      full('stsd', 0, 0, u32(1), entry),
      full('stts', 0, 0, u32(1, samples.length, each)),
      ...(offsets.some(Boolean) ? [full('ctts', 1, 0, u32(runs(offsets).length), u32(...runs(offsets).flat()))] : []),
      full('stss', 0, 0, u32(keys.length, ...keys)),
      full('stsc', 0, 0, u32(layout.length / 3, ...layout)),
      full('stsz', 0, 0, u32(0, samples.length, ...samples.map(sample => sample.data.byteLength))),
      full('stco', 0, 0, u32(chunks.length, ...chunks)));
    return box('moov',
      full('mvhd', 0, 0, u32(0, 0, 1000, seconds, 0x10000), u16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(2)),
      box('trak',
        full('tkhd', 0, 3, u32(0, 0, 1, 0, seconds), new Uint8Array(16), MATRIX, u32(width * 65536, height * 65536)),
        box('mdia',
          full('mdhd', 0, 0, u32(0, 0, TIMESCALE, duration), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), text('vide'), new Uint8Array(12), text('Lightweaver\0')),
          box('minf', full('vmhd', 0, 1, new Uint8Array(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), table))));
  };
  const head = box('ftyp', text('isom'), u32(0x200), text('isomiso2'), text(entryName === 'avc1' ? 'avc1mp41' : 'vp09mp41'));
  const size = index(0).length; // the same length whatever the offsets are
  const total = samples.reduce((sum, sample) => sum + sample.data.byteLength, 0) + 8;
  if (total > 0xffffffff) throw new Error('This film is too large to save. Choose a shorter one.');
  return [head, index(head.length + size + 8), join([u32(total), text('mdat')]), ...samples.map(sample => sample.data)];
}
