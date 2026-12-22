// Tell other tabs to check their own server session. This message never
// carries an account name, credential or instruction to open a project.
const ACCOUNT_NOTICE = 'lw_studio_account_change_v1';
export const BEFORE_ACCOUNT_CHANGE = 'lightweaver:before-account-change';

export function announceAccountChange() {
  try {
    window.localStorage.setItem(ACCOUNT_NOTICE, crypto.randomUUID());
  } catch { /* The account assertion on library requests remains authoritative. */ }
}

export function watchAccountChanges(check) {
  const changed = event => {
    if (event.key === ACCOUNT_NOTICE) check();
  };
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}
