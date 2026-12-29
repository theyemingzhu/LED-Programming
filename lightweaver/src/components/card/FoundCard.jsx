import React, { useState } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { projectSummary } from '../../lib/projectSummary.js';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { PiecePicker } from './PiecePicker.jsx';
import './find-card.css';

const BUSY = { openPiece: 'Opening…', putPiece: 'Getting this card ready…', newPiece: 'Starting a new piece…' };

function openDesign(project) {
  let summary = null;
  try { summary = projectSummary(project); } catch { /* The name is enough. */ }
  return { key: 'open', source: 'open', id: project.id, title: project.name || 'Untitled Project', note: 'Open now', summary };
}

/**
 * One card that answered, or a wiped one that was recognised, with what can be
 * done about it. Keep IDs out of discovery and identify the destination
 * explicitly when the worker is about to replace a project.
 */
export function FoundCard({ card, find, onUpdate }) {
  const [step, setStep] = useState('choices');
  const [picked, setPicked] = useState(null);
  const { empty, piece, saved } = find.describe(card);
  const name = (empty ? piece?.item?.title : piece?.name) || '';
  const mine = find.chosen?.card.id === card.id ? find.chosen : null;
  const busy = Boolean(mine?.busy);
  const destination = <p data-testid="found-card-destination">Destination · <strong>{cardDisplayName(card.id, undefined, { cardName: card.cardName })}</strong> · {card.id}</p>;
  const openFound = () => find.act(card, 'openPiece', { foundProject: true });
  const items = [
    ...(find.starter ? [] : [openDesign(find.project)]),
    ...find.pieces.filter(item => (item.raw?.embeddedProjectId || item.raw?.project?.id) !== find.project?.id || find.starter),
  ].filter(item => empty || (item.source === 'open' ? item.id : item.raw?.embeddedProjectId || item.raw?.project?.id) !== piece?.projectId);
  const title = empty && name && piece?.matchesHistory === false ? `This card held ${name}. It is empty now.`
    : empty ? (name ? `This was ${name}’s card. It is empty now.` : 'Found an empty card.')
      : (name ? `Found ${name}` : 'Found a card with a piece Studio has not seen');
  const putLabel = item => {
    const next = item.label || item.title;
    return empty || !name ? `Put ${next} on this card` : `Replace ${name} with ${next} on this card`;
  };

  let body;
  if (card.wifiPending) {
    body = <p>This card is still joining Wi-Fi. Wait for it to finish, then look again.</p>;
  } else if (card.incompatible) {
    body = (
      <>
        <p>This card needs a card update before Studio can use it.</p>
        <div className="found-card-actions"><button type="button" className="btn primary" onClick={onUpdate}>Update this card</button></div>
      </>
    );
  } else if (busy) {
    body = <CardLoadingStatus>{BUSY[mine.action]}</CardLoadingStatus>;
  } else if (card.missed) {
    body = <p role="status">The last Wi-Fi check got no reply. Look for the card again before changing its project.</p>;
  } else if (card.changed) {
    body = <p role="status">The card or its project changed. Look for the card again to check what is installed.</p>;
  } else if (mine?.reason === 'no-copy') {
    body = (
      <>
        {destination}
        <p role="alert">Studio has no saved copy of {name || 'the piece on this card'}. Open it first to keep it. If you replace it now, it is gone.</p>
        <div className="found-card-actions">
          <button type="button" className="btn primary" onClick={openFound}>Open {name || 'it'} first</button>
          <button type="button" className="btn" onClick={() => find.act(card, mine.action, ...(mine.args || []), { withoutCopy: true })}>Go on without a copy</button>
        </div>
      </>
    );
  } else if (step === 'pick') {
    body = <PiecePicker items={items} onPick={item => { setPicked(item); setStep('confirm'); }} onCancel={() => setStep('choices')} />;
  } else if (step === 'confirm' && picked) {
    body = (
      <>
        {destination}
        <div className="found-card-swap">
          <ProjectPreview summary={picked.summary} />
          <p>{empty ? 'The card is empty, so nothing is lost.' : saved
            ? `${name || 'The piece on this card'} stays saved in Studio. Only the card changes.`
            : `Studio has no confirmed copy of ${name || 'the piece on this card'}. Studio will try to save it before replacing it.`}</p>
        </div>
        <div className="found-card-actions">
          <button type="button" className="btn primary" data-testid="found-card-put" onClick={() => find.act(card, 'putPiece', picked)}>{putLabel(picked)}</button>
          <button type="button" className="btn" onClick={() => setStep('pick')}>Back</button>
        </div>
      </>
    );
  } else if (empty) {
    body = (
      <div className="found-card-actions">
        {piece?.item && <button type="button" className="btn is-even" data-testid="found-card-put-back" onClick={() => find.act(card, 'putPiece', piece.item)}>Put {name || 'it'} back</button>}
        <button type="button" className="btn is-even" data-testid="found-card-another" onClick={() => setStep('pick')}>{piece?.item ? 'Choose another piece' : 'Choose a piece'}</button>
        <button type="button" className="btn" data-testid="found-card-new" onClick={() => find.act(card, 'newPiece')}>Create a new piece</button>
      </div>
    );
  } else {
    body = (
      <div className="found-card-actions">
        <button type="button" className="btn primary" data-testid="found-card-open" onClick={openFound}>Open {name || 'it'}</button>
        <button type="button" className="btn" data-testid="found-card-another" onClick={() => setStep('pick')}>Put another piece on this card</button>
        <button type="button" className="btn" data-testid="found-card-new" onClick={() => find.act(card, 'newPiece')}>Create a new piece</button>
      </div>
    );
  }
  return (
    <section className="found-card" data-testid="found-card" aria-label={title}>
      <ProjectPreview summary={piece?.summary} />
      <div className="found-card-body">
        <h3>{title} <span className="found-card-where">{cardDisplayName(card.id, undefined, { cardName: card.cardName })} · {card.wifiPending ? 'Joining Wi-Fi' : card.missed ? 'Last seen on Wi-Fi' : 'On Wi-Fi'}</span></h3>
        {mine?.message && !busy && <p className="card-connection-failure" role="alert">{mine.message}</p>}
        {body}
      </div>
    </section>
  );
}
