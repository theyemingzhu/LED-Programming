import cardStatus from './card-status.mjs';
import streamTiming from './stream-timing.mjs';
import restartRecovery from './restart-recovery.mjs';
import crashRecord from './crash-record.mjs';
import wallCheck from './wall-check.mjs';
import handsPowerPull from './hands-power-pull.mjs';
import handsWifiRollback from './hands-wifi-rollback.mjs';

// Order matters: reads first, the stream before the restart, the crash record
// last so it sees anything the earlier proofs provoked.
export const PROOFS = [cardStatus, wallCheck, streamTiming, restartRecovery, crashRecord, handsPowerPull, handsWifiRollback];
