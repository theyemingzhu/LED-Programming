// Sending what someone saw: making a phone photo small enough, and the plate's
// way in, which needs no account (functions/api/help).
import { PHOTO_MAX_BYTES } from './darkPiece.js';

const EDGE = 1600;

// A phone photo as a small JPEG, base64. Drawing it again also drops what the
// phone wrote inside the file, such as where it was taken.
export async function shrinkPhoto(file) {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    let edge = EDGE;
    for (const quality of [0.82, 0.7, 0.55]) {
      const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      const data = url.slice(url.indexOf(',') + 1);
      if (data.length * 0.75 <= PHOTO_MAX_BYTES) return { data, url };
      edge = Math.round(edge * 0.75);
    }
    throw new Error('too large');
  } finally { picture.close?.(); }
}

export async function sendPlateHelp(plate, report, fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl('/api/help', {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...report, plate }),
    });
    const answer = await response.json();
    if (response.ok && answer?.report?.createdAt) return { ok: true, value: answer.report };
    return { ok: false, error: answer?.error || null };
  } catch { return { ok: false, error: null }; }
}
