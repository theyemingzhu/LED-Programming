import { useEffect, useRef } from 'react';
import { followRetryDelay } from '../../../lib/followState.js';

// After the lights stop following, clears the fault again a little later so the
// page can try once more. A stretch that worked starts the waits over.
export function useFollowRetry(problem, clear, working) {
  const failures = useRef(0);
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => { if (working) failures.current = 0; }, [working]);
  useEffect(() => {
    if (!problem) return undefined;
    failures.current += 1;
    const timer = setTimeout(() => clearRef.current(), followRetryDelay(failures.current));
    return () => clearTimeout(timer);
  }, [problem]);
}
