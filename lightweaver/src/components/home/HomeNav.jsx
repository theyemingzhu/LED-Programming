// The left column's list of places. Each is a button; the open one is pressed.
export function HomeNav({ page, onChange, showArchived }) {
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
  return (
    <nav className="home-nav" aria-label="Project libraries">
      {entries.map(([id, label]) => (
        <button key={id} type="button" className="home-nav-item" aria-pressed={page === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </nav>
  );
}
