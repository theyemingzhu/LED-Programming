// The Wi-Fi steps inside the phone player, for the person holding the printed
// card. The same drawn cards as the owner's guide, in the player's own colours,
// fetched only on a press.
import { useId } from 'react';

import { WifiSteps } from '../components/pieces/WifiSteps.jsx';

export default function ClientWifi({ cardId = '', onDone }) {
  const titleId = useId();
  return (
    <section className="cl-wifi" aria-labelledby={titleId} data-testid="player-wifi">
      <WifiSteps cardId={cardId} titleId={titleId} doneLabel="Find my lights" onDone={onDone} />
    </section>
  );
}
