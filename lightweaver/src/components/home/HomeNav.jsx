// Desktop lists all pages. A phone keeps the main destinations in view,
// with a native picker for the rest of the pages available to this role.
export function HomeNav({ page, onChange, showArchived, guest }) {
  const entries = [
    ['recent', 'Recent'],
    ['account', 'Account'],
    ['online', 'Online library'],
    ['device', 'On this device'],
    ['files', 'Files on this computer'],
    ['artworks', 'Artworks and places'],
    ['cards', 'Cards'],
    ...(showArchived ? [['archived', 'Archived']] : []),
  ];
  const secondary = id => id !== 'recent' && id !== 'online' && (guest || id !== 'account');
  return (
    <nav className={guest ? 'home-nav home-nav-guest' : 'home-nav'} aria-label="Project libraries">
      {entries.map(([id, label]) => (
        <button key={id} type="button" className={secondary(id) ? 'home-nav-item home-nav-secondary' : 'home-nav-item'}
          aria-pressed={page === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
      <label className="home-nav-item home-nav-more" data-active={secondary(page)}>
        <span aria-hidden="true">More</span>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
        <select aria-label="More project pages" value={secondary(page) ? page : ''} onChange={event => {
          if (event.target.value === 'preferences') window.dispatchEvent(new Event('lw:open-preferences'));
          else onChange(event.target.value);
        }}>
          <option value="" disabled>More project pages</option>
          {entries.filter(([id]) => secondary(id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          {/* A phone has no Menu button, so Preferences is reached from here. */}
          <option value="preferences">Preferences</option>
        </select>
      </label>
    </nav>
  );
}
