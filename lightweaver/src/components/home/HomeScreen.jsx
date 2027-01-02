import { BackChevron } from '../ui/BackChevron.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useProject } from '../../state/ProjectContext.jsx';
import { sharedProjectForDraft, signedOutOnlineCopyFor, useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import {
  AUTOSAVE_STORAGE_LIMITED_EVENT,
  PROJECT_LIBRARY_LIMIT,
  readActiveProjectLibraryRecordId,
  readAutosaveStorageLimited,
} from '../../lib/projectStorage.js';
import { projectCopyKind } from '../../lib/projectCopyLabel.js';
import { fileAccessSupported } from '../../lib/projectFileHandles.js';
import { distinguishFileCopies, filterHomeItems, sortHomeItems } from '../../lib/homeItems.js';
import { isStudioInvitationRoute } from '../../lib/homeRoute.js';
import { getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';
import { ArtworksList } from '../projects/ArtworksList.jsx';
import { PiecePage } from '../pieces/PiecePage.jsx';
import { requestSignIn } from '../projects/SignInDialog.jsx';
import { AccountAccessPanel } from '../projects/AccountAccessPanel.jsx';
import { PasswordlessSignIn } from '../projects/PasswordlessSignIn.jsx';
import { LitPiece } from '../projects/LitPiece.jsx';
import { HomePeoplePage } from './HomePeoplePage.jsx';
import { HomeCardsPage } from './HomeCardsPage.jsx';
import { HomeNav } from './HomeNav.jsx';
import { HomeStatus, connectedCardOf } from './HomeStatus.jsx';
import { CopyIcon, EmptyCollection, RecoveryTime } from './ProjectCues.jsx';
import { HomeGallery } from './HomeGallery.jsx';
import { HomeDialogs, HomeDraftReview, HomeSharePanel } from './HomeDialogs.jsx';
import { HomeOnlineFooter, HomeRecentlyDeleted, HomeSignedOut, HomeSyncNotices } from './HomeOnline.jsx';
import { useHomeItems } from './useHomeItems.js';
import { useHomeActions } from './useHomeActions.js';
import { copyProblem, openProblem } from './projectFeedback.js';
import { describeAssociation } from './homeEvents.js';
import { PaneDock, usePanesFit } from '../../v3/PaneDock.jsx';
import { HOME_PANES } from '../../lib/panePages.js';
import './home.css';
import './library-groups.css';

const VIEW_KEY = 'lw_home_view_v1';
const TITLES = {
  recent: 'Recent',
  online: 'Online library',
  device: 'On this device',
  files: 'Files on this computer',
  artworks: 'Artworks and places',
  cards: 'Cards',
  people: 'People and access',
  account: 'Account',
  archived: 'Archived',
};
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function readView() {
  try { return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function HomeScreen({
  page,
  piece = '',
  onOpenPiece,
  firmwareRelease = null,
  openingSavedWork = false,
  onChangePage,
  onClose,
  backLabel = 'Studio',
  onNew,
  onSave,
  onSaveToFile,
  onSaveCopyToComputer,
  onSaveRecordCopy,
  onOpenFile,
  onOpenItem,
  onOpenOnlineProject,
  onOpenCardHome,
  onLibraryMutated,
  openingFile,
  openedFromFile = false,
  currentFileKey,
  googleOutcome,
}) {
  const {
    projectName, serializeProject, projectLifecycle, projectLifecycleLabel,
    projectHasUnsavedChanges, lastSaved, autosaveStatus,
  } = useProject();
  const { items, records, files, library } = useHomeItems();
  const actions = useHomeActions({ library, records, onLibraryMutated, onSaveRecordCopy });
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connectedCardId = connectedCardOf(cardLink)?.id || '';
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(true);
  const panesFit = usePanesFit();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [hasArtwork, setHasArtwork] = useState(false);
  const [onCard, setOnCard] = useState(false);
  const [sort, setSort] = useState('recent');
  const [view, setView] = useState(readView);
  const [openingKey, setOpeningKey] = useState('');
  const [copyError, setCopyError] = useState('');
  const [openErrors, setOpenErrors] = useState({});
  const [findKey, setFindKey] = useState(0);
  const [now] = useState(() => Date.now());
  const [storageLimited, setStorageLimited] = useState(() => readAutosaveStorageLimited());
  const rootRef = useRef(null);
  const backRef = useRef(null);
  const searchRef = useRef(null);
  const fileSupport = fileAccessSupported();
  // Home sits exactly under the top bar, however tall it is on this screen.
  const [top, setTop] = useState(null);
  useLayoutEffect(() => {
    const measure = () => {
      const bar = document.querySelector('.topbar');
      setTop(bar ? Math.round(bar.getBoundingClientRect().bottom) : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const signedIn = library.session.status === 'authenticated';
  const editedDraft = projectLifecycle?.editedRevision > 0 || projectLifecycle?.restored;
  const sessionSettled = library.session.status !== 'loading';
  const isOwner = signedIn && library.session.role === 'owner';
  const showArchived = signedIn && library.session.role !== 'customer';

  // One piece's own page, for the people who make them.
  const pieceArtwork = page === 'artworks' && piece && showArchived
    ? (library.artworks || []).find(artwork => artwork.id === piece) || null : null;

  // A page the person may not see falls back to Recent once we know who they are.
  useEffect(() => {
    if (!sessionSettled) return;
    if ((page === 'people' && !isOwner) || (page === 'archived' && !showArchived)) onChangePage('recent');
  }, [page, isOwner, showArchived, sessionSettled, onChangePage]);

  useEffect(() => {
    const sync = () => setStorageLimited(readAutosaveStorageLimited());
    sync();
    window.addEventListener(AUTOSAVE_STORAGE_LIMITED_EVENT, sync);
    return () => window.removeEventListener(AUTOSAVE_STORAGE_LIMITED_EVENT, sync);
  }, []);

  // Focus lands on the search box (else the back control) and returns to what
  // opened Home when it closes.
  useEffect(() => {
    const previousFocus = document.activeElement;
    const frame = window.requestAnimationFrame(() => {
      // A field or a separate modal may already have focus before first paint.
      const active = document.activeElement;
      if (rootRef.current?.contains(active) || active?.closest('[aria-modal="true"], dialog[open]')) return;
      (searchRef.current || backRef.current)?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.requestAnimationFrame(() => {
        if (previousFocus?.isConnected) previousFocus.focus?.();
      });
    };
  }, []);

  // Switching people replaces the button or form that had focus. Keep
  // keyboard navigation inside the panel, without stealing a dialog's focus.
  useLayoutEffect(() => {
    if (page === 'account' && document.activeElement === document.body) {
      backRef.current?.focus({ preventScroll: true });
    }
  }, [page, library.session.status, library.session.username]);

  // Page changes clear what belongs to the old page.
  useEffect(() => {
    setQuery('');
    setCopyError('');
    setOpenErrors({});
    actions.setRenaming(null);
    actions.setNotice('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const setViewMode = next => {
    setView(next);
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* the choice still holds for this visit */ }
  };

  // Escape closes Home while focus is inside it. Events from modal portals
  // Home spawned (history, delete) have targets outside this DOM, so the
  // containment check leaves those to their own handling. Tab stays inside.
  const onKeyDown = event => {
    const root = rootRef.current;
    if (!root || !(event.target instanceof Node) || !root.contains(event.target)) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Tab') {
      const controls = [...root.querySelectorAll(FOCUSABLE)].filter(element => element.offsetParent !== null);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };

  const project = serializeProject();
  const shared = signedIn && (page === 'account' || page === 'online') && sharedProjectForDraft(library, project);
  const sharedItem = shared && items.find(item => item.source === 'online' && !item.archived && item.id === shared.id);
  const partialCardCopy = projectCopyKind(project) === 'card-partial';
  const activeRecordId = readActiveProjectLibraryRecordId();
  const browserRecord = !library.activeRemoteProject && activeRecordId
    ? records.find(record => record.id === activeRecordId && record.project?.id === project.id) || null
    : null;
  const fileEntry = currentFileKey && files.find(entry => entry.key === currentFileKey && entry.projectId === project.id);
  const savedInBrowser = browserRecord && !projectHasUnsavedChanges && projectLifecycleLabel === 'Saved in browser';
  // A clean, opened file can return through recovery without a remembered
  // destination. The startup notice describes the whole session, so apply
  // it only to the original restored document, never the next New project.
  const recovered = projectLifecycleLabel === 'New project' && projectLifecycle.generation === 0
    && !openedFromFile && (partialCardCopy || project?.layout?.starterPending === false)
    && ['autosave', 'backup'].includes(autosaveStatus?.restoredFrom);
  const untouchedDraft = projectLifecycleLabel === 'New project' && !projectHasUnsavedChanges
    && !recovered && !openedFromFile && !partialCardCopy && !library.activeRemoteProject
    && !browserRecord && !signedOutOnlineCopyFor(project?.id) && !projectLifecycle.persistence?.destination;
  const lifecycleStatus = recovered ? 'Recovered in this browser'
    : (untouchedDraft || openedFromFile) && projectLifecycleLabel === 'New project' ? '' : projectLifecycleLabel;
  // Only the first Card screen asks for this shortcut. Leave Recent intact
  // whenever it has work to open, a draft, or a recovery warning to show.
  const emptyStart = openingSavedWork && page === 'recent' && !items.length
    && project?.layout?.starterPending === true && projectLifecycleLabel === 'New project' && !projectHasUnsavedChanges
    && !partialCardCopy && !library.activeRemoteProject && !signedOutOnlineCopyFor(project?.id)
    && !storageLimited && !autosaveStatus?.quarantine
    && (!autosaveStatus?.restoredFrom || autosaveStatus.restoredFrom === 'autosave')
    && (library.session.status === 'unauthenticated' || library.sessionCheckFailed);
  const inlineSignIn = emptyStart && !library.sessionCheckFailed && methods?.enabled && !methodsError && (methods.google || methods.email);

  const isActive = item => {
    if (item.source === 'online') return library.activeRemoteProject?.id === item.id;
    if (item.source === 'device') return browserRecord?.id === item.id;
    return item.source === 'file' && item.id === fileEntry?.key && !library.activeRemoteProject && !browserRecord;
  };

  const shown = useMemo(() => {
    const filtered = filterHomeItems(items, { page, query, filter, connectedCardId, readiness: cardLink.readiness, hasArtwork, onCard });
    return distinguishFileCopies(sortHomeItems(filtered, sort));
  }, [items, page, query, filter, connectedCardId, cardLink.readiness, hasArtwork, onCard, sort]);

  const openItem = async item => {
    setOpeningKey(item.key);
    setOpenErrors({});
    try {
      const result = await onOpenItem(item, { inline: true });
      const problem = openProblem(item.source, result);
      if (problem) setOpenErrors({ [item.key]: problem });
    } finally {
      setOpeningKey('');
    }
  };

  const saveCopy = async () => {
    setCopyError('');
    const saved = await onSaveCopyToComputer();
    setCopyError(copyProblem(saved));
  };

  const narrowed = query.trim() || hasArtwork || onCard || filter !== 'all';
  const emptyBrowser = <EmptyCollection>No projects saved in this browser yet.</EmptyCollection>;
  const emptyTextFor = () => {
    if (page === 'files') return narrowed ? 'No files match.' : <EmptyCollection>No files remembered yet.</EmptyCollection>;
    if (page === 'device') return narrowed ? 'No browser projects match.' : emptyBrowser;
    if (signedIn && !library.librarySettled && !library.session.projectListUnavailable
      && !library.projects.length && (page === 'online' || page === 'archived')) {
      return <span role="status">Loading online projects…</span>;
    }
    if (page === 'archived') {
      return narrowed ? 'No archived projects match.' : <EmptyCollection>No archived projects.</EmptyCollection>;
    }
    if (page === 'online') {
      if (narrowed) return 'No projects match this search.';
      return <EmptyCollection>{library.session.role === 'customer' ? 'Projects shared with you will appear here.' : 'Projects you save online will appear here.'}</EmptyCollection>;
    }
    return narrowed ? 'No projects match.' : emptyBrowser;
  };

  const loadingLibrary = (page === 'online' || page === 'archived') && !library.librarySettled;
  const gallery = (
    <HomeGallery
      items={shown}
      view={view}
      now={now}
      customer={library.session.role === 'customer'}
      isActive={isActive}
      openingKey={openingKey}
      openErrors={openErrors}
      renaming={actions.renaming}
      onRenameChange={name => actions.setRenaming(current => current && { ...current, name })}
      onSaveRename={() => void actions.saveRename()}
      onCancelRename={() => actions.setRenaming(null)}
      menuFor={actions.menuFor}
      onOpen={item => void openItem(item)}
      emptyText={emptyTextFor()}
      emptyAction={narrowed && !loadingLibrary ? (
        <button type="button" className="btn" onClick={() => {
          setQuery('');
          setHasArtwork(false);
          setOnCard(false);
          setFilter('all');
          requestAnimationFrame(() => (searchRef.current || backRef.current)?.focus());
        }}>Clear filters</button>
      ) : null}
    />
  );

  // Keep the controls when a filter hides the last result or a library is still loading.
  const nothingToSearch = !shown.length && !narrowed && (signedIn ? library.librarySettled : sessionSettled);
  const toolbar = nothingToSearch ? null : (
    <div className="home-toolbar" role="search">
      <label className="home-search">
        <span className="sr-only">Search projects</span>
        <input
          ref={searchRef}
          type="search"
          className="pm-input"
          aria-label="Search projects"
          placeholder="Search projects"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
      </label>
      <div className="home-toolbar-end">
        {page === 'recent' && (
          <select className="pm-input" aria-label="Filter" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="all">Everything</option>
            <option value="online">Online</option>
            <option value="device">This browser</option>
            <option value="files">Files</option>
          </select>
        )}
        <label className="home-check"><input type="checkbox" checked={hasArtwork} onChange={event => setHasArtwork(event.target.checked)} /> Has artwork</label>
        {signedIn && <label className="home-check"><input type="checkbox" checked={onCard} onChange={event => setOnCard(event.target.checked)} /> On this card</label>}
        <select className="pm-input" aria-label="Sort" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="recent">Last changed</option>
          <option value="name">Name</option>
          <option value="leds">Most LEDs</option>
        </select>
        <div className="home-view-toggle" role="group" aria-label="View">
          <button type="button" className="home-icon-btn" aria-label="Grid view" title="Grid view" aria-pressed={view === 'grid'} onClick={() => setViewMode('grid')}><GridIcon /></button>
          <button type="button" className="home-icon-btn" aria-label="List view" title="List view" aria-pressed={view === 'list'} onClick={() => setViewMode('list')}><ListIcon /></button>
        </div>
      </div>
    </div>
  );

  const notices = (
    <>
      {actions.notice && <p className="cloud-library-notice" role="status">{actions.notice}</p>}
      <HomeSharePanel actions={actions} />
      <HomeDraftReview actions={actions} library={library} />
    </>
  );

  const recovery = (
    <div className="home-recovery">
      {records.length >= 20 && (
        <span className="projects-cap" data-testid="browser-library-cap">{records.length} of {PROJECT_LIBRARY_LIMIT} saved</span>
      )}
      <div className="set-recovery" data-testid="autosave-status">
        <RecoveryTime lastSaved={lastSaved} />
        {autosaveStatus?.restoredFrom && (
          <span>Work restored from {autosaveStatus.restoredFrom === 'legacy' ? 'an older Studio save' : 'the recovery copy'} this session.</span>
        )}
        {autosaveStatus?.quarantine && (
          <span className="set-recovery-warn" data-testid="autosave-quarantine">
            A saved copy from a newer or damaged Studio session could not be opened. It was preserved untouched so support can recover it.
            <button type="button" className="btn ghost-sm" onClick={() => autosaveStatus.dismissQuarantine()}>Dismiss</button>
          </span>
        )}
        {storageLimited && (
          <span className="set-recovery-warn" data-testid="project-save-limited">
            Browser storage is full. Automatic recovery missed your latest changes. Save a copy before closing Studio.
            <button type="button" className="btn ghost-sm" onClick={() => void saveCopy()}><CopyIcon />Save a copy to computer…</button>
          </span>
        )}
      </div>
    </div>
  );

  const dialogProps = {
    ref: rootRef, role: 'dialog', 'aria-modal': true, 'aria-label': 'Projects',
    'data-testid': 'projects-panel', 'data-page': page, style: top === null ? undefined : { top }, onKeyDown,
  };
  const workerLayout = page === 'online' && backLabel === 'Layout'
    && (googleOutcome === 'not-approved' || googleOutcome === 'worker-pending');
  const back = (
    <button ref={backRef} type="button" className="home-back lw-back" aria-label={workerLayout ? 'Work in Layout' : 'Close Projects'} onClick={onClose}>
      <BackChevron /> {workerLayout ? 'Work in Layout' : `Back to ${backLabel}`}
    </button>
  );
  const openFile = (
    <button type="button" className="btn" disabled={openingFile} onClick={onOpenFile}>
      {openingFile ? 'Opening file…' : 'Open file…'}
    </button>
  );
  if (emptyStart) {
    return (
      <section {...dialogProps} className="home home-first-open">
        <div className="home-first-panel">
          {back}
          <h2 className="home-title">Open saved work</h2>
          <div className="home-first-actions" role="group" aria-label="Local files and projects">
            {openFile}
            <button type="button" className="btn primary" onClick={() => {
              onChangePage('recent');
              requestAnimationFrame(() => (searchRef.current || backRef.current)?.focus());
            }}>All projects</button>
          </div>
          {inlineSignIn ? (
            <PasswordlessSignIn variant="saved" methods={methods} googleOutcome={googleOutcome} onSignedIn={library.retrySession} />
          ) : (
            <HomeSignedOut googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} />
          )}
        </div>
      </section>
    );
  }

  let body;
  if (page === 'online') {
    body = (
      <div className="home-online cloud-library" data-testid="project-library-panel">
        {!signedIn ? (
          <HomeSignedOut googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} />
        ) : (
          <>
            <AccountAccessPanel googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} part="identity" />
            {!library.session.projectListUnavailable && (
              <>
                <HomeSyncNotices library={library} actions={actions} showSync />
                {toolbar}
                {gallery}
                {notices}
                <HomeOnlineFooter library={library} actions={actions} sharedCopy={Boolean(sharedItem && onSave)} />
              </>
            )}
          </>
        )}
      </div>
    );
  } else if (page === 'archived') {
    body = (
      <>
        <AccountAccessPanel googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} part="identity" />
        {showArchived && !library.session.projectListUnavailable && <>{toolbar}{gallery}{notices}<HomeRecentlyDeleted library={library} actions={actions} /></>}
      </>
    );
  } else if (page === 'artworks') {
    body = pieceArtwork ? (
      <PiecePage key={pieceArtwork.id} artwork={pieceArtwork} release={firmwareRelease}
        onProjectOpened={onOpenOnlineProject} onOpenPiece={onOpenPiece} onOpenCardHome={onOpenCardHome} />
    ) : signedIn ? (
      <div className="home-artworks">
        <ArtworksList key={findKey} startForm={findKey ? 'find' : null} onProjectOpened={onOpenOnlineProject}
          onOpenPiece={onOpenPiece} firmwareRelease={firmwareRelease} />
      </div>
    ) : library.sessionCheckFailed ? (
      <AccountAccessPanel {...{ googleOutcome, methods, methodsError, retryMethods }} />
    ) : (
      <div className="home-empty">
        <p>Sign in to see your artworks and places.</p>
        <button type="button" className="btn primary" onClick={() => requestSignIn('projects')}>Sign in</button>
      </div>
    );
  } else if (page === 'cards') {
    body = (
      <HomeCardsPage
        onOpenCardHome={onOpenCardHome}
        onFindCards={() => { setFindKey(value => value + 1); onChangePage('artworks'); }}
      />
    );
  } else if (page === 'account') {
    const invitingAdmin = isStudioInvitationRoute(window.location.hash);
    body = (
      <section className="home-page home-account" data-testid="home-account-page">
        <AccountAccessPanel googleOutcome={googleOutcome} methods={methods} methodsError={methodsError}
          retryMethods={retryMethods} part="account" invitingAdmin={invitingAdmin} />
        {signedIn && !library.session.projectListUnavailable && library.session.role !== 'customer' && !library.activeRemoteProject
          && (library.differentDraftAccount || (editedDraft && onSave)) && (
          <div className="home-card-row">
            <p role="status">{sharedItem
              ? `Automatic online saving is off. Open “${sharedItem.title}” to continue with this account.`
              : library.differentDraftAccount
                ? `Automatic online saving is off. “${projectName || 'Untitled'}” isn’t linked to this account.`
                : `Save “${projectName || 'Untitled'}” online to open it on another computer.`}</p>
            {sharedItem ? (
              <button type="button" className="btn" disabled={Boolean(openingKey)} onClick={() => void openItem(sharedItem)}>
                {openingKey === sharedItem.key ? 'Opening…' : 'Open shared project'}
              </button>
            ) : editedDraft && onSave && <button type="button" className="btn" onClick={() => void onSave()}>Save project</button>}
            {sharedItem && openErrors[sharedItem.key] && <p role="alert">{openErrors[sharedItem.key]}</p>}
          </div>
        )}
        {!signedIn && !invitingAdmin && library.session.status === 'unauthenticated' && !library.session.error?.reason && (
          <div className="home-section">
            <p>{editedDraft && projectName
              ? `To open “${projectName}” on another computer, sign in and save it online.`
              : 'You can save in this browser without an account.'}</p>
            <div><button type="button" className="btn" onClick={onClose}>Continue without signing in</button></div>
          </div>
        )}
      </section>
    );
  } else if (page === 'files' && !fileSupport) {
    body = notices;
  } else if (page === 'people') {
    body = isOwner ? (
      <HomePeoplePage googleOutcome={googleOutcome} methods={methods} methodsError={methodsError} retryMethods={retryMethods} />
    ) : null;
  } else {
    body = (
      <>
        {(page === 'recent' || page === 'device') && <h3 className="home-saved-title">Saved projects</h3>}
        {page === 'files' && <h3 className="home-saved-title">Remembered files</h3>}
        {toolbar}
        {gallery}
        {notices}
      </>
    );
  }

  // Keep the selected destination first, including its keyboard order.
  const libraryFirst = page === 'cards' || (!signedIn && (page === 'online' || page === 'artworks'));
  const workingTitle = <h3 id="home-working-title" className="home-working-title">Open in Studio</h3>;
  const pageBody = <div className="home-body" key={page} id="home-body">{body}</div>;
  return (
    <section {...dialogProps} className="home">
      <aside className="home-side">
        {back}
        <div className="home-side-actions">
          {onNew && <button type="button" className="btn primary" onClick={() => void onNew()}>New project</button>}
          {page !== 'files' && openFile}
        </div>
        <HomeNav page={page} onChange={onChangePage} showArchived={showArchived} guest={!signedIn} />
        <HomeStatus showCard={page !== 'cards'} onOpenCards={() => onChangePage('cards')} showSignIn={!['online', 'account', 'artworks'].includes(page)} compactName={methods?.enabled} />
      </aside>

      <div className="home-main">
        <header className="home-header">
          <h2 className="home-title">{pieceArtwork?.name || TITLES[page] || 'Recent'}</h2>
          {pieceArtwork && <button type="button" className="btn" onClick={() => onOpenPiece('')}>All pieces</button>}
        </header>
        {libraryFirst && pageBody}

        {!pieceArtwork && <section className="home-open-now" aria-labelledby="home-working-title">
          {page === 'cards' && workingTitle}
          <LitPiece className="home-open-now-piece"/>
          <div className="home-open-now-info" data-testid="projects-current">
            {page !== 'cards' && workingTitle}
            <div className="home-open-now-name">
              <strong>{projectName || 'Untitled'}</strong>
              {projectHasUnsavedChanges && (
                <span className="proj-dirty" data-testid="projects-current-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes" />
              )}
              {!savedInBrowser && !library.activeRemoteProject && !signedOutOnlineCopyFor(project?.id) && lifecycleStatus && <span className="proj-status">{lifecycleStatus}</span>}
            </div>
            <span className="home-open-now-association" data-testid="projects-association" data-unsaved={untouchedDraft && !library.differentDraftAccount}>
              {library.differentDraftAccount ? 'Automatic online saving is off. This project is open in this browser.' : untouchedDraft ? 'Unsaved' : describeAssociation({
                project,
                activeRemoteProject: library.activeRemoteProject,
                browserRecord,
                openedFromFile,
                recovered,
                persistedDestination: projectLifecycle.persistence?.revision === projectLifecycle.editedRevision
                  ? projectLifecycle.persistence?.destination : null,
              })}
            </span>
          </div>
          <div className="home-open-now-actions">
            {onSave && <>
              <button type="button" className="btn primary" aria-haspopup="dialog"
                aria-describedby={page === 'cards' ? 'project-save-options' : undefined}
                onClick={() => void onSave()}>Save project</button>
              {page === 'cards' && <span id="project-save-options">
                {library.session.role === 'customer' && !library.activeRemoteProject ? 'This browser' : 'This browser or online'}
              </span>}
            </>}
          </div>
          <section className="home-file" aria-labelledby="projects-file-heading">
            <h3 id="projects-file-heading" className={page === 'files' ? 'home-file-title' : 'sr-only'}>Project file</h3>
            {page === 'files' && openFile}
            {fileEntry && (
              <button type="button" className="btn" onClick={() => void onSaveToFile(fileEntry)} title={fileEntry.fileName}>
                Save to {fileEntry.fileName}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => void saveCopy()}>
              <CopyIcon />
              {partialCardCopy ? 'Save card copy to computer…' : 'Save a copy to computer…'}
            </button>
            {copyError && <p className="home-copy-error" role="alert" data-testid="project-copy-error">{copyError}</p>}
            {page === 'files' && !fileSupport && (
              <p className="home-hint">This browser downloads copies. Use Chrome or the installed app to remember files.</p>
            )}
          </section>
          {(page === 'device' || page === 'recent') && recovery}
        </section>}

        {!libraryFirst && pageBody}
      </div>
      {panesFit && <PaneDock set={HOME_PANES}/>}
      <HomeDialogs actions={actions} library={library} />
    </section>
  );
}
