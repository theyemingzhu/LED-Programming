// The piece was lit on Patterns: Layout, opened next, keeps it lit instead of
// starting with dark dots. Taken once, by the next Layout, for one open document.
let lit = null;
export function keepPieceLit(projectId, generation) { lit = { projectId, generation }; }
export function takeLitPiece(projectId, generation) {
  const same = Boolean(lit && lit.projectId === projectId && lit.generation === generation);
  lit = null;
  return same;
}
