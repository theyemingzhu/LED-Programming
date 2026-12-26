import { useEffect, useRef, useState } from 'react';
import { onLightsLetGo } from '../../../lib/lightsHold.js';

// "Stop lights" means stop: the piece stays dark until the open design changes
// here, and then follows again. Anything else that borrowed the lights (a save,
// a light check) gives them back by itself. `onLetGo` runs for every reason.
export function useFollowStopped(design, onLetGo) {
  const [stoppedAt, setStoppedAt] = useState(null);
  const latest = useRef({ design, onLetGo });
  latest.current = { design, onLetGo };
  useEffect(() => onLightsLetGo(why => {
    if (why === 'stop') setStoppedAt({ design: latest.current.design });
    latest.current.onLetGo?.(why);
  }), []);
  return Boolean(stoppedAt && stoppedAt.design === design);
}
