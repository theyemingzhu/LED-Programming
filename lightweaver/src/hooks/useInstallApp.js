import { useCallback, useEffect, useState } from 'react';
import { hideInstallOffer, installAppState, promptInstall, subscribeInstallApp } from '../lib/installApp.js';

// The install offer as React state: { status, offerHidden, applePhone, install, hide }.
export function useInstallApp() {
  const [state, setState] = useState(() => installAppState());
  useEffect(() => subscribeInstallApp(() => setState(installAppState())), []);
  const install = useCallback(() => promptInstall(), []);
  const hide = useCallback(() => hideInstallOffer(), []);
  return { ...state, install, hide };
}
