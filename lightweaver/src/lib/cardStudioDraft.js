import { migrateProject } from './projectModel.js';

const PROJECT_HEAD = /^[0-9a-f]{64}$/;
const keyForCard = cardId => `lw_card_studio_draft_v1:${cardId}`;

export function readCardStudioDraft(cardId) {
  if (!cardId) return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(keyForCard(cardId)) || 'null');
    if (draft?.cardId !== cardId || !PROJECT_HEAD.test(draft.baseHead) || !draft.project?.id) return null;
    return migrateProject(draft.project) ? draft : null;
  } catch {
    return null;
  }
}

export function writeCardStudioDraft(cardId, head, project) {
  if (!cardId || !project?.id || head?.projectId !== project.id || !PROJECT_HEAD.test(head?.contentHash)) return false;
  try {
    if (!migrateProject(project)) return false;
    sessionStorage.setItem(keyForCard(cardId), JSON.stringify({ cardId, baseHead: head.contentHash, project }));
    return true;
  } catch {
    return false;
  }
}

export function confirmCardStudioDraft(cardId, previousHead, verifiedHead, project) {
  if (!project?.id || verifiedHead?.projectId !== project.id || !PROJECT_HEAD.test(verifiedHead?.contentHash)) return;
  const draft = readCardStudioDraft(cardId);
  if (!draft || draft.baseHead !== previousHead?.contentHash || draft.project.id !== project.id) return;
  try {
    if (JSON.stringify(draft.project) === JSON.stringify(project)) {
      sessionStorage.removeItem(keyForCard(cardId));
    } else {
      // An edit made during this tab's save now follows the newly verified head.
      writeCardStudioDraft(cardId, verifiedHead, draft.project);
    }
  } catch { /* A confirmed card save stays valid if browser recovery is unavailable. */ }
}
