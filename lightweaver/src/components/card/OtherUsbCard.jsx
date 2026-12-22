import React from 'react';

export function OtherUsbCard({ choice, busy, onChoose }) {
  if (!choice) return null;
  const { id, previousId, hello, canSwitch } = choice;
  return (
    <div className="usb-other-card" data-testid="usb-other-card">
      <p role="alert">USB found {id}. Studio is paired with {previousId}.</p>
      {hello.projectName && <p>On the USB card · <bdi>{hello.projectName}</bdi></p>}
      {canSwitch ? <>
        <p>Switch the controls over Wi-Fi and keep your open project.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => onChoose(choice)}>
          {busy ? 'Checking this card…' : 'Use ' + id + ' for controls'}
        </button>
      </> : <p>Choose the USB port for the paired card to continue.</p>}
    </div>
  );
}
