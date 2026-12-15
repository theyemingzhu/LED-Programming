import { lightsDirector } from './lightsDirector.js';

const ENDED_STATES = new Set(['restored', 'error', 'handed-over', 'superseded']);

// Resolves with the ending of a released claim once the director has finished
// handing the card back ('restored', or the error, or 'handed-over' when
// another claim kept the stream alive). Gives up after timeoutMs with whatever
// the status is then. The claim must already be released or about to be.
export function whenClaimEnded(id, { timeoutMs = 10_000, director = lightsDirector } = {}) {
  return new Promise(resolve => {
    let timer = null;
    let unsubscribe = () => {};
    const check = () => {
      const status = director.statusFor(id);
      if (status && !ENDED_STATES.has(status.state)) return;
      unsubscribe();
      clearTimeout(timer);
      resolve(status);
    };
    unsubscribe = director.subscribe(check);
    timer = setTimeout(() => { unsubscribe(); resolve(director.statusFor(id)); }, timeoutMs);
    check();
  });
}
