import { useCallback, useState } from 'react';

import { readPlaceSet, writePlaceSet } from '../../lib/placeSet.js';

// Whether a place's pieces are locked together and how they play, kept in this browser.
export function usePlaceSet(placeId) {
  const [set, setSet] = useState(() => readPlaceSet(placeId));
  const change = useCallback(part => setSet(now => writePlaceSet(placeId, { ...now, ...part })), [placeId]);
  const setLocked = useCallback(locked => change({ locked }), [change]);
  const setPlay = useCallback(play => change({ play }), [change]);
  return { ...set, setLocked, setPlay };
}
