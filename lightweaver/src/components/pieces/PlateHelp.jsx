// "Is its light out?" from a piece's plate (#screen=help&plate=...): the same
// path, for someone with no account. Someone signed in who has the piece goes
// to its own page, where the phone can also ask the card.
import { useEffect } from 'react';

import { sendPlateHelp } from '../../lib/helpRequest.js';
import { guestPieceHash, readGuestPiece } from '../../lib/guestPiece.js';
import { yourPiecesHash } from '../../lib/pieceLinks.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import DarkHelp from './DarkHelp.jsx';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';

export default function PlateHelp({ plate, name }) {
  const library = useCloudLibrary();
  const mine = plate && library.session?.role === 'customer' ? (library.artworks || []).find(artwork => artwork.registryCode === plate) : null;
  useEffect(() => { if (mine) window.location.replace(yourPiecesHash({ plate })); }, [mine, plate]);
  // Someone who came from the lights goes back to them; the plate alone cannot say where they are.
  const openLights = () => {
    const guest = readGuestPiece(window.location.hash, 'help');
    window.location.hash = guest ? guestPieceHash(guest) : yourPiecesHash({ plate });
  };
  return (
    <main className="plate-help" data-testid="plate-help" aria-label={name || 'Your piece'}>
      <header><h1>{name || 'Your piece'}</h1></header>
      {plate ? (
        <DarkHelp name={name} start="restart" asksEmail lookLabel="Open the lights" onChooseLook={openLights}
          onSend={report => sendPlateHelp(plate, report)} onDone={() => { if (window.history.length > 1) window.history.back(); else openLights(); }} />
      ) : (
        <section className="dark-help"><p className="guide-notice">This link is missing the plate’s code. Scan the plate again.</p><OwnerHelpLine /></section>
      )}
    </main>
  );
}
