// The quiet "Privacy and help" text link. Where leaving would lose work (the
// Studio, Your pieces), it opens in a new tab; on the door cards it simply goes.
import { ABOUT_HASH } from '../../lib/frontDoor.js';
import './privacy-help.css';

export function PrivacyHelpLink({ newTab = false, className = '' }) {
  return (
    <a
      className={`privacy-help-link ${className}`.trim()}
      data-testid="privacy-help-link"
      href={`${typeof window === 'undefined' ? '' : window.location.pathname}${ABOUT_HASH}`}
      {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
    >
      Privacy and help
    </a>
  );
}
