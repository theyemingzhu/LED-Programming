// One instance per sign-in. A later list request supersedes an earlier
// one, even if the later request fails and we keep the last confirmed rows.
export function artworkListRequests(scope) {
  let read = 0;
  let update = 0;
  const confirmed = new Map();
  return {
    beginRead() {
      const mine = ++read;
      return () => scope.active && mine === read;
    },
    beginUpdate(id, kind = 'update') {
      // A seen report and a publication can finish in either order. They
      // confirm different fields and neither can supersede a card change.
      const key = `${kind}:${id}`;
      const mine = ++update;
      return row => {
        if (!scope.active || !id || row?.id !== id || confirmed.get(key) >= mine) return false;
        confirmed.set(key, mine);
        return true;
      };
    },
  };
}

// An update response is a complete server row, including fields cleared by
// replacing a card. Never reconstruct it from the request or add a missing row.
export function replaceListedArtwork(current, scope, row, kind = 'update') {
  if (current.scope !== scope || !current.loaded) return current;
  const index = current.artworks.findIndex(artwork => artwork.id === row.id);
  if (index < 0) return current;
  const previous = current.artworks[index];
  let next = row;
  if (kind !== 'update') {
    // Reports and sends never assign a project or a card. A response for
    // the old installation must not restore its address or installed version.
    if (previous.cardId !== row.cardId || previous.projectId !== row.projectId) return current;
    next = { ...previous };
    const copy = fields => {
      for (const field of fields) if (Object.hasOwn(row, field)) next[field] = row[field];
    };
    if (kind === 'publish') copy(['publishedRevision', 'publishedAt', 'publishedBy']);
    if (kind === 'install') copy(['installedRevision', 'installedAt']);
    if ((kind === 'seen' || kind === 'install') && (!previous.seenAt || row.seenAt >= previous.seenAt)) {
      copy(['seenAt', 'firmwareVersion', 'buildNumber', 'cardAddress', 'cardHostname']);
    }
  }
  const artworks = current.artworks.slice();
  artworks[index] = next;
  return { ...current, artworks };
}
