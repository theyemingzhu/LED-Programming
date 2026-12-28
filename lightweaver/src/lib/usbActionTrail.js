import { beginCardAction, finishCardAction, noteCardAction } from './cardActionTrail.js';

// Only identifiers and fixed milestones cross this boundary. Never copy a
// serial reply, a network name, a native error message or installer inputs.
function identity(observed) {
  const { cardId, bootId, projectId, projectRevision } = observed || {};
  return { cardId, bootId, projectId, revision: projectRevision };
}

const blocked = new Set(['no-port', 'card-busy', 'denied', 'network-denied', 'wrong-card', 'boot-changed', 'restart-port-changed',
  'restart-usb-mismatch', 'restart-wifi-mismatch', 'restarted-again', 'restart-unverified', 'wifi-pending',
  'connection-superseded', 'mismatch']);
const failed = new Set(['no-reply', 'usb-open-failed', 'usb-hello-unverified', 'usb-read-interrupted',
  'restart-usb-silent', 'restart-wifi-lost', 'network-prompt-timeout', 'not-reached', 'unexpected']);

export function beginUsbAction(kind, screen, initial, transport = 'usb') {
  let context = { screen, transport, ...identity(initial) };
  const action = beginCardAction(kind, context);
  const finish = (outcome, code) => finishCardAction(action, outcome, { ...context, code });
  return {
    note(step, observed, channel = context.transport) {
      context = { ...context, transport: channel, ...(observed && identity(observed)) };
      noteCardAction(action, step, context);
    },
    finish,
    problem(reason) {
      if (reason === 'cancelled') return finish('cancelled');
      if (reason === 'identity_mismatch' || reason === 'attempt_mismatch') return finish('blocked', 'mismatch');
      if (reason === 'stale_boot') return finish('blocked', 'boot-changed');
      if (reason === 'timeout') return finish('failed', 'no-reply');
      if (reason === 'disconnected') return finish('failed', 'usb-read-interrupted');
      if (blocked.has(reason)) return finish('blocked', reason);
      return finish('failed', failed.has(reason) ? reason : 'unverified');
    },
  };
}
