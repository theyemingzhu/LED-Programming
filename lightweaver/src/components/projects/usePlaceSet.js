import { useCallback, useState } from 'react';

import { placeTarget, readPlaceSet, writePlaceSet } from '../../lib/placeSet.js';

// Who a press in a place is for ('all' or one piece's id) and how the pieces play
// together, kept in this browser.
export function usePlaceSet(placeId, artworks) {
  const [set, setSet] = useState(() => readPlaceSet(placeId));
  const change = useCallback(part => setSet(now => writePlaceSet(placeId, { ...now, ...part })), [placeId]);
  const setTarget = useCallback(target => change({ target }), [change]);
  const setPlay = useCallback(play => change({ play }), [change]);
  return { play: set.play, target: placeTarget(set.target, artworks), setTarget, setPlay };
}
