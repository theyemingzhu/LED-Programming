// Drawing a wall is a read only. The published version is the only source
// available to customers. Makers may also preview an unpublished assignment,
// but only from the active project and exact revision visible in the library.
export async function readWallProject(artwork, { active = [], client, allowed = false, current = () => true }) {
  if (!artwork?.id || !current()) return null;
  try {
    if (artwork.publishedRevision) {
      const read = await client.readPublishedArtwork(artwork.id);
      return current() && read?.artwork?.id === artwork.id
        && read.artwork.publishedRevision === artwork.publishedRevision ? read.project : null;
    }
    if (!allowed || !artwork.projectId) return null;
    const meta = active.find(row => row.id === artwork.projectId);
    if (!meta || !Number.isInteger(meta.revision) || meta.revision < 1) return null;
    const row = await client.readProject(meta.id);
    if (!current() || row?.id !== meta.id || row.revision !== meta.revision
      || !row.document?.id || (meta.embeddedProjectId && row.document.id !== meta.embeddedProjectId)) return null;
    return row.document;
  } catch {
    // A missing drawing grants no authority and never starts a publish.
    return null;
  }
}
