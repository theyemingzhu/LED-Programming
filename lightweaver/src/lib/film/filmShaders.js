// The pictures a film is made of (WebGL2). Everything is in millimetres: the wall is
// z = 0, sheets of wood stand in front of it, the camera looks along -z.
//   ROOM    once: how much of the room's own light reaches each surface.
//   LAMP    every frame: the light of every LED on every surface, stopped by the wood between.
//   SCENE   every frame, a few times: the camera's view, with real depth in the cuts.
//   RIBBON  strips you can see, and BULB the LEDs that face you.
//   SHRINK, GROW and FINISH: the lens and the film.

export const SHEETS = 8;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
`;

// Every surface has the light map's frame, every sheet the wood map's frame.
const MAPS = `
uniform sampler2DArray uField;  // distance to the nearest cut edge, below 0 in the wood
uniform sampler2DArray uMask;   // how much wood, with smaller copies for soft shadows
uniform float uWoodSide, uLightSide;
uniform int uSheets;
uniform float uBack[${SHEETS}], uFront[${SHEETS}];
vec2 woodAt(vec2 p) { return vec2(p.x, -p.y) / uWoodSide + .5; }
vec2 lightAt(vec2 p) { return vec2(p.x, -p.y) / uLightSide + .5; }
float field(int i, vec2 p) {
  vec2 inside = clamp(p, vec2(-uWoodSide * .498), vec2(uWoodSide * .498));
  return texture(uField, vec3(woodAt(inside), float(i))).r + distance(p, inside);
}
float wood(int i, vec2 p, float lod) {
  vec2 uv = woodAt(p);
  vec2 off = max(vec2(0.), abs(uv - .5) - .5);
  return off.x + off.y > 0. ? 0. : textureLod(uMask, vec3(uv, float(i)), lod).r;
}
`;

const NOISE = `
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
`;

export const COVER_VERTEX = `${HEAD}
in vec2 corner;
void main() { gl_Position = vec4(corner * 2. - 1., 0., 1.); }`;

// --- the room's own light, once per surface ----------------------------------

export const ROOM = `${HEAD}${MAPS}
uniform float uSize;
uniform int uSurface;
out vec4 frag;
const int N = 96;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize - .5;
  vec2 p = vec2(uv.x, -uv.y) * uLightSide;
  float z = uSurface > 0 ? uFront[uSurface - 1] : 0.;
  float open = 0., lamp = 0., texel = uWoodSide / float(textureSize(uMask, 0).x);
  for (int k = 0; k < N; k++) {
    float u = (float(k) + .5) / float(N), a = float(k) * 2.39996323;
    // All the sky in front of the wall, by the cosine.
    vec3 d = vec3(sqrt(u) * vec2(cos(a), sin(a)), sqrt(1. - u * .985));
    // A wide soft lamp, up and to the left.
    vec3 l = normalize(vec3(-.55, .78, .95) + .30 * vec3(sqrt(u) * cos(a), sqrt(u) * sin(a), 0.));
    float seen = 1., lit = 1.;
    for (int i = uSurface; i < uSheets; i++) {
      float up = uFront[i] - z;
      vec2 q = p + d.xy / d.z * up;
      seen *= 1. - wood(i, q, log2(max(1., up * .34 / texel)));
      q = p + l.xy / l.z * up;
      lit *= 1. - wood(i, q, log2(max(1., up * .10 / texel)));
    }
    open += seen; lamp += lit;
  }
  frag = vec4(lamp / float(N), open / float(N), 0., 1.);
}`;

// --- the light of the LEDs on each surface --------------------------------------
//
// Drawn in two parts, because one LED reaches a long way: the bright pool right by it at
// full size (uFar 0), and the wide faint light on a small map (uFar 1) that is stretched
// under the first. The two weights add up to one, so the join does not show.

export const LAMP_VERTEX = `${HEAD}
in vec2 corner;
in vec3 aSpot;    // where the LED is
in vec4 aKind;    // aim (0 back, 1 side, 2 front), sheets behind it, throw x, throw y
in vec2 aRun;     // which way its strip runs
in vec4 aColour;
uniform float uLightSide, uSurfaceZ, uFar;
uniform int uSurface;
out vec2 vAt;
flat out vec3 vSpot;
flat out vec4 vKind;
flat out vec3 vColour;
flat out vec2 vRun;
flat out float vHeight;
void main() {
  int depth = int(aKind.y + .5);
  bool back = aKind.x < .5;
  float height = max(1.5, aSpot.z - uSurfaceZ);
  // Light aimed back reaches every surface behind it; the rest only grazes its own.
  bool lands = back ? uSurface <= depth : uSurface == depth;
  float reach = back ? min(height * (uFar > .5 ? 24. : 8.), uLightSide) : 260.;
  vAt = aSpot.xy + (corner * 2. - 1.) * reach;
  vSpot = aSpot; vKind = aKind; vRun = aRun; vHeight = height;
  vec3 c = aColour.rgb;
  vColour = pow(c, vec3(2.2));
  if (!lands || (!back && uFar > .5) || max(c.r, max(c.g, c.b)) < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
  gl_Position = vec4(vec2(vAt.x, -vAt.y) / uLightSide * 2., 0., 1.);
}`;

export const LAMP = `${HEAD}${MAPS}
in vec2 vAt;
flat in vec3 vSpot;
flat in vec4 vKind;
flat in vec3 vColour;
flat in vec2 vRun;
flat in float vHeight;
uniform float uSurfaceZ, uFar;
uniform int uSurface;
out vec4 frag;
float falls(float h2, float r2) { float s = h2 + r2; return h2 / (s * s); }
void main() {
  vec2 way = vAt - vSpot.xy;
  float r2 = dot(way, way), h = vHeight, h2 = h * h;
  if (vKind.x < .5) {
    float clear = 1., far = 1.;
    int depth = int(vKind.y + .5);
    float texel = uWoodSide / float(textureSize(uMask, 0).x);
    for (int i = uSurface; i < depth; i++) {
      float t = (vSpot.z - (uBack[i] + uFront[i]) * .5) / (vSpot.z - uSurfaceZ);
      vec2 q = mix(vSpot.xy, vAt, t);
      clear *= 1. - wood(i, q, log2(max(1., 3. / texel)));
      far *= 1. - wood(i, q, log2(max(1., 14. / texel)));
    }
    // Straight from the LED, plus what bounces between the wall and the back of the wood.
    float near = smoothstep(h2 * 60., h2 * 12., r2);
    float e = uFar > .5
      ? falls(h2, r2) * far * (1. - near) + .55 * falls(h2 * 9., r2) * far + .16 * falls(h2 * 64., r2) * far
      : falls(h2, r2) * clear * near;
    float edge = h * 24.;
    e *= smoothstep(edge * edge, edge * edge * .36, r2);
    frag = vec4(vColour * e, 1.);
    return;
  }
  float r = sqrt(r2) + .001;
  vec2 dir = way / r;
  float e;
  if (vKind.x < 1.5) {
    // On its side: light runs out over the surface, one way or both.
    vec2 across = vec2(-vRun.y, vRun.x);
    float forward = dot(vKind.zw, vKind.zw) > .1 ? max(0., dot(dir, vKind.zw)) : abs(dot(dir, across)) * .7;
    e = forward * 6. * r / pow(r2 + 36., 1.5) * .55;
  } else {
    // Facing out: only the spill round its own strip.
    e = .10 * falls(144., r2) + .020 * falls(3600., r2);
  }
  e *= smoothstep(67600., 14000., r2);
  frag = vec4(vColour * e, 1.);
}`;

// --- the camera's view ------------------------------------------------------------

const CAMERA = `
uniform vec3 uEye, uRight, uUp, uAhead;
uniform vec2 uLens;            // half width and half height of the view, at one unit away
uniform float uFocus, uPixel;  // where it is sharp; the size of a pixel at one unit away
uniform vec2 uNudge, uIris;    // this pass's place inside the pixel and inside the lens
`;

export const SCENE = `${HEAD}${MAPS}${NOISE}${CAMERA}
uniform sampler2DArray uRoom, uLight;
uniform vec2 uView;
uniform float uGain, uAmbient, uLamp, uFloor, uBench, uPass;
uniform vec3 uWall, uWoodDark, uWoodLight, uPiece;
uniform float uGrain;          // how strongly the wood is figured
uniform vec3 uFill;            // the room, lit by the piece itself
out vec4 frag;

const vec3 EVENING = vec3(1., .72, .46);
const vec3 SKY = vec3(.80, .82, .92);

// Fades detail out before it is smaller than a pixel, so nothing shimmers.
float keep(float size, float px) { return smoothstep(size * .75, size * .25, px); }

vec3 timber(int i, vec2 p, float px, out float bump) {
  vec2 q = p + vec2(float(i) * 317.3 + 40., float(i) * 173.7);
  // The grain runs along x. Growth rings lie at a slant through the board, so they spread
  // into long uneven bands; then fibres and pores.
  float bend = (noise(q * vec2(.0019, .0052)) - .5) * 210. + (noise(q * vec2(.006, .022)) - .5) * 26. + (noise(q * vec2(.021, .11)) - .5) * 3.;
  float ring = (q.y + bend) * .052;
  float line = fract(ring), year = hash(vec2(floor(ring), 5.));
  float rings = smoothstep(0., .80, line) * smoothstep(1., .86, line) * (.45 + .55 * year);
  float fibre = noise(q * vec2(.030, 1.5)) * .6 + noise(q * vec2(.075, 4.2)) * .4;
  float pore = smoothstep(.70, .93, noise(q * vec2(.11, 3.1) + 9.)) * keep(.9, px);
  float broad = noise(q * vec2(.0016, .006) + 3.);
  float tone = .56 + (rings - .35) * .50 * uGrain * keep(16., px) + (fibre - .5) * .42 * keep(1.4, px) + (broad - .5) * .6;
  bump = (fibre - .5) * keep(1., px);
  vec3 c = mix(uWoodDark, uWoodLight, clamp(tone, 0., 1.));
  return c * (1. - .42 * pore * uGrain);
}

float plaster(vec2 p, float px) {
  return (noise(p * .006) - .5) * .5 + (noise(p * .021 + 7.) - .5) * .32 * keep(48., px)
    + (noise(p * .11 + 3.) - .5) * .20 * keep(9., px) + (noise(p * vec2(.52, .47)) - .5) * .12 * keep(2., px);
}

vec3 glow(int surface, vec2 p, float lod) {
  vec2 uv = lightAt(p), off = max(vec2(0.), abs(uv - .5) - .496);
  return textureLod(uLight, vec3(clamp(uv, .004, .996), float(surface)), lod).rgb * exp(-dot(off, off) * 60.) * uGain;
}

vec2 room(int surface, vec2 p) {
  vec2 uv = lightAt(p), off = max(vec2(0.), abs(uv - .5) - .47);
  return mix(vec2(1.), texture(uRoom, vec3(clamp(uv, .002, .998), float(surface))).rg, exp(-dot(off, off) * 900.));
}

vec3 roomLight(vec2 r, vec2 p) {
  // A lamp somewhere to the upper left: stronger there, gone towards the far corner.
  float near = exp(-dot((p - vec2(-900., 700.)) / vec2(2600., 2200.), (p - vec2(-900., 700.)) / vec2(2600., 2200.)));
  return EVENING * uLamp * r.x * (.25 + .95 * near) + SKY * uAmbient * r.y + uFill * r.y;
}

vec3 front(int i, vec2 p, float d, float px, vec3 rd) {
  float bump;
  vec3 c = timber(i, p, px, bump);
  // The laser toasts the wood beside a cut.
  c *= 1. - .62 * exp(min(d, 0.) / 1.1) * keep(6., px);
  vec3 lit = glow(i + 1, p, 0.) * (1. + bump * .5) + roomLight(room(i + 1, p), p) * (1. + bump * .35);
  // A thin satin finish picks up the lamp.
  vec3 n = normalize(vec3(-bump * .10, bump * .16, 1.));
  float shine = pow(max(0., dot(reflect(rd, n), normalize(vec3(-.55, .78, .95)))), 24.);
  return c * lit + EVENING * uLamp * shine * .10 * room(i + 1, p).x;
}

vec3 cut(int i, vec2 p, float deep, float px) {
  // The burnt inside of a cut. Light from behind climbs it.
  float e = 1.6;
  vec2 n = vec2(field(i, p + vec2(e, 0.)) - field(i, p - vec2(e, 0.)), field(i, p + vec2(0., e)) - field(i, p - vec2(0., e)));
  n = normalize(n + 1e-5);
  float layers = .78 + .22 * smoothstep(-.3, .3, sin(deep * 6.2831853 * 2.5)) * keep(2.4, px);
  vec3 c = mix(uWoodDark, uWoodLight, .35) * vec3(.34, .27, .22) * layers + .004;
  vec3 behind = glow(i, p + n * 5., 1.) * .75 + glow(i, p + n * 16., 3.) * .45;
  vec2 r = room(i + 1, p + n * 3.);
  float facing = max(0., dot(normalize(vec3(-.55, .78, 0.)), vec3(n, 0.)));
  return c * (behind * mix(.35, 1.15, deep) + EVENING * uLamp * facing * r.x * (1. - deep * .6) + (SKY * uAmbient + uFill) * .5 * (1. - deep * .5));
}

vec3 wallAt(vec2 p, float px) {
  float relief = plaster(p, px);
  float e = 4.;
  vec3 g = glow(0, p, 0.);
  // Light grazing the wall picks out the trowel marks.
  vec2 slope = vec2(plaster(p + vec2(e, 0.), px) - relief, plaster(p + vec2(0., e), px) - relief) * 1.8;
  float lum = dot(g, vec3(.3, .5, .2)) + .0005;
  vec2 lean = vec2(dot(glow(0, p + vec2(9., 0.), 1.), vec3(.3, .5, .2)), dot(glow(0, p + vec2(0., 9.), 1.), vec3(.3, .5, .2))) - dot(glow(0, p, 1.), vec3(.3, .5, .2));
  float graze = clamp(dot(slope, lean) / lum * 2.2, -.35, .35);
  vec3 lit = g * (1. + graze) + roomLight(room(0, p), p) * (1. + dot(slope, vec2(.5, -.7)) * .8);
  return uWall * (1. + relief * .16) * lit;
}

vec3 boards(vec2 p, float px, out float gloss) {
  float w = 170., row = floor(p.x / w), x = fract(p.x / w);
  float shift = hash(vec2(row, 3.)) * 1900., len = 1900., cell = floor((p.y + shift) / len);
  float seam = smoothstep(.0, px / w + .006, min(x, 1. - x)) * smoothstep(0., px / len + .0008, abs(fract((p.y + shift) / len) - .5) * -1. + .5);
  float tone = .75 + .5 * hash(vec2(row, cell));
  vec2 q = vec2(p.y + row * 733., p.x);
  float figure = noise(q * vec2(.004, .06)) * .55 + noise(q * vec2(.02, .55)) * .45 * keep(4., px);
  gloss = .8 + .4 * figure;
  return vec3(.150, .092, .055) * tone * (.6 + .8 * figure) * mix(.25, 1., seam);
}

// The piece as one soft lamp on the wall, falling on a surface that faces up.
vec3 fromPiece(vec3 p) {
  float drop = max(60., -p.y), r2 = uPiece.x * uPiece.x;
  float span = p.x * p.x + p.y * p.y + p.z * p.z + r2 * .5;
  // Most of it comes off the wall, so it is strongest a little way out into the room.
  return uFill * 170. * r2 * drop * (p.z + 160.) / (span * span) ;
}

// What a waxed surface at p mirrors: the wall and the piece, softer the further it is.
vec3 mirrored(vec3 p, vec3 rd) {
  vec3 up = vec3(rd.x, -rd.y, rd.z);
  float t = -p.z / min(up.z, -.02), wide = clamp(log2(1. + t * .010), 0., 6.);
  vec2 jog = vec2(hash(p.xz + uPass) - .5, hash(p.zx + uPass * 1.7) - .5) * t * vec2(.04, .20);
  vec2 m = p.xy + up.xy * t + jog;
  vec3 dim = EVENING * uLamp * .35 + SKY * uAmbient;
  vec3 seen = uWall * (glow(0, m, wide) + dim);
  for (int i = 0; i < uSheets; i++) {
    seen = mix(seen, mix(uWoodDark, uWoodLight, .4) * (glow(i + 1, m, wide) + dim), wood(i, m, wide + 1.));
  }
  return seen;
}

float mirrorShare(vec3 rd) { return .04 + .75 * pow(1. - clamp(-rd.y, 0., 1.), 4.5); }

// How much of the open room a floor point under the bench sees.
float underBench(vec3 p) {
  vec2 d = max(abs(p.xz - vec2(0., 235.)) - vec2(620., 190.), 0.);
  return uBench > .5 ? mix(.16, 1., smoothstep(0., 330., length(d))) : 1.;
}

vec3 ground(vec3 p, vec3 rd, float px) {
  float gloss;
  vec3 c = boards(p.xz, px, gloss);
  float corner = (1. - .6 * exp(-p.z / 80.)) * underBench(p);
  vec3 lamp = EVENING * uLamp * .8 * exp(-p.x * p.x / 9e6 - p.z * p.z / 2.4e7) + SKY * uAmbient + uFill;
  return c * (fromPiece(p) + lamp) * corner + mirrored(p, rd) * mirrorShare(rd) * gloss * mix(.35, 1., underBench(p));
}

// A plain low bench under the piece, so its size can be read. Returns how far away it is.
float slab(vec3 ro, vec3 rd, vec3 low, vec3 high, out vec3 n) {
  vec3 a = (low - ro) / rd, b = (high - ro) / rd, near3 = min(a, b), far3 = max(a, b);
  float near = max(near3.x, max(near3.y, near3.z)), far = min(far3.x, min(far3.y, far3.z));
  n = -sign(rd) * step(near3.yzx, near3.xyz) * step(near3.zxy, near3.xyz);
  return near < far && near > 0. ? near : 1e9;
}
float bench(vec3 ro, vec3 rd, out vec3 n) {
  vec3 m;
  float y = uFloor, t = slab(ro, rd, vec3(-640., y + 395., 35.), vec3(640., y + 437., 435.), n);
  for (int k = 0; k < 2; k++) {
    float x = k == 0 ? -545. : 505.;
    float d = slab(ro, rd, vec3(x, y, 60.), vec3(x + 40., y + 395., 410.), m);
    if (d < t) { t = d; n = m; }
  }
  return t;
}
vec3 benchAt(vec3 p, vec3 rd, vec3 n, float px) {
  vec3 c = mix(vec3(.095, .056, .031), vec3(.260, .160, .088), .3 + .6 * noise(vec2(p.x * .004, (n.y > .5 ? p.z : p.y) * .16)) );
  float low = clamp((p.y - uFloor) / 400., 0., 1.);
  vec3 dim = (EVENING * uLamp * .75 + SKY * uAmbient + uFill);
  if (n.y > .5) return c * (fromPiece(p) + dim) + mirrored(p, rd) * mirrorShare(rd) * .8;
  return c * dim * (n.z > .5 ? .55 : .25) * (.35 + .65 * low);
}

vec3 look(vec3 ro, vec3 rd) {
  vec3 sum = vec3(0.);
  float left = 1.;
  vec2 lean = rd.xy / -rd.z;
  float steep = length(lean);
  for (int n = 0; n < uSheets; n++) {
    int i = uSheets - 1 - n;
    float t = (uFront[i] - ro.z) / rd.z, px = uPixel * t;
    vec2 p = ro.xy + rd.xy * t;
    float d = field(i, p), thick = uFront[i] - uBack[i];
    float solid = clamp(.5 - d / px, 0., 1.);
    if (solid > 0.) { sum += left * solid * front(i, p, d, px, rd); left *= 1. - solid; }
    if (left < .004) return sum;
    if (d < steep * thick + px) {
      // Down through the cut, until the ray meets its side or comes out behind.
      float z = 0.;
      for (int k = 0; k < 16; k++) {
        float side = field(i, p + lean * z);
        if (side < px * .3) { sum += left * cut(i, p + lean * z, clamp(z / thick, 0., 1.), px); return sum; }
        z += side / max(steep, .001);
        if (z > thick) break;
      }
    }
  }
  float t = -ro.z / rd.z;
  vec3 p = ro + rd * t, n;
  if (uBench > .5 && p.y < uFloor + 520.) {
    float d = bench(ro, rd, n);
    if (d < 1e8) return sum + left * benchAt(ro + rd * d, rd, n, uPixel * d);
  }
  if (p.y < uFloor) {
    float down = (uFloor - ro.y) / rd.y;
    vec3 q = ro + rd * down;
    return sum + left * ground(q, rd, uPixel * down / max(.15, -rd.y));
  }
  float px = uPixel * t;
  vec3 c = wallAt(p.xy, px);
  // The bench keeps some light off the wall behind it.
  if (uBench > .5) {
    vec2 away = max(abs(p.xy - vec2(0., uFloor + 180.)) - vec2(580., 210.), 0.);
    c *= mix(.45, 1., smoothstep(0., 190., length(away)));
  }
  // A plain skirting board where the wall meets the floor.
  float skirt = p.y - uFloor;
  if (skirt < 92.) {
    float top = smoothstep(92., 92. - max(px, 1.5), skirt);
    vec3 lit = glow(0, vec2(p.x, uFloor + 96.), 3.) * .8 + roomLight(vec2(1.), p.xy);
    c = mix(c, uWall * .82 * lit * (.45 + .55 * smoothstep(0., 40., skirt)) * (1. + .5 * smoothstep(86., 91., skirt)), top);
  }
  c *= 1. - .30 * smoothstep(5., 0., abs(skirt - 94.));
  return sum + left * c;
}

void main() {
  vec2 at = (gl_FragCoord.xy + uNudge) / uView * 2. - 1.;
  vec3 aim = uEye + uFocus * (uAhead + uRight * at.x * uLens.x + uUp * at.y * uLens.y);
  vec3 eye = uEye + uRight * uIris.x + uUp * uIris.y;
  frag = vec4(max(look(eye, normalize(aim - eye)), 0.), 1.);
}`;

// --- strips and LEDs you can see ------------------------------------------------------

const PLACE = `
vec4 onFilm(vec3 p) {
  vec3 eye = uEye + uRight * uIris.x + uUp * uIris.y;
  vec3 v = p - eye;
  float deep = dot(v, uAhead);
  if (deep < 1.) return vec4(2., 2., 2., 1.);
  vec3 q = eye + v * (uFocus / deep) - uEye;
  vec2 at = vec2(dot(q, uRight) / uLens.x, dot(q, uUp) / uLens.y) / uFocus;
  return vec4(at - uNudge * 2. / uView, 0., 1.);
}
`;

export const RIBBON_VERTEX = `${HEAD}${CAMERA}
in vec2 corner;
in vec3 aSpot;
in vec4 aKind;
in vec2 aRun;
in float aPitch;
uniform vec2 uView;
out vec3 vP;
out vec2 vUv;
flat out int vDepth;
${PLACE}
void main() {
  if (aKind.x < .5) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 c = corner * 2. - 1.;
  float wide = aKind.x > 1.5 ? 5. : 1.;
  vUv = c;
  vP = vec3(aSpot.xy + aRun * c.x * (aPitch * .5 + .3) + vec2(-aRun.y, aRun.x) * c.y * wide, aSpot.z - 1.6);
  vDepth = int(aKind.y + .5);
  gl_Position = onFilm(vP);
}`;

// The nearer sheets still hide a strip, except at their cuts.
const HIDDEN = `
float shown(vec3 p, int depth) {
  vec3 eye = uEye + uRight * uIris.x + uUp * uIris.y;
  float clear = 1.;
  for (int i = depth; i < uSheets; i++) {
    float t = (uFront[i] - p.z) / (eye.z - p.z), s = (uBack[i] - p.z) / (eye.z - p.z);
    float px = uPixel * distance(eye, p);
    clear *= clamp(.5 + field(i, mix(p.xy, eye.xy, t)) / px, 0., 1.) * clamp(.5 + field(i, mix(p.xy, eye.xy, max(s, 0.))) / px, 0., 1.);
  }
  return clear;
}
`;

export const RIBBON = `${HEAD}${MAPS}${CAMERA}${HIDDEN}
in vec3 vP;
in vec2 vUv;
flat in int vDepth;
uniform sampler2DArray uLight;
uniform float uGain, uAmbient, uLamp, uShare;
out vec4 frag;
void main() {
  vec3 lit = textureLod(uLight, vec3(lightAt(vP.xy), float(vDepth)), 0.).rgb * uGain + vec3(1., .8, .6) * uLamp * .8 + vec3(.62, .74, 1.) * uAmbient;
  vec3 c = vec3(.030, .028, .026) + vec3(.10, .07, .04) * step(.62, abs(vUv.y)) * step(.8, abs(vUv.x));
  float a = shown(vP, vDepth);
  frag = vec4(c * lit * a, a) ;
}`;

export const BULB_VERTEX = `${HEAD}${CAMERA}
in vec2 corner;
in vec3 aSpot;
in vec4 aKind;
in vec4 aColour;
uniform vec2 uView;
uniform float uBulb;
out vec3 vP;
out vec2 vUv;
flat out int vDepth;
flat out vec3 vColour;
${PLACE}
void main() {
  if (aKind.x < .5) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float px = uPixel * distance(uEye, aSpot), size = aKind.x > 1.5 ? 2.6 : 1.3;
  // Never smaller than a pixel: a far LED gets dimmer instead of blinking.
  float big = max(size, px * .9);
  vUv = (corner * 2. - 1.) * 1.5;
  vP = vec3(aSpot.xy + vUv * big, aSpot.z);
  vDepth = int(aKind.y + .5);
  vColour = pow(aColour.rgb, vec3(2.2)) * uBulb * (size / big) * (size / big) * (aKind.x > 1.5 ? 1. : .35);
  gl_Position = onFilm(vP);
}`;

export const BULB = `${HEAD}${MAPS}${CAMERA}${HIDDEN}
in vec3 vP;
in vec2 vUv;
flat in int vDepth;
flat in vec3 vColour;
out vec4 frag;
void main() {
  float r = length(vUv);
  float disc = smoothstep(1.25, .75, r) * (.55 + .45 * exp(-r * r * 2.));
  if (disc <= 0.) discard;
  frag = vec4(vColour * disc * shown(vP, vDepth), 0.);
}`;

export const COPY_LAYER = `${HEAD}
uniform sampler2DArray uLayers;
uniform float uLayer, uSize;
out vec4 frag;
void main() { frag = vec4(texture(uLayers, vec3(gl_FragCoord.xy / uSize, uLayer)).rgb, 1.); }`;

export const COPY = `${HEAD}
uniform sampler2D uFrom;
out vec4 frag;
void main() { frag = texelFetch(uFrom, ivec2(gl_FragCoord.xy), 0); }`;

// --- lens and film ------------------------------------------------------------------------

export const SHRINK = `${HEAD}
uniform sampler2D uFrom;
uniform vec2 uTo;
uniform float uFirst;
out vec4 frag;
vec3 tap(vec2 uv) { vec3 c = texture(uFrom, uv).rgb; return mix(c, c / (1. + max(c.r, max(c.g, c.b)) * .25), uFirst); }
void main() {
  vec2 uv = gl_FragCoord.xy / uTo, d = 1. / vec2(textureSize(uFrom, 0));
  vec3 c = tap(uv) * .25;
  c += (tap(uv + d * vec2(1, 1)) + tap(uv + d * vec2(-1, 1)) + tap(uv + d * vec2(1, -1)) + tap(uv - d)) * .125;
  c += (tap(uv + d * vec2(2, 0)) + tap(uv - d * vec2(2, 0)) + tap(uv + d * vec2(0, 2)) + tap(uv - d * vec2(0, 2))) * .0625;
  frag = vec4(c, 1.);
}`;

export const GROW = `${HEAD}
uniform sampler2D uFrom;
uniform vec2 uTo;
uniform float uShare;
out vec4 frag;
void main() {
  vec2 uv = gl_FragCoord.xy / uTo, d = 1. / vec2(textureSize(uFrom, 0));
  vec3 c = texture(uFrom, uv).rgb * 4.;
  c += (texture(uFrom, uv + d * vec2(1, 0)).rgb + texture(uFrom, uv - d * vec2(1, 0)).rgb + texture(uFrom, uv + d * vec2(0, 1)).rgb + texture(uFrom, uv - d * vec2(0, 1)).rgb) * 2.;
  c += texture(uFrom, uv + d).rgb + texture(uFrom, uv - d).rgb + texture(uFrom, uv + d * vec2(1, -1)).rgb + texture(uFrom, uv + d * vec2(-1, 1)).rgb;
  frag = vec4(c / 16. * uShare, 1.);
}`;

export const FINISH = `${HEAD}${NOISE}
uniform sampler2D uScene, uBloom, uTitle;
uniform vec2 uTo;
uniform float uBlend, uShow, uWords, uSeed, uFlip;
out vec4 frag;
vec3 film(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec2 uv = gl_FragCoord.xy / uTo;
  vec3 c = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * uBlend;
  vec2 q = uv - .5;
  c *= 1. - .55 * smoothstep(.25, 1.05, dot(q, q) * 2.);
  // Very bright colours lean to white, the way they do on film.
  float sum = dot(c, vec3(.25, .60, .15));
  c = mix(c, vec3(sum), .02 + .16 * smoothstep(1.6, 12., sum));
  c = film(c * .72 * uShow);
  vec4 words = texture(uTitle, vec2(uv.x, 1. - uv.y));
  c = mix(c, vec3(.80, .74, .64), words.a * uWords);
  c = mix(c * 12.92, 1.055 * pow(max(c, .0001), vec3(1. / 2.4)) - .055, step(.0031308, c));
  // A little grain, which also keeps dark gradients from showing steps in a video.
  float dirt = hash(gl_FragCoord.xy + fract(uSeed * 7.13) * 411.) + hash(gl_FragCoord.yx + fract(uSeed * 3.71) * 733.) - 1.;
  c += dirt * (.0065 + .006 * (1. - c)) ;
  frag = vec4(c, 1.);
}`;
