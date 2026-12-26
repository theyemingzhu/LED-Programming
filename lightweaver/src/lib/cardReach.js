import { canPushDirectlyToCard } from './cardConnection.js';
import { directProbingBlocked } from './cardPicker.js';
import { localNetworkPermission } from './localNetworkPermission.js';

// Can this browser ask a card on the Wi-Fi a question without opening the
// card's own page in a second window?
//   direct   yes (it may still have to ask the person first)
//   denied   the person, or a policy, said no
//   blocked  this browser never allows it (Safari, every iPhone and iPad)
//   unknown  it does not say; trying is the only way to find out
export async function directReach() {
  if (canPushDirectlyToCard()) return { state: 'direct', permission: null };
  if (directProbingBlocked()) return { state: 'blocked', permission: null };
  const permission = await localNetworkPermission();
  if (!permission) return { state: 'unknown', permission: null };
  return { state: permission.state === 'denied' ? 'denied' : 'direct', permission };
}

export { cardPageAnswers } from './cardWaitPage.js';
