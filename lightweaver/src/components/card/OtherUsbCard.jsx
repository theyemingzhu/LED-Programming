import React from 'react';
import { WipedCardNote } from './WipedCardNote.jsx';

export function OtherUsbCard({ choice, busy, onChoose }) {
  if (!choice) return null;
  const { hello, canSwitch } = choice;
  const name = hello.projectName || hello.cardName || '';
  return (
    <div className="usb-other-card" data-testid="usb-other-card">
      <p role="alert">{name ? <>The card on the cable is <bdi>{name}</bdi>.</> : 'The card on the cable is another card.'} Studio was using a different one.</p>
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
