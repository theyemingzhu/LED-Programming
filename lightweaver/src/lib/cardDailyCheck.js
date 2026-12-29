import { captureCardMutation, fetchCardMutation } from './cardTransport.js';
import { cardHostToUrl } from './cardConnection.js';
import { guardDirectCardMutation } from './cardIdentity.js';

// The card's side of the daily check, over the direct connection only: the
// token never goes through another page. docs/card-daily-check.md

/** Gives the card its way to ask, or takes it away with null. Throws when the card did not take it. */
export async function writeCardDailyCheck({ host, token, timeoutMs = 8000, fetchImpl, guardImpl = guardDirectCardMutation }) {
  const binding = captureCardMutation(host);
  await guardImpl(host, { fetchImpl, timeoutMs });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchCardMutation(`${cardHostToUrl(host)}/api/daily-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    }, fetchImpl || globalThis.fetch, binding);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.ok !== true) throw new Error(body?.error || `The card refused this (${response.status}).`);
  } finally {
    clearTimeout(timer);
  }
}
