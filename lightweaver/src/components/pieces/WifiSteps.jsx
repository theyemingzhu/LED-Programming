// The Wi-Fi walk itself: five drawn cards. The guide shows it in a dialog
// (OwnerGuide.jsx) and the phone player in its own page (client/ClientWifi.jsx),
// so it stays light: line drawings only. The words are in lib/ownerGuide.js. The
// last button is the way on, not an ending: whoever shows the walk says what it does.
import { wifiSteps } from '../../lib/ownerGuide.js';
import { GuideArt } from './guideArt.jsx';
import { GuideSteps } from './GuideSteps.jsx';

const drawing = step => <div className="guide-card-art"><GuideArt id={step.art} network={step.network} /></div>;

export function WifiSteps({ cardId = '', titleId, nextRef = null, doneLabel = 'Done', onDone }) {
  return <GuideSteps steps={wifiSteps(cardId)} picture={drawing} testId="owner-guide-wifi" titleId={titleId} nextRef={nextRef} doneLabel={doneLabel} onDone={onDone} />;
}
