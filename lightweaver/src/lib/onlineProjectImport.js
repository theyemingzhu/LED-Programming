import { createProjectId } from './projectModel.js';

function copyQuestion(repeats, others, archived, batch) {
  if (!batch) {
    const [{ project, title }] = repeats;
    const where = archived.has(project.id) ? 'in the online archive' : 'online';
    return `“${title}” is already ${where}. Import a separate copy? The original won’t change. The copy won’t be linked to a card.`;
  }
  const count = repeats.length;
  const cancel = others ? `Cancel skips repeats and imports the other ${others} project${others === 1 ? '' : 's'}.`
    : 'Cancel imports nothing.';
  return `${count} ${count === 1 ? 'project is' : 'projects are'} already online, archived or repeated in this batch. Import separate copies? Copies won’t be linked to a card. ${cancel}`;
}

// Never attach an import to a listed project, even if the embedded artwork
// matches. Explicit copies retain their artwork and provenance, not card links.
function separateCopy(project) {
  const copy = { ...project, id: createProjectId() };
  delete copy.cardBinding;
  delete copy.boundCardId;
  return copy;
}

export async function importOnlineProjects(entries, {
  batch = false, readLists, isCurrent, confirmCopies, prepare, create, onCreated, onFailure,
}) {
  const result = { imported: 0, skipped: 0, rejected: 0 };
  const stale = () => ({ ...result, ok: false, reason: 'stale-session' });
  if (!isCurrent()) return stale();
  if (!entries.length) return result;
  const [active, archived] = await readLists();
  if (!isCurrent()) return stale();
  const archivedIds = new Set(archived.map(item => item.embeddedProjectId));
  const seen = new Set([...archivedIds, ...active.map(item => item.embeddedProjectId)]);
  const repeated = entries.map(entry => {
    const duplicate = seen.has(entry.project.id);
    seen.add(entry.project.id);
    return duplicate;
  });
  const repeats = entries.filter((_, index) => repeated[index]);
  const approved = repeats.length > 0
    && confirmCopies(copyQuestion(repeats, entries.length - repeats.length, archivedIds, batch)) === true;
  for (const [index, entry] of entries.entries()) {
    if (!isCurrent()) return stale();
    if (repeated[index] && !approved) {
      result.skipped++;
      continue;
    }
    try {
      const original = prepare ? await prepare(entry) : entry.project;
      if (!isCurrent()) return stale();
      const project = repeated[index] ? separateCopy(original) : original;
      const created = await create({ title: entry.title, project }, { isCurrent });
      if (!isCurrent()) return stale();
      if (!batch) result.project = created;
      result.imported++;
      onCreated?.(entry);
    } catch (error) {
      if (!isCurrent()) return stale();
      if (!batch || !onFailure) throw error;
      result.rejected++;
      if (!onFailure(error)) break;
    }
  }
  return isCurrent() ? result : stale();
}
