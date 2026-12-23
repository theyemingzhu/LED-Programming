import { useEffect, useRef, useState } from 'react';
import { createCloudLibraryClient } from '../../lib/cloudLibraryClient.js';
import { readStudioAccessVisit, startStudioAccessSignIn } from '../../lib/studioAccessLink.js';
import { announceAccountChange } from '../../lib/studioAccountEvents.js';
import { readStudioPasswordlessMethods } from '../../lib/studioPasswordlessClient.js';
import { GoogleMark } from './PasswordlessSignIn.jsx';
import './studio-access.css';

const online = '/#screen=layout&home=online&via=invitation';
const openStudio = () => window.location.replace(online);
const reasons = {
  incomplete: 'Open the original link in the message you received. Make sure you have the whole link.',
  unavailable: 'This link was already used, turned off or expired. Ask the Owner for a new link if you need access.',
  not_eligible: 'This account can’t use the link. To use a different Google account, open the original link in a private window.',
  account_changed: 'The account changed. Open the original link in a private window and choose the Google account you want to use.',
  offline: 'Couldn’t check this link. Check your connection and try again.',
  rate_limited: 'Too many attempts. Wait a few minutes, then try again.',
  uncertain: 'Studio couldn’t confirm your access. Check your role in Account before asking the Owner for a new link.',
  sign_in: 'Google sign-in is unavailable right now. Try again in a few minutes.',
};

function problem(error, writing = false) {
  if (error?.code === 'access_link_unavailable') return 'unavailable';
  if (error?.code === 'account_changed') return 'account_changed';
  if (error?.code === 'ineligible_account') return 'not_eligible';
  if (error?.status === 429) return 'rate_limited';
  return writing ? 'uncertain' : 'offline';
}

async function checkLink(visit) {
  if (!visit.token) return { step: 'incomplete' };
  const client = createCloudLibraryClient();
  const [session, methods] = await Promise.all([
    client.getAccountSession({ startup: true }).catch(error => {
      if (error.status === 401 && error.state === 'sign-in') return null;
      throw error;
    }),
    readStudioPasswordlessMethods(),
  ]);
  if (!methods.google) return { step: 'sign_in' };
  // Pin the account shown through the whole confirmation. A later sign-in in
  // a different tab must not select the recipient of this invitation.
  const scoped = createCloudLibraryClient({ currentUsername: () => session?.username || '' });
  const recipient = await scoped.inspectAccessLink(visit.token);
  if (recipient.reason && recipient.reason !== 'verify_google') return { step: recipient.reason };
  if (!visit.outcome || visit.outcome === 'error' || !recipient.offerId) {
    return { step: 'verify', again: Boolean(visit.outcome), signedIn: session?.displayName || session?.username };
  }
  return { step: 'confirm', client: scoped, ...recipient };
}

export function StudioAccessLanding({ visit }) {
  const [arrival, setArrival] = useState({ visit, index: 0 });
  const currentVisit = useRef(visit);
  useEffect(() => {
    // Pasting a complete link into an open invitation can change just the
    // fragment. Scrub it again and discard the previous offer and account.
    const followLink = () => {
      if (!window.location.hash) return;
      const next = readStudioAccessVisit();
      if (!next) return;
      currentVisit.current = next;
      setArrival(previous => ({ visit: next, index: previous.index + 1 }));
    };
    window.addEventListener('hashchange', followLink);
    followLink();
    return () => window.removeEventListener('hashchange', followLink);
  }, []);
  return <Invitation key={arrival.index} visit={arrival.visit} currentVisit={currentVisit} />;
}

function Invitation({ visit, currentVisit }) {
  const [state, setState] = useState({ step: 'checking' });
  const [check, setCheck] = useState(0);
  const submitted = useRef(false);
  useEffect(() => {
    if (visit.outcome === 'success') announceAccountChange();
  }, [visit]);
  useEffect(() => {
    let current = true;
    setState({ step: 'checking' });
    checkLink(visit).then(result => { if (current) setState(result); })
      .catch(error => { if (current) setState({ step: problem(error) }); });
    return () => { current = false; };
  }, [visit, check]);

  const accept = async () => {
    if (currentVisit.current !== visit || submitted.current || state.step !== 'confirm') return;
    submitted.current = true;
    setState({ step: 'accepting' });
    try {
      const session = await state.client.acceptAccessLink(visit.token, state.offerId);
      announceAccountChange();
      // A new selection in another tab can win while acceptance is in flight.
      // Do not open the library until this browser has the granted role.
      const active = session && await state.client.getAccountSession().catch(() => null);
      if (currentVisit.current !== visit) return;
      if (active?.username && active.username === session.username && active.role === 'worker'
        && active.studioAdmin === true && !active.mustChangePassword) openStudio();
      else setState({ step: 'accepted', email: state.email });
    } catch (error) {
      // Never replay a grant, even on a timeout after the database committed.
      const step = problem(error, true);
      if (step === 'uncertain') announceAccountChange();
      setState({ step });
    }
  };
  const { step } = state;
  const pending = step === 'checking' || step === 'accepting';
  const invite = step === 'verify' || step === 'confirm';
  const retry = !submitted.current && ['offline', 'rate_limited', 'sign_in'].includes(step);
  return (
    <main className="studio-access-landing">
      <section aria-labelledby="studio-access-heading" aria-live="polite">
        <div className="studio-access-brand">Lightweaver Studio</div>
        <h1 id="studio-access-heading">{invite ? 'You’re invited to be a Studio Admin'
          : step === 'accepted' ? 'You’re a Studio Admin' : 'Studio Admin invitation'}</h1>
        {pending && <p role="status">{step === 'accepting' ? 'Checking your access…' : 'Checking your invitation…'}</p>}
        {invite && <p>You can edit every project, review drafts and manage artworks. Only Owners can manage accounts or change who has access.</p>}
        {step === 'verify' && (
          <>
            {state.signedIn && <p>Continue with <strong>{state.signedIn}</strong>. To use a different account, open the original link in a private window.</p>}
            {state.again && <p role="alert">Google couldn’t confirm your account. Try signing in again.</p>}
            {state.storage && <p role="alert">Open this link in a browser that allows site data so you can return from Google.</p>}
            <button type="button" className="btn studio-sign-in-google" onClick={() => {
              if (currentVisit.current === visit && !startStudioAccessSignIn(visit.token)) setState({ ...state, storage: true });
            }}><GoogleMark />Continue with Google</button>
          </>
        )}
        {step === 'confirm' && (
          <>
            <p>Accept as <strong>{state.email}</strong>? This link works once.</p>
            <button type="button" className="btn primary" onClick={() => void accept()}>Accept Studio Admin access</button>
          </>
        )}
        {step === 'accepted' && <p role="status">
          Access granted to <strong>{state.email}</strong>. Open Studio and choose that Google account in Account.
        </p>}
        {reasons[step] && <p role="alert">{reasons[step]}</p>}
        {retry && <button type="button" className="btn primary" onClick={() => setCheck(n => n + 1)}>Try again</button>}
        {!pending && <button type="button" className={invite || retry ? 'btn ghost-sm' : 'btn primary'} onClick={openStudio}>
          {invite ? 'Cancel' : 'Open Studio'}
        </button>}
      </section>
    </main>
  );
}
