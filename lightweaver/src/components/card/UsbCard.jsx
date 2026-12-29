import React, { useEffect, useRef, useState } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { setupNetworkSsidForCardId } from '../../lib/cardIdentity.js';
import { scanFromUsbCard } from '../../lib/usbCards.js';
import { usbWifiErrorMessage, usbWifiInputIssue } from '../../lib/usbWifiProvisioning.js';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import './find-card.css';

const OTHER = '\n';
const WIFI_UNCONFIRMED = 'The card reported a Wi-Fi connection, but Studio could not reach it there.';

/**
 * A card on the USB cable. It has one thing to do: get on the Wi-Fi, where it
 * then stands in the list like any other card. What it plays is not touched.
 */
export function UsbCard({ card, find, wifiScanPending = false }) {
  const { usb } = card;
  const { empty, piece } = find.describe(card);
  const name = piece?.name || '';
  const it = name || 'this card';
  const [step, setStep] = useState('start');
  const [networks, setNetworks] = useState(null);
  const [picked, setPicked] = useState('');
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState('');
  const work = useRef(null);
  useEffect(() => () => work.current?.abort(), []);

  const byHand = picked === OTHER || (networks !== null && !networks.length);
  const network = byHand ? null : networks?.find(item => item.ssid === picked);
  const ssid = byHand ? typed : picked;
  const openNetwork = byHand ? password === '' : network?.secure === false;
  const ready = step === 'form' && Boolean(byHand || network) && !usbWifiInputIssue({ ssid, password, openNetwork });

  const finish = () => {
    work.current?.abort();
    work.current = null;
    setPassword('');
    setShown(false);
  };

  const scan = async () => {
    const controller = new AbortController();
    if (!find.usbStarted(card, controller)) return;
    work.current = controller;
    setPassword('');
    setShown(false);
    setTyped('');
    setProblem('');
    setStep('scan');
    try {
      const list = await scanFromUsbCard(usb, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setNetworks(list);
      // A native select shows its first option if a previous choice vanished.
      // The outgoing SSID must always be the one the user actually sees.
      setPicked(value => list.some(item => item.ssid === value) ? value : list[0]?.ssid || '');
      setStep('form');
    } catch (error) {
      if (controller.signal.aborted) return;
      finish();
      const message = usbWifiErrorMessage(error?.code, error?.busyReason);
      if (error?.code === 'identity_mismatch') { find.usbChanged(card, message); return; }
      setProblem(message);
      setStep('start');
    }
  };

  const join = async event => {
    event.preventDefault();
    const controller = work.current;
    if (!ready || !controller || controller.signal.aborted) return;
    // Clear the entry at submission. For a manually typed network only an
    // explicit empty string means open. A cleared password must not do so.
    setPassword(openNetwork ? '' : null);
    setShown(false);
    setProblem('');
    setStep('join');
    const result = await find.joinWifi(card, { ssid, password, openNetwork }, () => {
      if (!controller.signal.aborted) { setPassword(''); setStep('meet'); }
    }, controller.signal, () => {
      if (!controller.signal.aborted) { setPassword(''); setShown(false); setStep('checking'); }
    });
    if (controller.signal.aborted || result.cancelled) return;
    if (result.ok) { finish(); return; }
    if (result.reason === 'identity_mismatch') { finish(); find.usbChanged(card, result.message); return; }
    setProblem(result.message);
    if (!result.joined && !result.unverified) setStep('form');
    else { finish(); setStep('unverified'); }
  };

  const title = name ? `Found ${name}` : empty ? 'Found an empty card' : 'Found a card';
  let body;
  if (card.wifiPending) {
    body = <p>This card is still joining Wi-Fi. Wait for it to finish, then look again.</p>;
  } else if (step === 'unverified') {
    // The credential request may already have succeeded. Check before resending.
    body = <p className="card-connection-failure" role="alert">{problem}</p>;
  } else if (step === 'start' && usb.onWifi && wifiScanPending) {
    body = <CardLoadingStatus>Checking whether this computer can reach the card on Wi-Fi…</CardLoadingStatus>;
  } else if (!usb.canJoin && usb.onWifi) {
    // It has joined a network, so its own one is off and the phone steps fail.
    body = <p>{WIFI_UNCONFIRMED} Check that this computer is on the same Wi-Fi, then look again.</p>;
  } else if (!usb.canJoin) {
    const own = setupNetworkSsidForCardId(card.id);
    body = (
      <>
        <p>Its card software is too old to take the Wi-Fi over the cable. Use a phone instead:</p>
        <ol className="usb-card-steps">
          <li>Join the Wi-Fi <strong>{own}</strong>. It has no password.</li>
          <li>Open <strong>http://192.168.4.1</strong> in the phone’s browser.</li>
          <li>Pick your Wi-Fi, type its password and press <strong>Save and join Wi-Fi</strong>.</li>
          <li>Come back here and look again.</li>
        </ol>
      </>
    );
  } else if (step === 'scan') body = <CardLoadingStatus>Asking the card which Wi-Fi networks it can hear…</CardLoadingStatus>;
  else if (step === 'join') body = <CardLoadingStatus>{`Joining ${ssid}. Leave the cable in.`}</CardLoadingStatus>;
  else if (step === 'checking') body = <CardLoadingStatus>Checking whether this card joined Wi-Fi. Leave it powered.</CardLoadingStatus>;
  else if (step === 'meet') body = <CardLoadingStatus>{`On ${ssid}. Looking for it there…`}</CardLoadingStatus>;
  else if (step === 'form') {
    body = (
      <form className="usb-card-form" data-testid="usb-card-wifi" onSubmit={join}>
        {networks.length > 0 ? (
          <label>Wi-Fi
            <select value={picked} onChange={event => { setPicked(event.target.value); setPassword(''); }}>
              {networks.map(item => <option key={item.ssid} value={item.ssid}>{item.ssid}</option>)}
              <option value={OTHER}>Another network…</option>
            </select>
          </label>
        ) : <p>The card heard no networks. Type the name. It must be a 2.4 GHz network.</p>}
        {byHand && <label>Network name<input value={typed} onChange={event => { setTyped(event.target.value); setPassword(''); }} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>}
        {(byHand || network?.secure !== false) && (
          <label>Password
            <span className="usb-card-password">
              <input type={shown ? 'text' : 'password'} value={password ?? ''} onChange={event => setPassword(event.target.value)} autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              <button type="button" className="btn" aria-pressed={shown} onClick={() => setShown(value => !value)}>{shown ? 'Hide' : 'Show'}</button>
            </span>
          </label>
        )}
        <p>Use the same Wi-Fi as this computer. The password goes to the card over the cable and is not saved in Studio.</p>
        <div className="found-card-actions">
          <button type="submit" className="btn primary" disabled={!ready}>Join this Wi-Fi</button>
          <button type="button" className="btn" onClick={() => { finish(); setProblem(''); setStep('start'); }}>Back</button>
        </div>
      </form>
    );
  } else {
    body = (
      <>
        <p>{usb.onWifi ? WIFI_UNCONFIRMED : 'It is not on your Wi-Fi yet.'}{empty ? '' : ' Its lights and patterns stay as they are.'}</p>
        <div className="found-card-actions">
          {usb.onWifi && <button type="button" className="btn primary" disabled={find.usbWorking || find.usbBusy || find.chosen?.busy}
            onClick={() => find.checkStation(card)}>Check Wi-Fi again</button>}
          <button type="button" className={usb.onWifi ? 'btn' : 'btn primary'} data-testid="usb-card-wifi-start" disabled={find.usbWorking || find.usbBusy || find.chosen?.busy} onClick={scan}>
            {usb.onWifi ? 'Change Wi-Fi' : `Put ${it} on the Wi-Fi`}
          </button>
        </div>
      </>
    );
  }
  return (
    <section className="found-card" data-testid="usb-card" aria-label={`${title} on the USB cable`}>
      <ProjectPreview summary={piece?.summary} />
      <div className="found-card-body">
        <h3>{title} <span className="found-card-where">{cardDisplayName(card.id, undefined, { cardName: card.cardName })} · On USB cable</span></h3>
        {problem && ['start', 'form'].includes(step) && <p className="card-connection-failure" role="alert">{problem}</p>}
        {body}
      </div>
    </section>
  );
}
