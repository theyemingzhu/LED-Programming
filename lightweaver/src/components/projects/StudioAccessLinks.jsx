import { useEffect, useId, useRef, useState } from 'react';
import { studioAccessUrl } from '../../lib/studioAccessLink.js';
import './studio-access.css';

const when = value => new Date(value).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

// The server returns a key only at creation. Keep it in this Owner panel
// while the link is active, never in the project, storage or account list.
export function StudioAccessLinks({ library, disabled }) {
  const panelId = useId();
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('give') === 'admin');
  const [links, setLinks] = useState([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [manual, setManual] = useState('');
  const lock = useRef(false);
  const mounted = useRef(false);
  const locked = disabled || Boolean(busy);

  const copy = async link => {
    try {
      await navigator.clipboard.writeText(studioAccessUrl(link.key));
      setNotice('Link copied. Send it privately to one person.');
    } catch {
      setManual(link.id);
      setNotice('Select the link below and copy it.');
    }
  };

  const run = async (action, row) => {
    if (lock.current || disabled || (!ready && action !== 'refresh')) return;
    lock.current = true;
    setBusy(action);
    setNotice('');
    setManual('');
    try {
      if (action === 'copy') {
        if (Date.parse(row.expiresAt) <= Date.now()) {
          setReady(false);
          setNotice('This link expired. Refresh to see which links are still available.');
          return;
        }
        await copy(row);
        return;
      }
      const result = action === 'create' ? await library.createAccessLink()
        : action === 'cancel' ? await library.cancelAccessLink(row.id)
          : await library.listAccessLinks();
      if (!result.ok) {
        setReady(false);
        setNotice(result.error?.code === 'access_link_limit'
          ? 'Ten links are still active. Refresh, then turn one off before making another.'
          : action === 'refresh' ? 'Couldn’t check the links. Try refreshing.'
            : action === 'cancel' ? 'Couldn’t confirm whether the link is off. Refresh to check who has access.'
              : 'Couldn’t confirm whether a link was created. Refresh before making another.');
        return;
      }
      if (action === 'refresh') {
        setLinks(previous => result.value.map(link => ({
          ...link, key: link.claimedAt ? undefined : previous.find(item => item.id === link.id)?.key,
        })));
        setReady(true);
      } else if (action === 'cancel') {
        setLinks(previous => previous.filter(item => item.id !== row.id));
        setNotice('Link turned off.');
      } else {
        const created = { ...result.value.link, key: result.value.token };
        setLinks(previous => [created, ...previous]);
        if (mounted.current && document.visibilityState === 'visible') await copy(created);
        else setNotice('Your link is ready. Copy it before leaving Account.');
      }
    } finally {
      lock.current = false;
      setBusy('');
    }
  };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // A direct Owner link opens this panel after sign-in. It only reads the
  // current list. Creating access always takes a separate, explicit press.
  useEffect(() => {
    if (open) void run('refresh');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="studio-access-links" aria-label="Studio Admin links">
      <div className="studio-access-actions">
        <button type="button" className="btn" aria-controls={panelId} aria-expanded={open} disabled={locked}
          onClick={() => setOpen(!open)}>Give access</button>
        {!open && <span>Invite a Studio Admin by link</span>}
      </div>
      <div className="studio-access-details" id={panelId} hidden={!open}>
        <strong>Studio Admin</strong>
        <p>Can edit every project, review drafts and manage artworks. Only Owners can manage accounts or change who has access.</p>
        <p>For a new person or an existing Worker. Send privately. The first person to accept with Google gets access. An unused link expires in 24 hours.</p>
        <div className="studio-access-actions">
          <button type="button" className="btn primary" disabled={locked || !ready}
            onClick={event => { if (event.detail < 2) void run('create'); }}
            onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
            {busy === 'create' ? 'Creating…' : 'Create and copy admin link'}
          </button>
          <button type="button" className="btn ghost-sm" disabled={locked}
            onClick={() => void run('refresh')}>{busy === 'refresh' ? 'Checking…' : 'Refresh links'}</button>
        </div>
        {notice && <p role={ready ? 'status' : 'alert'}>{notice}</p>}
        {links.map(link => (
          <div className="studio-access-row" role="group" aria-label={`Link ${link.id.slice(0, 6)}`} key={link.id}>
            {link.claimedAt ? <p>Used by <strong>{link.email}</strong> · {when(link.claimedAt)}</p> : (
              <>
                <div className="studio-access-actions">
                  <span>Link {link.id.slice(0, 6)} · Expires {when(link.expiresAt)}</span>
                  {link.key && <button type="button" className="btn" disabled={locked || !ready}
                    onClick={() => void run('copy', link)}>Copy again</button>}
                  <button type="button" className="btn" disabled={locked || !ready}
                    onClick={() => void run('cancel', link)}>Turn off link</button>
                </div>
                {manual === link.id && link.key && <input readOnly className="pm-input" aria-label="Studio Admin link"
                  value={studioAccessUrl(link.key)} onFocus={event => event.currentTarget.select()} />}
              </>
            )}
          </div>
        ))}
        {links.some(link => link.claimedAt) && <p>To remove someone’s access, open Manage accounts below.</p>}
      </div>
    </section>
  );
}
