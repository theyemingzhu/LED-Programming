import { copyProblem } from './projectFeedback.js';
import { useEffect, useState } from 'react';
import { canManageStudio } from '../../lib/studioAccess.js';
import { isLibraryBackup } from '../../lib/libraryBackup.js';
import { isFullBackup, restoreSentence } from '../../lib/fullBackup.js';
import {
  PROJECT_LIBRARY_LIMIT,
  deleteProjectLibraryRecord,
  duplicateProjectLibraryRecordGuarded,
  readProjectLibraryRecordSnapshot,
  renameProjectLibraryRecordGuarded,
} from '../../lib/projectStorage.js';
import { forgetProjectFile } from '../../lib/projectFileHandles.js';

const MAX_PROJECT_FILE_BYTES = 2 * 1024 * 1024;
// Backups made before the full backup go up in one request. A full one does not.
const MAX_OLD_BACKUP_BYTES = 8 * 1024 * 1024;

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

async function readJsonFile(file) {
  return JSON.parse(await file.text());
}

async function copyShareLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

// Everything the Home screen does to a project: rename, duplicate, history,
// archive, share, delete. The online actions are the ones the library panel
// always had; the browser and file actions moved here with them.
export function useHomeActions({ library, records, onLibraryMutated, onSaveRecordCopy }) {
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState(null); // { key, source, id, name }
  const [historyProject, setHistoryProject] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [draftReview, setDraftReview] = useState(null);
  const [shareLink, setShareLink] = useState(null);
  const session = library.session;
  const sessionBoundary = `${session.status}:${session.username || session.email || ''}:${session.role || ''}:${session.mustChangePassword ? 'forced' : 'ready'}`;
  const canManageProjects = session.status === 'authenticated' && canManageStudio(session) && Boolean(session.username);
  const isCustomer = session.role === 'customer';
  const atCapacity = records.length >= PROJECT_LIBRARY_LIMIT;

  useEffect(() => {
    setBusy('');
    setNotice('');
    setRenaming(null);
    setHistoryProject(null);
    setHistory([]);
    setHistoryLoading(false);
    setDeleteTarget(null);
    setDeleteConfirmation('');
    setDraftReview(null);
    setShareLink(null);
  }, [sessionBoundary]);

  const run = async (key, action, success, reportError = setNotice) => {
    setBusy(key);
    setNotice('');
    try {
      const result = await action();
      if (result?.ok === false) {
        if (['cancelled', 'superseded'].includes(result.reason)) return result;
        reportError(result.reason === 'invalid'
          ? 'That file is not a supported Lightweaver project or backup.'
          : result.error?.message || 'The online library could not complete that action.');
        return result;
      }
      if (result?.project?.missingRecordingNotice) setNotice(result.project.missingRecordingNotice);
      else if (success) setNotice(typeof success === 'function' ? success(result) : success);
      return result;
    } catch (error) {
      reportError(error?.message || 'The online library could not complete that action. Try again.');
      return { ok: false, error };
    } finally {
      setBusy('');
    }
  };

  const startRename = item => {
    setNotice('');
    setRenaming({ key: item.key, source: item.source, id: item.id, name: item.title });
  };

  const saveRename = async () => {
    const target = renaming;
    if (!target) return;
    if (target.source === 'device') {
      const result = await renameProjectLibraryRecordGuarded(target.id, target.name);
      if (!result.ok) {
        setNotice(result.reason === 'invalid-name'
          ? 'Give the project a name before saving it.'
          : 'The browser copy could not be renamed. Try again.');
        return;
      }
      setRenaming(null);
      setNotice('');
      onLibraryMutated?.();
      return;
    }
    const project = library.activeProjects.concat(library.archivedProjects || []).find(item => item.id === target.id);
    if (!project) { setRenaming(null); return; }
    const result = await run(`rename-${project.id}`, () => library.renameProject(project, target.name), `Renamed project to ${target.name}.`);
    if (result?.ok) setRenaming(null);
  };

  const duplicateRecord = async record => {
    try {
      const snapshot = readProjectLibraryRecordSnapshot(record.id);
      const copy = await duplicateProjectLibraryRecordGuarded(snapshot);
      if (copy.ok) setNotice('');
      else if (copy.reason === 'library-full') setNotice(`This browser keeps at most ${PROJECT_LIBRARY_LIMIT} projects. Delete one first.`);
      else if (copy.reason === 'browser-conflict') setNotice('That browser copy changed. Refresh the list and try again.');
      else setNotice('The browser copy could not be duplicated.');
    } catch {
      setNotice('The browser copy could not be duplicated.');
    }
    onLibraryMutated?.();
  };

  const deleteRecord = record => {
    if (!window.confirm(`Delete "${record.name}" from this browser? This only removes the browser copy.`)) return;
    try {
      deleteProjectLibraryRecord(record.id);
      setNotice('');
    } catch {
      setNotice('The browser copy could not be deleted.');
    }
    onLibraryMutated?.();
  };

  const beginHistory = async project => {
    setHistoryProject(project);
    setHistoryLoading(true);
    setHistory([]);
    try {
      setHistory(await library.listHistory(project));
    } catch (error) {
      setNotice(error?.message || 'Project history could not be loaded.');
      setHistoryProject(null);
    } finally {
      setHistoryLoading(false);
    }
  };

  const restoreRevision = async revision => {
    const project = historyProject;
    const result = await run(`restore-${revision}`, () => library.restoreHistory(project, revision), `Restored revision ${revision} as a new online revision.`);
    if (result?.ok) setHistoryProject(null);
  };

  const reviewDrafts = async project => {
    setBusy(`drafts-${project.id}`);
    setNotice('');
    const result = await library.listProjectDrafts(project);
    setBusy('');
    if (!result.ok) {
      setNotice(result.error?.message || 'Customer drafts could not be loaded.');
      return;
    }
    setDraftReview({ project, drafts: result.value });
  };

  const promoteDraft = async draft => {
    if (!window.confirm('Apply this customer draft to the official project as a new revision? Previous official revisions remain available.')) return;
    const result = await run(`promote-${draft.id}`, () => library.promoteDraft(draftReview.project, draft), 'Applied customer draft to the official project as a new revision.');
    if (result?.ok) {
      const project = { ...draftReview.project, revision: result.value.revision };
      const refreshed = await library.listProjectDrafts(project);
      if (refreshed.ok) setDraftReview({ project, drafts: refreshed.value });
    }
  };

  const shareCopy = async project => {
    setBusy(`share-${project.id}`);
    setNotice('');
    const result = await library.createProjectShare(project);
    if (!result.ok) {
      setBusy('');
      setNotice(result.error?.message || 'The share link could not be made. Try again.');
      return;
    }
    const { url, share } = result.value;
    setShareLink({ projectId: project.id, title: project.title, url, shareId: share.id, copied: await copyShareLink(url) });
    setBusy('');
  };

  const turnOffShare = async () => {
    const current = shareLink;
    const project = library.activeProjects.find(item => item.id === current.projectId);
    if (!project) return;
    setBusy(`share-off-${project.id}`);
    const result = await library.revokeProjectShare(project, current.shareId);
    setBusy('');
    if (!result.ok) {
      setNotice(result.error?.message || 'The share link could not be turned off. Try again.');
      return;
    }
    setShareLink(null);
    setNotice('That link is turned off. Copies people already made stay with them.');
  };

  const recopyShare = async () => {
    const copied = await copyShareLink(shareLink.url);
    setShareLink(current => current && { ...current, copied });
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    const result = await run(`delete-${target.id}`, () => library.deleteProject(target), `Deleted ${target.title}. You can put it back for 30 days, under Recently deleted.`);
    if (result?.ok) {
      setDeleteTarget(null);
      setDeleteConfirmation('');
    }
  };

  const createOnline = async title => {
    const result = await run('create', () => library.createProject(title, { separateCopy: library.firstSave?.copyRequired }),
      created => `Created ${created.project.title} online.`);
    if (result?.reason === 'title-required') setNotice('Give the project a useful title before saving it online.');
    return result;
  };

  const claimBrowserProjects = async () => {
    const result = await run('claim', library.claimBrowserProjects);
    if (!result || result.ok === false) return;
    const skipped = result.skipped ? ` · ${plural(result.skipped, 'repeat')} skipped` : '';
    const rejected = result.rejected ? ` · ${plural(result.rejected, 'project')} could not be imported` : '';
    setNotice(`${plural(result.imported, 'browser project')} brought online${skipped}${rejected}`);
  };

  const importIndividual = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_PROJECT_FILE_BYTES) {
      setNotice('Project files must be 2 MB or smaller.');
      return;
    }
    await run('import-project', () => library.importProject(() => readJsonFile(file)), result => `Imported ${result.project.title}.`);
  };

  const restoreMaster = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const candidate = await readJsonFile(file);
      const full = isFullBackup(candidate);
      if (!full && !isLibraryBackup(candidate)) {
        setNotice('That file is not a Lightweaver backup.');
        return;
      }
      if (!full && file.size > MAX_OLD_BACKUP_BYTES) {
        setNotice('This older backup is over 8 MB, which is too large to restore.');
        return;
      }
      const result = await run('restore-master', () => library.restoreMaster(candidate));
      if (result?.ok && result.full) {
        // Pieces and places came back too, and their list is read separately.
        await library.refreshArtworks();
        setNotice(restoreSentence(result.summary));
      }
      else if (result?.ok) {
        setNotice(`Restored ${plural(result.summary.projectsCreated, 'project')} and ${plural(result.summary.assetsCreated, 'workspace asset')}`);
      }
    } catch {
      setNotice('That backup could not be read.');
    }
  };

  const downloadMaster = () => run('export-master', library.exportMaster, result => result.missing
    ? `Backup saved to this computer. ${plural(result.missing, 'older version')} could not be read and ${result.missing === 1 ? 'is' : 'are'} not in it.`
    : 'Backup saved to this computer. Keep a copy somewhere else too.');

  const putBackDeleted = project => run(`put-back-${project.id}`, () => library.changeDeletedProject(project, 'put-back'),
    `${project.title} is back in the library.`);
  const eraseDeleted = async project => {
    if (!window.confirm(`Erase “${project.title}” for good? It cannot be put back after this.`)) return null;
    return run(`erase-${project.id}`, () => library.changeDeletedProject(project, 'erase'), `Erased ${project.title} for good.`);
  };

  const forgetFile = async item => {
    try {
      await forgetProjectFile(item.id);
      setNotice('');
    } catch {
      setNotice('That file could not be removed from this list.');
    }
  };

  // The ⋯ menu of one project card, as plain data. Names are the ones the
  // old Projects panel used, so a screen reader hears the same words.
  const saveRecordCopy = async record => {
    setNotice('');
    const saved = await onSaveRecordCopy?.(record.project);
    const problem = copyProblem(saved, true);
    if (problem) setNotice(problem);
  };

  const menuFor = item => {
    if (item.source === 'file') {
      return [{ id: 'forget', label: 'Remove from this list', onSelect: () => void forgetFile(item) }];
    }
    if (item.source === 'device') {
      const record = item.raw;
      return [
        { id: 'rename', label: 'Rename', onSelect: () => startRename(item) },
        {
          id: 'duplicate', label: 'Duplicate', disabled: atCapacity,
          title: atCapacity ? `This browser keeps at most ${PROJECT_LIBRARY_LIMIT} projects. Delete one first.` : undefined,
          onSelect: () => duplicateRecord(record),
        },
        { id: 'copy', label: 'Save a copy to computer', onSelect: () => void saveRecordCopy(record) },
        { id: 'delete', label: 'Delete', danger: true, onSelect: () => deleteRecord(record) },
      ];
    }
    const project = item.raw;
    if (isCustomer) return [{ id: 'history', label: 'History', onSelect: () => void beginHistory(project) }];
    const entries = [
      { id: 'rename', label: 'Rename', onSelect: () => startRename(item) },
      { id: 'duplicate', label: 'Duplicate', onSelect: () => void run(`duplicate-${project.id}`, () => library.duplicateProject(project)) },
      { id: 'history', label: 'History', onSelect: () => void beginHistory(project) },
      { id: 'export', label: 'Export', onSelect: () => library.exportProject(project) },
      project.archived || item.archived
        ? { id: 'unarchive', label: 'Unarchive', onSelect: () => void run(`unarchive-${project.id}`, () => library.unarchiveProject(project)) }
        : { id: 'archive', label: 'Archive', onSelect: () => void run(`archive-${project.id}`, () => library.archiveProject(project)) },
    ];
    if (!item.archived) entries.push({ id: 'share', label: 'Share a copy', disabled: busy === `share-${project.id}`, onSelect: () => void shareCopy(project) });
    if (canManageProjects && !item.archived) entries.push({ id: 'drafts', label: 'Review drafts', disabled: busy === `drafts-${project.id}`, onSelect: () => void reviewDrafts(project) });
    if (canManageProjects && item.archived) {
      entries.push({ id: 'delete', label: 'Delete', danger: true, onSelect: () => { setDeleteTarget(project); setDeleteConfirmation(''); } });
    }
    return entries;
  };

  return {
    busy, notice, setNotice, run, canManageProjects, isCustomer,
    renaming, setRenaming, startRename, saveRename,
    menuFor,
    history, historyProject, historyLoading, setHistoryProject, restoreRevision,
    deleteTarget, setDeleteTarget, deleteConfirmation, setDeleteConfirmation, confirmDelete,
    draftReview, setDraftReview, promoteDraft,
    shareLink, turnOffShare, recopyShare,
    createOnline, claimBrowserProjects, importIndividual, restoreMaster, downloadMaster, putBackDeleted, eraseDeleted,
  };
}
