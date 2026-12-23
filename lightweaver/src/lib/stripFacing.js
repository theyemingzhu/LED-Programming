// Which way a strip's light points: degrees clockwise from up (0 = up,
// 90 = right), or null when it shines all around.
//
// New and imported strips are stored as `emit: 'dir', angle: 0` without anyone
// having aimed them, so that pair alone does not count. Aiming a strip in its
// Advanced settings also stores `facingSet`; a strip aimed before that key
// existed is recognised by an angle other than 0.
export function stripFacingAngle(strip) {
  if (!strip || strip.emit === 'omni') return null;
  const angle = Number(strip.angle);
  if (!Number.isFinite(angle)) return null;
  return strip.facingSet === true || angle !== 0 ? angle : null;
}
