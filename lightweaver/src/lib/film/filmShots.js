// Where the camera is at any moment of a film. Pure: sizes in millimetres, time in
// seconds. The camera always looks at the piece, hung with its middle at eye height.
const rad = degrees => degrees * Math.PI / 180;
const mix = (a, b, k) => a + (b - a) * k;
const smooth = k => { const x = Math.max(0, Math.min(1, k)); return x * x * x * (x * (x * 6 - 15) + 10); };
// Starts and ends gently but never stands still, for one long move.
const glide = k => mix(k, smooth(k), 0.55);
const FOV = 24; // degrees, top to bottom of a wide picture: a portrait lens, so little is stretched

export const CAMERAS = [
  { id: 'film', name: 'Short film', note: 'The room, two close details, then the whole piece' },
  { id: 'closer', name: 'Move closer', note: 'From the room to the piece' },
  { id: 'reveal', name: 'Pull back', note: 'From one detail to the whole piece' },
  { id: 'drift', name: 'Drift past', note: 'A slow walk from side to side' },
  { id: 'still', name: 'Stand still', note: 'One steady view' },
];

/** How high the middle of the piece hangs above the floor. */
export const hangingHeight = scene => Math.max(1500, scene.height / 2 + 620);

// How far to stand so the piece fills `share` of the picture.
function standBack(scene, shape, share, fov) {
  const tall = Math.tan(fov / 2) * 2;
  return Math.max(scene.height / share / tall, scene.width / share / (tall * shape)) + scene.front;
}

const lens = shape => rad(shape < 1 ? FOV * 1.45 : FOV);

/** A camera at `distance`, turned `yaw` and `pitch` degrees round the point it looks at. */
export function cameraAt({ x = 0, y = 0, z = 0, distance, yaw = 0, pitch = 0, fov, iris = 9 }) {
  const a = rad(yaw); const b = rad(pitch);
  const from = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  const ahead = from.map(value => -value);
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const up = [right[1] * ahead[2] - right[2] * ahead[1], right[2] * ahead[0] - right[0] * ahead[2], right[0] * ahead[1] - right[1] * ahead[0]];
  return { eye: [x + from[0] * distance, y + from[1] * distance, z + from[2] * distance], ahead, right, up, fov, focus: distance, iris };
}

/**
 * The places worth a close look: where light and cut edges meet, apart from each other.
 * Without wood it is where the lights are thickest.
 */
export function detailSpots(scene, count = 3) {
  const cell = scene.side / 9;
  const cells = new Map();
  for (const led of scene.leds) {
    const key = `${Math.round(led.x / cell)},${Math.round(led.y / cell)}`;
    const at = cells.get(key) || { x: 0, y: 0, n: 0 };
    at.x += led.x; at.y += led.y; at.n += 1;
    cells.set(key, at);
  }
  const spots = [...cells.values()].map(({ x, y, n }) => ({ x: x / n, y: y / n, n }));
  const most = Math.max(1, ...spots.map(spot => spot.n));
  // Details off the middle, and towards the top, read best: they show depth and are lit well.
  const worth = spot => spot.n / most + 0.5 * Math.min(1, Math.hypot(spot.x / (scene.width / 2), spot.y / (scene.height / 2)) / 0.7)
    + 0.15 * spot.y / (scene.height / 2);
  const picked = [];
  while (picked.length < count && spots.length) {
    const best = spots.reduce((top, spot) => {
      const away = Math.min(1, ...picked.map(other => Math.hypot(other.x - spot.x, other.y - spot.y) / (scene.side * 0.55)));
      const score = worth(spot) * (picked.length ? away * away : 1);
      return !top || score > top.score ? { spot, score } : top;
    }, null);
    picked.push(best.spot);
    spots.splice(spots.indexOf(best.spot), 1);
  }
  while (picked.length < count) picked.push(picked[0] || { x: 0, y: 0 });
  return picked;
}

function moves(scene, shape) {
  const fov = lens(shape);
  const whole = share => standBack(scene, shape, share, fov);
  const spots = detailSpots(scene, 3);
  const z = scene.front;
  const near = Math.max(170, scene.side * 0.40) / (Math.tan(fov / 2) * 2) / Math.max(1, shape * 0.75);
  const room = Math.min(whole(shape < 1 ? 0.62 : 0.33), 7200);
  // Aim lower from far away, so the floor is in the picture.
  const low = -Math.min(scene.height * 0.75, 620);
  const detail = (spot, k, side) => cameraAt({
    x: spot.x * 0.97 + side * scene.side * 0.05 * (k - 0.5), y: spot.y * 0.97 + scene.side * 0.025 * (k - 0.5), z,
    distance: near * mix(1.08, 0.92, k), yaw: side * mix(27, 15, k), pitch: mix(-7, 4, k), fov, iris: 13,
  });
  return {
    room: k => cameraAt({ y: mix(low, low * 0.72, k), distance: room * mix(1, 0.86, k), yaw: mix(-15, -9, k), pitch: 1.5, fov }),
    first: k => detail(spots[0], k, 1),
    second: k => detail(spots[1], k, -1),
    whole: k => cameraAt({ y: 0, distance: whole(mix(0.70, 0.80, k)), yaw: mix(9, 0, k), pitch: mix(-2.5, 0, k), fov }),
    closer: k => cameraAt({ y: mix(low, 0, smooth(k)), distance: Math.exp(mix(Math.log(room), Math.log(whole(0.84)), glide(k))), yaw: mix(-16, 0, glide(k)), pitch: mix(1.5, 0, k), fov }),
    reveal: k => {
      const e = smooth(k * 1.02);
      return cameraAt({
        x: mix(spots[0].x, 0, e), y: mix(spots[0].y, 0, e), z,
        distance: Math.exp(mix(Math.log(near * 0.95), Math.log(whole(0.76)), e)), yaw: mix(24, 0, e), pitch: mix(-8, 0, e), fov, iris: 12,
      });
    },
    drift: k => cameraAt({ x: mix(-1, 1, glide(k)) * scene.width * 0.05, distance: whole(0.74), yaw: mix(-19, 19, glide(k)), pitch: -1.5 + 2.5 * k, fov }),
    still: () => cameraAt({ distance: whole(0.74), fov }),
  };
}

const EDIT = [['room', 0.27], ['first', 0.22], ['second', 0.20], ['whole', 0.31]];

/**
 * The film's shots in order: [{ from, to, at(k) }] in seconds. A very short film keeps
 * fewer of them, so none is over before it is seen.
 */
export function shotList({ scene, shape = 16 / 9, camera = 'film', seconds }) {
  const all = moves(scene, shape);
  if (camera !== 'film') return [{ from: 0, to: seconds, at: all[camera] || all.still }];
  const edit = seconds < 9 ? [['first', 0.42], ['whole', 0.58]] : seconds < 14 ? [['room', 0.32], ['first', 0.28], ['whole', 0.40]] : EDIT;
  // A long film goes round the details again instead of holding one for minutes.
  const rounds = Math.max(1, Math.round(seconds / 45));
  const list = Array.from({ length: rounds }, () => edit).flat();
  let from = 0;
  return list.map(([name, share]) => {
    const shot = { from, to: from + share * seconds / rounds, at: all[name] };
    from = shot.to;
    return shot;
  });
}

export const CUT_SECONDS = 0.7; // one shot fades into the next

/** What the camera sees at `t`: one view, or two while one shot fades into the next. */
export function viewsAt(shots, t) {
  const index = Math.max(0, shots.findIndex(shot => t < shot.to));
  const at = t >= shots[shots.length - 1].to ? shots.length - 1 : index;
  const place = shot => shot.at(Math.max(0, Math.min(1, (t - shot.from) / (shot.to - shot.from))));
  const shot = shots[at];
  const next = shots[at + 1];
  const into = next ? (t - (shot.to - CUT_SECONDS)) / CUT_SECONDS : 0;
  // The next shot is already moving when it fades in.
  if (into > 0) return { camera: place(shot), next: next.at(Math.max(0, (t - next.from) / (next.to - next.from))), mix: smooth(into) };
  return { camera: place(shot), next: null, mix: 0 };
}
