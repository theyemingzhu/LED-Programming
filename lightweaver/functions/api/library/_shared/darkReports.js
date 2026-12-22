// Reports that a piece is dark: checking what was sent, keeping it, and telling
// the maker by email. Used by the signed-in route (artworks/:id/help) and by the
// plate's route with no account (functions/api/help). Contract: docs/dark-piece.md.
//
// Order matters: a report is saved first and emailed second, and a failed email
// never changes the answer. The Artworks list shows every open report, so an
// email that does not arrive is not a report that is lost.
import {
  NOTE_MAX, PHOTO_MAX_BYTES, SAW, cardText, likelyCause, reportTitle, triedText,
} from '../../../../src/lib/darkPiece.js';
import { normalizeSignInEmail } from './accountStore.js';
import { REGISTRY_CODE } from './artworks.js';
import { emailSender } from './emailSender.js';
import { LibraryStoreError } from './store.js';
import { LibraryValidationError } from './validation.js';

const DEFAULT_MAKER = 'hello@mandalacodes.com';
const STUDIO = 'https://led.mandalacodes.com/';
const FIELDS = ['saw', 'answered', 'restarted', 'brownouts', 'note', 'photo', 'email'];
// base64 is a third larger than the photo it carries, plus room for the words.
export const HELP_BODY_MAX = Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 8192;
const DAY = 24 * 60 * 60_000;
const PER_PERSON = 10;
const PER_PLATE = 10;
// A mended piece's report and its photo are removed this long after.
const KEEP_DAYS = 90;

const refuse = message => { throw new LibraryValidationError('invalid_request', message); };

function photoBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) refuse('The photo could not be read.');
  let bytes;
  try { bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0)); } catch { refuse('The photo could not be read.'); }
  if (bytes.length > PHOTO_MAX_BYTES) refuse('The photo is too large.');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) refuse('The photo must be a JPEG.');
  return bytes;
}

export function validateHelpBody(body, { plate = false } = {}) {
  const allowed = plate ? [...FIELDS, 'plate'] : FIELDS;
  if (Object.keys(body).some(key => !allowed.includes(key))) refuse('The report has a field that is not supported.');
  if (!SAW.includes(body.saw)) refuse('Say what you see.');
  const answered = body.answered ?? null;
  if (answered !== null && typeof answered !== 'boolean') refuse('Whether it answered must be true, false or empty.');
  if (body.restarted !== undefined && typeof body.restarted !== 'boolean') refuse('Whether it was restarted must be true or false.');
  const brownouts = body.brownouts ?? 0;
  if (!Number.isInteger(brownouts) || brownouts < 0 || brownouts > 1000) refuse('The power losses must be a whole number.');
  let note = null;
  if (body.note !== undefined && body.note !== null) {
    // eslint-disable-next-line no-control-regex
    if (typeof body.note !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.note)) refuse('The note must be text.');
    note = body.note.trim() || null;
    if (note && note.length > NOTE_MAX) refuse(`The note takes at most ${NOTE_MAX} characters.`);
  }
  let email = null;
  if (body.email !== undefined && body.email !== null && body.email !== '') {
    email = normalizeSignInEmail(body.email);
    if (!email) refuse('That email address does not look right.');
  }
  const report = {
    saw: body.saw, answered, restarted: body.restarted === true, brownouts, note, email,
    photo: body.photo === undefined || body.photo === null ? null : photoBytes(body.photo),
  };
  if (plate) {
    if (typeof body.plate !== 'string' || !REGISTRY_CODE.test(body.plate)) refuse('The plate code is not valid.');
    if (!email) throw new LibraryValidationError('email_needed', 'Your email is needed so the maker can reply.');
    report.plate = body.plate;
  }
  return report;
}

const REPORT_SELECT = `
  SELECT r.*, a.name AS piece_name, a.place_id, a.registry_code AS artwork_plate, a.seen_at AS card_seen_at,
         a.installed_revision, a.firmware_version, a.plug_note, pl.name AS place_name
  FROM artwork_reports r
  LEFT JOIN artworks a ON a.id = r.artwork_id
  LEFT JOIN places pl ON pl.id = a.place_id
`;

// What the person who sent it may read back: when, seen, back on.
export function ownReport(row) {
  return row ? { id: row.id, saw: row.saw, createdAt: row.created_at, seenAt: row.seen_at ?? null, resolvedAt: row.resolved_at ?? null } : null;
}

// What an owner or worker of the Studio reads.
export function makerReport(row) {
  return {
    ...ownReport(row),
    artworkId: row.artwork_id ?? null,
    name: row.piece_name ?? null,
    placeName: row.place_name ?? null,
    registryCode: row.registry_code ?? row.artwork_plate ?? null,
    replyEmail: row.reply_email,
    answered: row.answered === null || row.answered === undefined ? null : row.answered === 1,
    restarted: row.restarted === 1,
    brownouts: row.brownouts,
    note: row.note ?? null,
    hasPhoto: Boolean(row.photo_key),
    cardSeenAt: row.card_seen_at ?? null,
    installedRevision: row.installed_revision ?? null,
    firmwareVersion: row.firmware_version ?? null,
  };
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dayText(iso) {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
}
const BUTTON = 'display:inline-block;padding:13px 22px;border-radius:5px;font-weight:600;text-decoration:none;margin:0 8px 8px 0';

export const studioReportLink = (id, seen = false) => `${STUDIO}#screen=card&home=artworks&report=${encodeURIComponent(id)}${seen ? '&seen=1' : ''}`;

export function makerEmail(report, photo = null) {
  const title = reportTitle(report);
  const cause = likelyCause(report);
  const last = [
    report.cardSeenAt ? dayText(report.cardSeenAt) : '',
    report.installedRevision ? `version ${report.installedRevision}` : '',
    report.firmwareVersion ? `card software ${report.firmwareVersion}` : '',
  ].filter(Boolean).join(', ');
  const facts = [
    ['Where', report.placeName || (report.registryCode ? `Plate ${report.registryCode}` : 'Not known')],
    ['They tried', triedText(report)],
    ['Card', cardText(report)],
    ...(report.brownouts ? [['Power losses', `${report.brownouts} of its last 3 crash records`]] : []),
    ...(last ? [['Last answered', last]] : []),
    ['Reply to', report.replyEmail],
  ];
  const seen = studioReportLink(report.id, true);
  const open = studioReportLink(report.id);
  const text = [
    title, '', cause, ...(report.note ? ['', `"${report.note}"`] : []), '',
    ...facts.map(([key, value]) => `${key}: ${value}`), '',
    `I have seen it: ${seen}`, `Open in Studio: ${open}`, '', 'Reply to this email to write to them.',
  ].join('\n');
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#1f1b16;max-width:560px;font-size:16px;line-height:1.45">
<h1 style="margin:0 0 4px;font-size:26px">${escapeHtml(title)}</h1>
<p style="margin:0 0 18px;color:#5c554c;font-size:15px">Reply to this email to write to them.</p>
<p style="margin:0 0 14px;font-size:19px;font-weight:600">${escapeHtml(cause)}</p>
${report.note ? `<p style="margin:0 0 14px;white-space:pre-line">&#8220;${escapeHtml(report.note)}&#8221;</p>` : ''}
<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 20px">${facts.map(([key, value]) => `<tr><td style="padding:9px 12px 9px 0;border-top:1px solid #d9d4cc;color:#5c554c;width:130px;vertical-align:top">${escapeHtml(key)}</td><td style="padding:9px 0;border-top:1px solid #d9d4cc">${escapeHtml(value)}</td></tr>`).join('')}</table>
<a href="${escapeHtml(seen)}" style="${BUTTON};background:#3f4d2c;color:#ffffff">I've seen it</a><a href="${escapeHtml(open)}" style="${BUTTON};border:1px solid #8b8478;color:#1f1b16">Open in Studio</a>
</div>`;
  return { subject: title, text, html, replyTo: report.replyEmail, photo };
}

export function seenEmail(report) {
  const piece = report.name || 'your piece';
  const text = `The maker has seen your message about ${piece} and will write to you.\n\nIf it comes back on by itself, there is nothing more to do.`;
  return { subject: `The maker has seen it: ${piece}`, text, html: null };
}

export function createDarkReports(env, options = {}) {
  const db = env?.PROJECTS_DB;
  const bucket = env?.PROJECT_BLOBS;
  if (!db || !bucket) return null;
  const now = options.now || Date.now;
  const send = emailSender(env, options.fetchImpl);
  const maker = normalizeSignInEmail(env.STUDIO_HELP_TO) || DEFAULT_MAKER;
  const later = work => (options.waitUntil ? options.waitUntil(work) : work);
  const stamp = () => new Date(now()).toISOString();
  const missing = () => { throw new LibraryStoreError('not_found', 'The requested library record was not found.', 404); };

  // The share-link limiter's table: a key, a count and when it starts again.
  async function takeSlot(key, most) {
    const current = now();
    await db.prepare(`DELETE FROM project_share_limits WHERE bucket_key IN (
      SELECT bucket_key FROM project_share_limits WHERE resets_at <= ? LIMIT 64)`).bind(current).run();
    const allowed = await db.prepare(`
      INSERT INTO project_share_limits (bucket_key, count, resets_at) VALUES (?, 1, ?)
      ON CONFLICT(bucket_key) DO UPDATE SET
        count = CASE WHEN resets_at <= ? THEN 1 ELSE count + 1 END,
        resets_at = CASE WHEN resets_at <= ? THEN excluded.resets_at ELSE resets_at END
      WHERE resets_at <= ? OR count < ?
      RETURNING count
    `).bind(key, current + DAY, current, current, current, most).first();
    if (!allowed) throw new LibraryStoreError('too_many_reports', 'This has been sent many times today. Write to the maker instead.', 429);
  }

  // An address is only ever kept as a keyed hash, for a day.
  async function addressKey(address) {
    const secret = new TextEncoder().encode(`${env.STUDIO_AUTH_CODE_KEY || 'local'}`);
    const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`help:${address}`)));
    return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function forgetOld() {
    const before = new Date(now() - KEEP_DAYS * DAY).toISOString();
    const { results } = await db.prepare('SELECT id, photo_key FROM artwork_reports WHERE resolved_at < ? LIMIT 20').bind(before).all();
    for (const row of results || []) {
      if (row.photo_key) await bucket.delete(row.photo_key);
      await db.prepare('DELETE FROM artwork_reports WHERE id = ?').bind(row.id).run();
    }
  }

  const read = id => db.prepare(`${REPORT_SELECT} WHERE r.id = ?`).bind(id).first();

  async function save({ report, artworkId = null, plate = null, accountId = null, email, name = null }) {
    const id = crypto.randomUUID();
    const photoKey = report.photo ? `reports/${id}.jpg` : null;
    if (photoKey) await bucket.put(photoKey, report.photo, { httpMetadata: { contentType: 'image/jpeg' } });
    try {
      await db.prepare(`
        INSERT INTO artwork_reports (id, artwork_id, registry_code, account_id, reply_email, saw, answered, restarted, brownouts, note, photo_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(id, artworkId, plate, accountId, email, report.saw, report.answered === null ? null : Number(report.answered),
        Number(report.restarted), report.brownouts, report.note, photoKey, stamp()).run();
    } catch (error) {
      if (photoKey) await bucket.delete(photoKey).catch(() => {});
      throw error;
    }
    const row = await read(id);
    const full = makerReport(row);
    await later(send({ to: maker, ...makerEmail({ ...full, name: full.name || name }, report.photo) }).catch(() => {}));
    return ownReport(row);
  }

  // The address this person signs in with, or null for a name and password account.
  async function emailFor(identity) {
    if (!identity.accountId) return normalizeSignInEmail(identity.email);
    const row = await db.prepare('SELECT email FROM account_sign_in_emails WHERE account_id = ?').bind(identity.accountId).first();
    return row?.email || null;
  }

  return {
    emailFor,

    // A signed-in person who can see the piece. The caller has checked that.
    async create({ artwork, identity, report }) {
      const email = await emailFor(identity) || report.email;
      if (!email) throw new LibraryValidationError('email_needed', 'Your email is needed so the maker can reply.');
      await takeSlot(`help:account:${identity.accountId || identity.email || identity.role}`, PER_PERSON);
      return save({ report, artworkId: artwork.id, plate: artwork.registryCode, accountId: identity.accountId || null, email });
    },

    // Someone standing at the plate, with no account. `known` says whether the
    // registry has the plate; a plate with an artwork here needs no asking.
    async createFromPlate({ report, address, plateTitle }) {
      await takeSlot(`help:from:${await addressKey(address)}`, PER_PERSON);
      const artwork = await db.prepare('SELECT id FROM artworks WHERE registry_code = ?').bind(report.plate).first();
      const title = artwork ? '' : await plateTitle(report.plate);
      if (!artwork && title === null) throw new LibraryStoreError('unknown_plate', 'That plate is not one we know.', 404);
      await takeSlot(`help:plate:${report.plate}`, PER_PLATE);
      const saved = await save({ report, artworkId: artwork?.id || null, plate: report.plate, email: report.email, name: title });
      // No id: a stranger has nothing to look up later.
      return { createdAt: saved.createdAt };
    },

    async latestFor(artworkId) {
      return ownReport(await db.prepare(`
        SELECT * FROM artwork_reports WHERE artwork_id = ? AND resolved_at IS NULL ORDER BY created_at DESC, id LIMIT 1
      `).bind(artworkId).first());
    },

    async listOpen() {
      await forgetOld();
      const { results } = await db.prepare(`${REPORT_SELECT} WHERE r.resolved_at IS NULL ORDER BY r.created_at DESC, r.id LIMIT 100`).all();
      return (results || []).map(makerReport);
    },

    async photo(id) {
      const row = await db.prepare('SELECT photo_key FROM artwork_reports WHERE id = ?').bind(id).first();
      return row?.photo_key ? bucket.get(row.photo_key) : null;
    },

    // Seen once: the person is written to only on the first press.
    async markSeen(id) {
      const changed = await db.prepare('UPDATE artwork_reports SET seen_at = ? WHERE id = ? AND seen_at IS NULL AND resolved_at IS NULL RETURNING id')
        .bind(stamp(), id).first();
      const row = await read(id) || missing();
      const report = makerReport(row);
      if (changed) await later(send({ to: report.replyEmail, replyTo: maker, ...seenEmail(report) }).catch(() => {}));
      return report;
    },

    // Back on: every open report of the same piece is answered at once.
    async resolve(id) {
      const row = await read(id) || missing();
      await db.prepare(`
        UPDATE artwork_reports SET resolved_at = ? WHERE resolved_at IS NULL
          AND (id = ? OR artwork_id = ? OR (artwork_id IS NULL AND registry_code = ?))
      `).bind(stamp(), id, row.artwork_id, row.registry_code).run();
      return makerReport(await read(id));
    },

    async resolveFor(artworkId) {
      await db.prepare('UPDATE artwork_reports SET resolved_at = ? WHERE artwork_id = ? AND resolved_at IS NULL').bind(stamp(), artworkId).run();
    },
  };
}
