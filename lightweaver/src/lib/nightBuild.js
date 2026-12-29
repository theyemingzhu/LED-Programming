// Preparing what a piece fetches by itself at night (the daily check,
// docs/card-daily-check.md). Building a card config takes more than the website
// may spend on one request, so a browser does it: Studio when a version is
// sent or the piece reported something new, and the owner's own page when they
// save looks. It is the same card config "Load version" writes, made by the
// same functions, with the owner's looks on top.
//
// Loaded on demand: it brings the whole save path with it.
import { prepareClientLoad } from '../client/clientProjectLoad.js';
import { applyOwnerSet } from './ownerSet.js';

// What may stand in the way for good. Anything else is thrown and tried again later.
const PROBLEMS = ['wiring-changed', 'recordings', 'different-project', 'card-unsupported', 'storage-full', 'invalid-project'];

const base64 = bytes => {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** The body of PUT /artworks/:id/daily-check/build. `check` is what GET /daily-check answered. */
export async function makeNightBuild({ check, project, ownerSet }) {
  const made = { revision: check.revision, ownerSetVersion: check.ownerSetVersion, evidenceKey: check.evidenceKey };
  const current = { ...check.evidence, cardId: check.cardId };
  try {
    const laid = ownerSet ? applyOwnerSet(project, ownerSet) : project;
    const { payload, tables } = await prepareClientLoad({ project: laid, status: current, current, fromStudio: true, withTable: true });
    return {
      ...made,
      config: payload.config,
      files: tables.map(table => ({ kind: table.kind, file: table.file, sha256: table.sha256, data: base64(table.bytes) })),
    };
  } catch (cause) {
    if (!PROBLEMS.includes(cause?.code)) throw cause;
    return { ...made, problem: cause.code };
  }
}

/** Prepares and stores it when the piece waits for one. Answers whether something was stored. */
export async function prepareForNight({ client, artworkId }) {
  const check = await client.readDailyCheck(artworkId);
  if (!check.on || !check.needsBuild || !check.evidence) return false;
  const { artwork, project } = await client.readPublishedArtwork(artworkId);
  // Sent again while we were reading: the next look at the list starts over.
  if (artwork.publishedRevision !== check.revision) return false;
  const { set, version } = await client.readOwnerSet(artworkId);
  if (version !== check.ownerSetVersion) return false;
  await client.saveDailyBuild(artworkId, await makeNightBuild({ check, project, ownerSet: set }));
  return true;
}
