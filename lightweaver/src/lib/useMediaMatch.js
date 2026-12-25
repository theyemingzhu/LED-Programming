import { useEffect, useState } from 'react';

// A finger is the main pointer: a phone or a tablet.
export const TOUCH_QUERY = '(pointer: coarse)';

export function useMediaMatch(queryText) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(queryText).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(queryText);
    const onChange = event => setMatches(event.matches);
    setMatches(query.matches);
    if (query.addEventListener) query.addEventListener('change', onChange);
    else query.addListener(onChange);
    return () => {
      if (query.removeEventListener) query.removeEventListener('change', onChange);
      else query.removeListener(onChange);
    };
  }, [queryText]);
  return matches;
}
