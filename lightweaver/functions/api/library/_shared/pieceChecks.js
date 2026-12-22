import { LibraryValidationError } from './validation.js';

// The build, test and hand over checks of a piece. Only what a person or a test
// found is stored; checks that tick themselves are worked out in Studio from
// the artwork. Owners and workers read and record. A customer never sees them.

export const STORED_CHECKS = ['strips', 'overnight', 'card'];
export const OWN_CHECKS_MAX = 24;
const OWN_CHECK_ID = /^own-[a-f\d-]{36}$/;
const DETAIL_KEY = /^[a-z][A-Za-z\d]{0,23}$/;
const DETAIL_KEYS_MAX = 12;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

function fail(message) {
  throw new LibraryValidationError('invalid_request', message);
}

function requireObject(body, allowed, label) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(`${label} is required.`);
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) fail(`${label} has a field that is not supported.`);
  }
}

export function isOwnCheckId(value) {
  return typeof value === 'string' && OWN_CHECK_ID.test(value);
}

export function validateOwnCheckId(value) {
  if (!isOwnCheckId(value)) fail('A valid check id is required.');
  return value;
}

export function validateCheckId(value) {
  if (!STORED_CHECKS.includes(value) && !isOwnCheckId(value)) fail('A valid check id is required.');
  return value;
}

export function validateOwnCheckBody(body) {
  requireObject(body, ['label'], 'A check');
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!label || label.length > 80 || CONTROL.test(label)) fail('The check must be 1 to 80 characters.');
  return { label };
}

function detailValue(value) {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.length <= 80 && !CONTROL.test(value);
}

export function validateCheckResult(body) {
  requireObject(body, ['done', 'detail'], 'A check result');
  if (typeof body.done !== 'boolean') fail('Say whether the check is done.');
  const detail = body.detail ?? {};
  if (typeof detail !== 'object' || Array.isArray(detail)) fail('The check detail must be an object.');
  const entries = Object.entries(detail);
  if (entries.length > DETAIL_KEYS_MAX || !entries.every(([key, value]) => DETAIL_KEY.test(key) && detailValue(value))) {
    fail('The check detail is not supported.');
  }
  return { done: body.done, detail: Object.fromEntries(entries) };
}

export function publicCheckResult({ done, detail, updatedAt }) {
  let parsed = detail;
  if (typeof detail === 'string') {
    try { parsed = JSON.parse(detail); } catch { parsed = {}; }
  }
  return { done: Boolean(done), detail: parsed && typeof parsed === 'object' ? parsed : {}, updatedAt };
}
