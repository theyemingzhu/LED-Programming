import { useEffect, useState } from 'react';

import { artworkPlayerLink } from '../../lib/artworkPlayerLink.js';
import { pieceOpenPlayerUrl } from '../../lib/pieceLinks.js';

// The private link of one piece and the printed card that carries it. The link
// is read when the page or editor opens and after a press, never on a timer.
export function usePrivateLink({ library, artwork, cards, allowed }) {
  // undefined while reading, null when there is none.
  const [link, setLink] = useState(undefined);
  const [fresh, setFresh] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [cardOpen, setCardOpen] = useState(false);

  useEffect(() => {
    let current = true;
    setLink(undefined);
    setFresh(null);
    setMessage('');
    if (!allowed) return undefined;
    library.readArtworkLink(artwork.id).then(result => {
      if (!current) return;
      if (result.ok) setLink(result.value);
      else if (result.reason !== 'stale-session') { setLink(null); setMessage('The private link could not be read. Try again.'); }
    });
    return () => { current = false; };
    // The artwork decides a read. The library object changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artwork.id, allowed]);

  const make = async () => {
    if (link && !window.confirm('The old link will stop working. Make a new one?')) return null;
    setBusy(true);
    setMessage('');
    const result = await library.makeArtworkLink(artwork.id);
    setBusy(false);
    if (!result.ok) {
      if (result.reason !== 'stale-session') setMessage(result.error?.message || 'The link could not be made. Try again.');
      return null;
    }
    setLink(result.value.link);
    const made = artworkPlayerLink({ artwork, cards, token: result.value.token });
    setFresh(made);
    return made;
  };

  const turnOff = async () => {
    setBusy(true);
    setMessage('');
    const result = await library.turnOffArtworkLink(artwork.id);
    setBusy(false);
    if (!result.ok) {
      if (result.reason !== 'stale-session') setMessage(result.error?.message || 'The link could not be turned off. Try again.');
      return;
    }
    setLink(result.value);
    setFresh(null);
  };

  // The code on the card carries the private link, which is only known when it
  // is made. An existing link is replaced, after the same confirmation.
  // With no fresh link on screen, a card can still be reprinted when the
  // player's token-free link is known: it opens the player but cannot load.
  const reprint = fresh ? '' : pieceOpenPlayerUrl(artwork);
  const openCard = async ({ preferLink = false } = {}) => {
    const makeFirst = !fresh && (!reprint || (preferLink && link === null));
    if (!makeFirst || await make()) setCardOpen(true);
  };

  return {
    link, fresh, busy, message, setMessage, make, turnOff, openCard,
    card: cardOpen && (fresh || reprint) ? { link: fresh || reprint, reprint: !fresh } : null,
    closeCard: () => setCardOpen(false),
  };
}
