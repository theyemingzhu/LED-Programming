// "Privacy and help": what Lightweaver keeps, where, and who else is involved.
// Every line here was read off the code in functions/ (accounts, sign-in, the
// cloud library, places and artworks, the registry reader) and the card
// firmware. If the code changes what is kept, change this page with it.
import { useEffect } from 'react';

import { OWNER_HELP_CONTACT } from '../../lib/ownerHelp.js';
import './privacy-help.css';

export const PRIVACY_CARDS = [
  {
    id: 'kept',
    title: 'What is kept',
    lines: [
      'Your email address, the name on your account and your role (owner, worker or customer). If you sign in with Google, its account number for you is kept too.',
      'The projects and artworks you save online, with their earlier versions, and the places you group them in.',
      'The pieces linked to you. For a piece with a card, that is the card’s name, its address on your own network, its firmware version and the project it plays.',
      'What you send when a piece goes dark: your words, your photo, what you saw and the email address to reply to. It is removed 90 days after the piece is back on. The card never sends this by itself.',
      'Your sign-in sessions. A session lasts 90 days and renews while you use the Studio. Sign-in codes expire after 10 minutes.',
    ],
  },
  {
    id: 'where',
    title: 'Where it is kept',
    lines: ['On Cloudflare, in a database and file storage that belong to this site.'],
  },
  {
    id: 'others',
    title: 'Who else is involved',
    lines: [
      'Google, only if you choose Continue with Google. Google confirms your email address and gives us its account number for you; we never see your Google password.',
      'The email service that sends your sign-in code: Cloudflare’s email sending, or Resend where the site is set to use it. It receives your email address and the code. When you tell the maker a piece is dark, it carries that message and its photo too.',
      'Nothing is sold.',
    ],
  },
  {
    id: 'pieces',
    title: 'The pieces you hold',
    lines: [
      'To show you your pieces, Lightweaver asks the registry of registered pieces which ones are kept by your email address or Google account. It only reads the answer, and asks again each time rather than keeping a copy.',
    ],
  },
  {
    id: 'card',
    title: 'The card',
    lines: [
      'The card itself never contacts the internet. Your phone or computer talks to it directly on your own Wi-Fi.',
    ],
  },
];

export default function PrivacyHelp({ onBack }) {
  const address = String(OWNER_HELP_CONTACT || '').trim();
  useEffect(() => { document.getElementById('privacy-help-title')?.focus?.(); }, []);
  return (
    <main className="screen privacy-help" data-testid="privacy-help" aria-label="Privacy and help">
      <div className="privacy-help-body">
        <header className="privacy-help-head">
          <h1 id="privacy-help-title" tabIndex={-1}>Privacy and help</h1>
          <button type="button" className="btn ghost-sm" data-testid="privacy-help-back" onClick={onBack}>Back</button>
        </header>
        {PRIVACY_CARDS.map(card => (
          <section key={card.id} className="privacy-card" data-testid={`privacy-card-${card.id}`}>
            <h2>{card.title}</h2>
            {card.lines.map(line => <p key={line}>{line}</p>)}
          </section>
        ))}
        <section className="privacy-card" data-testid="privacy-card-help">
          <h2>To see or delete what is held</h2>
          {address ? (
            <p>Write to <a href={`mailto:${address}`}>{address}</a> and say which email address you sign in with.</p>
          ) : (
            <p>Write to the person who gave you your piece and say which email address you sign in with.</p>
          )}
        </section>
      </div>
    </main>
  );
}
