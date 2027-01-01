import { useMediaMatch } from '../../lib/useMediaMatch.js';
import { LwIcon } from '../icons/lwIcons.jsx';
import { ProfileGlyph } from '../projects/ProfileGlyph.jsx';

const sectionMarks = {
  Storage: <LwIcon name="section" strokeWidth={1.4} />,
  Installations: <LwIcon name="card" strokeWidth={1.4} />,
  Profile: <ProfileGlyph />,
};

// Desktop lists all pages. A phone keeps the main destinations in view,
// with a native picker for the rest of the pages available to this role.
export function HomeNav({ page, onChange, showArchived, guest }) {
  const narrow = useMediaMatch('(max-width: 820px)');
  const recent = ['recent', 'Recent'];
  const account = ['account', 'Account'];
  const online = ['online', 'Online library'];
  const profile = ['Profile', [account]];
  const destinations = [
    ['Storage', [
      recent, online,
      ['device', 'On this device'],
      ['files', 'Files on this computer'],
      ...(showArchived ? [['archived', 'Archived']] : []),
    ]],
    ['Installations', [['artworks', 'Artworks and places'], ['cards', 'Cards']]],
  ];
  // The row's DOM order also determines tab order and which label can wrap.
  const groups = narrow
    ? [['Storage', guest ? [recent, online] : [recent, account, online]]]
    : [...destinations, profile];
  // Keep Account first when a guest uses ArrowDown in the phone picker.
  const phoneGroups = guest ? [profile, ...destinations] : destinations;
  const secondary = id => id !== 'recent' && id !== 'online' && (guest || id !== 'account');
  return (
    <nav className={guest ? 'home-nav home-nav-guest' : 'home-nav'} aria-label="Project libraries">
      {groups.map(([name, entries]) => (
        <div className="home-nav-group" key={name}>
          <span className="home-nav-heading">{sectionMarks[name]}{name}</span>
          {entries.map(([id, label]) => (
            <button key={id} type="button" className={secondary(id) ? 'home-nav-item home-nav-secondary' : 'home-nav-item'}
              aria-pressed={page === id} onClick={() => onChange(id)}>
              {label}
            </button>
          ))}
        </div>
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
          {phoneGroups.map(([name, entries]) => {
            const pages = entries.filter(([id]) => secondary(id));
            return pages.length > 0 && (
              <optgroup key={name} label={name}>
                {pages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </optgroup>
            );
          })}
          {/* A phone has no Menu button, so Preferences is reached from here. */}
          <option value="preferences">Preferences</option>
        </select>
      </label>
    </nav>
  );
}
