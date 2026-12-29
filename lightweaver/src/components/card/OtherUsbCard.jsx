import React, { useId, useState } from 'react';
import { cardChoiceNames } from '../../lib/cardDisplayName.js';
import { readCardPickerRecords } from '../../lib/cardPicker.js';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { WipedCardNote } from './WipedCardNote.jsx';

export function OtherUsbCard(props) {
  return props.choice ? <UsbChoice key={props.choice.id} {...props} /> : null;
}

function UsbChoice({ choice, busy, onChoose }) {
  const { hello, id, previousId, canSwitch } = choice;
  const accountCards = useOptionalCloudLibrary()?.cards || [];
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const records = readCardPickerRecords();
  if (previousId && !records.some(card => card.id === previousId)) records.push({ id: previousId });
  const name = cardChoiceNames({ records, accountCards, liveId: id, liveName: hello.cardName }).get(id);
  const tooltip = expanded ? 'Hide the full card ID' : 'Show the full card ID';
  return (
    <div className="usb-other-card" data-testid="usb-other-card">
      <p role="alert">{name ? <>The card on the cable is <bdi>{name}</bdi>.</> : 'The card on the cable is another card.'} Studio was using a different one.</p>
      {hello.hasProject !== false && hello.projectName && <p>Project on this card · <bdi>{hello.projectName}</bdi></p>}
      <button type="button" className="btn btn-ghost" aria-expanded={expanded} aria-controls={detailsId}
        title={tooltip} data-tooltip={tooltip} onClick={() => setExpanded(value => !value)}>Card ID</button>
      <p id={detailsId} hidden={!expanded}>{expanded && <bdi>{id}</bdi>}</p>
      {hello.hasProject === false && <WipedCardNote cardId={choice.id} />}
      {canSwitch ? <>
        <p>Switch the controls over Wi-Fi and keep your open project.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => onChoose(choice)}>
          {busy ? 'Checking this card…' : name ? `Use ${name}` : 'Use this card'}
        </button>
      </> : <p>Choose the USB port for the paired card to continue.</p>}
    </div>
  );
}
