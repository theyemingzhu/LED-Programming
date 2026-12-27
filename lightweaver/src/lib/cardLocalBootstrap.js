import { CARD_TRANSPORTS, connectCardTransport } from './cardTransport.js';
import { createCardProjectRepository } from './cardProjectRepository.js';
import { cardStudioHandoffIdentity } from './cardStudioHandoff.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { controllerCapable, knownController } from './cardController.js';
import { classifyCardReadiness } from './cardReadiness.js';
import { ProjectHeadConflictError } from './projectRepository.js';

export async function bootstrapCardLocalAuthority({
  locationRef = globalThis.location,
  host = locationRef?.hostname || '',
  connectImpl = connectCardTransport,
} = {}) {
  const expectedCardId = cardStudioHandoffIdentity(locationRef);
  const authority = await connectImpl({
    host,
    expectedCardId,
    transport: CARD_TRANSPORTS.LOCAL,
    ...(expectedCardId ? { pinLocalHandoff: true } : {}),
  });
  if (expectedCardId && (authority?.cardId !== expectedCardId || !authority.exactWritesRequired)) {
    throw new Error('Card Studio handoff could not verify the selected card.');
  }
  if (!authority?.connected || authority.transport !== CARD_TRANSPORTS.LOCAL) {
    throw new Error(authority?.reason || 'card-local-authority-unavailable');
  }
  return authority;
}

export async function revalidateCardStudioHandoff(authority, expectedHead) {
  const status = await authority.revalidate();
  if (status?.cardId !== authority.cardId || status?.bootId !== authority.bootId
    || !supportsExactCardWrites(status)
    || classifyCardReadiness(status, { expectedCardId: authority.cardId }).state === 'checking') {
    throw new Error('The card could not verify this Studio connection.');
  }
  if ((status.projectHead || '') !== expectedHead) throw new ProjectHeadConflictError(status.projectHead || null);
  return status;
}

export async function authorizeCardLocalProject({
  authority,
  handoff = false,
  repositoryFactory = createCardProjectRepository,
} = {}) {
  if (!authority?.issueOwnerCapability) throw new TypeError('Card-local authority is required.');
  const expectedHead = authority.projectHead || '';
  if (handoff) await revalidateCardStudioHandoff(authority, expectedHead);
  await authority.issueOwnerCapability({
    ...(controllerCapable(authority) || knownController(authority.cardId) ? { controllerIntent: 'Card Studio' } : {}),
    commissioningProof: 'card-local-physical-confirmation',
    expectedProjectHead: expectedHead,
  });
  const repository = repositoryFactory({ authority });
  const projects = await repository.list();
  const current = projects.find(project => project?.head === (authority.projectHead || '')) || projects[0] || null;
  const envelope = current?.projectId ? await repository.read(current.projectId) : null;
  if (handoff) {
    // A held read can finish after a reboot or after another editor installs a new head.
    await revalidateCardStudioHandoff(authority, expectedHead);
    if ((envelope?.contentHash || '') !== expectedHead) throw new ProjectHeadConflictError(expectedHead || null);
    if (!authority.ownerCapability) throw new Error('Editing permission expired while opening the project. Try again.');
  }
  return Object.freeze({ repository, envelope });
}
