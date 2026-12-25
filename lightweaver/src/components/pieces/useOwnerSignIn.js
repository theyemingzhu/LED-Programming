// Signing in to a piece: an email, then the six digit code, or Google. The one
// place that asks (lib/studioPasswordlessClient.js) for both screens that offer
// it: the sign-in card (OwnerSignIn.jsx) and the card that keeps a look
// someone made before they were signed in (SaveCard.jsx).
//
// The email code is entered on the same page, so the hash never changes.
// Google leaves the page: beginStudioGoogleSignIn remembers the hash and
// v3/app.jsx puts it back on return.
import { useRef, useState } from 'react';

import { GUIDE_CODE } from '../../lib/ownerGuide.js';
import {
  beginStudioGoogleSignIn, requestStudioEmailCode, studioGoogleSignInOutcome, verifyStudioEmailCode,
} from '../../lib/studioPasswordlessClient.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useProject } from '../../state/ProjectContext.jsx';
import { useStudioSignInMethods } from '../projects/useStudioSignInMethods.js';

const GOOGLE_NOTICE = 'Google did not finish. Try again, or use a code.';

// The server sends one code a minute and answers the same either way, so a
// press inside that minute must not say that another was sent.
const RESEND_MS = 60_000;

export function useOwnerSignIn({ active = true } = {}) {
  const library = useCloudLibrary();
  const { flushProjectAutosave } = useProject();
  const { methods, methodsError, retryMethods } = useStudioSignInMethods(active);
  const [email, setEmail] = useState('');
  const [recipient, setRecipient] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(() => (['error', 'not-approved'].includes(studioGoogleSignInOutcome()) ? GOOGLE_NOTICE : ''));
  const sentAt = useRef(0);
  const field = useRef(null);
  const coding = Boolean(recipient);

  const startGoogle = () => {
    if (!beginStudioGoogleSignIn(flushProjectAutosave, '')) setNotice('This browser could not leave the page. Try a code instead.');
  };

  const send = async (address, { again = false } = {}) => {
    setBusy(true);
    setNotice('');
    try {
      const result = await requestStudioEmailCode(address, '-');
      if (result.ok) { sentAt.current = Date.now(); setRecipient(address); setCode(''); if (again) { setNotice(GUIDE_CODE.sentAgain); field.current?.focus(); } }
      else if (result.reason === 'account-changed') library.savedAccounts.verifyFailed('-');
      else setNotice(result.reason === 'rate-limited' ? 'Wait a moment, then try again.' : 'That did not send. Try again.');
    } catch {
      setNotice('That did not send. Check your connection.');
    } finally { setBusy(false); }
  };

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!coding) { await send(email.trim()); return; }
    setBusy(true);
    setNotice('');
    try {
      const result = await verifyStudioEmailCode(recipient, code.trim(), '-');
      if (result.ok) await library.retrySession({ expectedUsername: result.username });
      else if (!result.reason || result.reason === 'account-changed') library.savedAccounts.verifyFailed('-');
      else setNotice(result.reason === 'rate-limited' ? 'Too many tries. Wait a moment.' : 'That code did not work. Try again.');
    } catch {
      library.savedAccounts.verifyFailed('-');
    } finally { setBusy(false); }
  };
  const sendAgain = () => {
    if (Date.now() - sentAt.current < RESEND_MS) setNotice(GUIDE_CODE.tooSoon);
    else void send(recipient, { again: true });
  };
  const otherEmail = () => { setRecipient(''); setCode(''); setNotice(''); };

  return {
    methods, methodsError, retryMethods, googleOnly: Boolean(methods?.google && !methods?.email),
    email, setEmail, recipient, code, setCode, coding, busy, notice, field, submit, sendAgain, otherEmail, startGoogle,
  };
}
