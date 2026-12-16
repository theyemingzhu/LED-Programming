// "Need help? Write to <address>", or nothing while the address is not set.
// The address lives in lib/ownerHelp.js (a marked placeholder until it is named).
import { OWNER_HELP_CONTACT } from '../../lib/ownerHelp.js';
import './owner-help.css';

export function OwnerHelpLine({ contact = OWNER_HELP_CONTACT }) {
  const address = String(contact || '').trim();
  if (!address) return null;
  return (
    <p className="owner-help" data-testid="owner-help">
      Need help? Write to <a href={`mailto:${address}`}>{address}</a>
    </p>
  );
}
