import { useState } from 'react';

import { NOTHING_SENT_SENTENCE, nothingSentError } from '../../lib/artworkSend.js';
import { groupPieces, pieceVersionLine } from '../../lib/customerHome.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';

// The home of someone who lives with a piece: the pieces they can open, and
// nothing else. Opening one is the existing read-only artwork flow.
export default function YourPieces() {
  const library = useCloudLibrary();
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const { session, places, artworks } = library;
  const groups = groupPieces(places, artworks);
  const who = session.email || session.displayName || session.username || '';

  const open = async artwork => {
    setNotice('');
    setBusy(artwork.id);
    library.selectArtwork(artwork.id);
    const opened = await library.openArtworkReadOnly(artwork);
    setBusy('');
    if (opened?.ok) {
      window.location.hash = '#screen=card&section=overview';
    } else if (nothingSentError(opened?.error)) {
      setNotice(NOTHING_SENT_SENTENCE);
    } else if (!['cancelled', 'superseded', 'stale-session'].includes(opened?.reason)) {
      setNotice(opened?.error?.message || 'This piece could not be opened. Try again.');
    }
  };

  return (
    <main className="screen your-pieces" data-testid="your-pieces" aria-label="Your pieces">
      <div className="your-pieces-body">
        <header className="your-pieces-head">
          <h1>Your pieces</h1>
          <span className="your-pieces-who">
            {who && <span title={who}>{who}</span>}
            <button type="button" className="btn ghost-sm" onClick={() => void library.logout()}>Sign out</button>
          </span>
        </header>
        {groups.length === 0 && !library.artworksLoaded ? null : groups.length === 0 ? (
          <p className="your-pieces-empty" data-testid="your-pieces-empty">
            Your piece will appear here once it is linked to your account.
          </p>
        ) : groups.map(({ place, artworks: inPlace }) => (
          <section className="your-pieces-place" key={place.id} data-testid="your-pieces-place">
            {groups.length > 1 && <h2>{place.name}</h2>}
            {inPlace.map(artwork => (
              <div className="your-pieces-row" key={artwork.id} data-testid="your-pieces-row">
                <div className="your-pieces-name">
                  <strong>{artwork.name}</strong>
                  <span>{pieceVersionLine(artwork)}</span>
                </div>
                <button type="button" className="btn primary ghost-sm" aria-label={`Open ${artwork.name}`}
                  disabled={busy === artwork.id} onClick={() => void open(artwork)}>Open</button>
              </div>
            ))}
          </section>
        ))}
        {notice && <p className="cloud-library-notice" role="alert">{notice}</p>}
      </div>
    </main>
  );
}
