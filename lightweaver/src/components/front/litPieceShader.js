// The front door's piece: a stepped wooden hexagon pierced with diamonds. No
// picture is downloaded, and every light can change. Three programs share the
// work, so that a frame costs almost nothing, scrolling included:
//   WOOD   once: how much light each spot of the piece takes up, and the holes.
//   LIGHT  each frame, on a small grid: the moving light.
//   SHOW   each frame, each pixel: that light on that piece.
// Noise and searching for holes belong in WOOD. Keep SHOW to a few lookups.

export const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0., 1.); }`;

const HEAD = `#version 300 es
precision highp float;
const float IN[4] = float[4](.17, .37, .59, .83);
const float OUT[4] = float[4](.37, .59, .83, 1.12);
const float SPAN = 1.31;                   // the wood picture reaches this far from the middle, past its corners
const float AROUND = 2.2;                  // and the light this far, for the glow on the wall
const float DEEP = .022, FAR = .102;       // how the distance to a hole is stored
const float CHIP = .06;                    // and the distance to its light
float hexd(vec2 p) { p = abs(p); return max(p.x, p.x * .5 + p.y * .8660254); }
int tier(float d) { return d < OUT[0] ? 0 : d < OUT[1] ? 1 : d < OUT[2] ? 2 : 3; }
`;

const NOISE = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
`;

/** Drawn once, from above: what each spot of the piece is. */
export const WOOD = `${HEAD}${NOISE}
layout(location = 0) out vec4 takes;  // how much red, green and blue light shows here, and how deep in a hole
layout(location = 1) out vec4 marks;  // bare wood, distance to a hole, distance to its light, the wall's plaster
uniform float size;
const float RING[5] = float[5](.262, .478, .70, .915, 1.03);
const float COUNT[5] = float[5](30., 36., 42., 48., 48.);
const float TALL[5] = float[5](.052, .053, .050, .040, .020);
const float WIDE[5] = float[5](.0195, .0205, .0205, .017, .009);

// The nearest diamond in ring j: the distance to it, how central in it, and the distance to its middle.
vec3 hole(vec2 q, int j) {
  float st = 6.2831853 / COUNT[j], at = atan(q.x, q.y) / st;
  float a = j == 1 || j == 3 ? (floor(at) + .5) * st : floor(at + .5) * st;
  vec2 u = vec2(sin(a), cos(a)), l = q - u * RING[j] / hexd(u);
  vec2 s = vec2(dot(l, vec2(u.y, -u.x)) / WIDE[j], dot(l, u) / TALL[j]);
  return vec3((abs(s.x) + abs(s.y) - 1.) * WIDE[j] * .92, 1. - clamp(length(s), 0., 1.), length(l));
}
float tiled(vec2 p, float n) {  // noise that repeats after n cells, so the plaster can cover any wall
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(mod(i, n)), hash(mod(i + vec2(1, 0), n)), f.x), mix(hash(mod(i + vec2(0, 1), n)), hash(mod(i + 1., n)), f.x), f.y);
}
void main() {
  const float px = .0022;
  vec2 at = gl_FragCoord.xy / size, q = (at * 2. - 1.) * SPAN;
  float d = hexd(q);
  int k = tier(d);
  float grain = noise(vec2(q.x * 38. + float(k) * 9., q.y * 1.6 + noise(q * 3.) * 1.2)) * .55 + noise(vec2(q.x * 120., q.y * 3. + float(k))) * .45;
  vec3 wd = mix(vec3(.052, .027, .013), vec3(.125, .066, .032), grain), h = hole(q, k);
  float chip = h.z;
  if (k == 3) { vec3 h2 = hole(q, 4); h.x = min(h.x, h2.x); h.y = max(h.y, h2.y); }

  // The seam: light spilling from under the tier above. The cut edge catches it.
  float seam = d - IN[k], edge = smoothstep(.007, 0., OUT[k] - d);
  float bare = .16 + .5 * edge;
  vec3 take = wd * ((exp(-max(seam, 0.) / .055) * 1.15 + exp(-max(seam, 0.) / .17) * .35) * 7. + 2.4 * edge) + smoothstep(px * 2., 0., seam) * .7;
  // The hole is deep: its wall hides part of the light.
  float shade = smoothstep(-.012, .004, h.x) * .55, m = smoothstep(px * .7, -px * .7, h.x);
  bare = mix(bare, mix(.03, .2, shade), m);
  take = mix(take, mix(vec3(.75 + 1.5 * h.y), wd * 6., shade), m) + exp(-max(h.x, 0.) / .018) * .10 * (1. - m);
  if (seam < 0.) { take = vec3(1.1 + 1.5 * smoothstep(.19, 0., d)); m = bare = 0.; }  // the open middle

  float plaster = tiled(at * 20., 20.) * .5 + tiled(at * 68., 68.) * .3 + tiled(at * 240., 240.) * .2;
  takes = vec4(sqrt(take / 3.), h.y * m * (1. - shade));
  marks = vec4(sqrt(bare * mix(.416, 1., grain)), clamp((h.x + DEEP) / FAR, 0., 1.), min(chip / CHIP, 1.), plaster);
}`;

/** The moving light, one tile for each tier. It is smooth, so a small grid is enough. */
export const LIGHT = `${HEAD}${NOISE}
out vec4 frag;
uniform vec2 mouse;
uniform float size, t, on, level, near, dots;
uniform vec3 pal[16];   // four colours for each of the four tiers
uniform float mode[4];  // how each tier moves

// The light of tier k at a place on the piece.
vec3 light(vec2 q, float r, int k) {
  vec2 u = normalize(q + 1e-5);
  float a = atan(q.y, q.x), m = mode[k];
  float drift = noise(u * 1.7 + vec2(r * 2.6 - t * .16, t * .09));
  float x = fract(r * .42 + drift * .55 - t * .025) * 4.;
  int i = int(x); float f = fract(x); f = f * f * (3. - 2. * f);
  vec3 c = mix(pal[k * 4 + i], pal[k * 4 + (i + 1) % 4], f);
  float b;
  if (m < .5) b = .35 + .95 * smoothstep(.18, .8, noise(u * 2.3 + vec2(9. - t * .12, r * 4. - t * .34)));        // embers rising outward
  else if (m < 1.5) b = .30 + 1.05 * pow(.5 + .5 * cos(a * 2. - t * .42 + r * 5.), 1.6);                          // a slow wave going round
  else if (m < 2.5) b = .42 + .80 * smoothstep(.2, .8, noise(u * 1.1 + vec2(t * .10, r * 1.5 + t * .05)));        // wide curtains
  else b = .34 + .95 * pow(.5 + .5 * sin(t * .55 - r * 6.5), 1.5) * (.7 + .6 * noise(u * 5. + t * .2));           // a breath from the middle
  float g = near * exp(-dot(q - mouse, q - mouse) * 9.);
  return (c * b + (c * .8 + vec3(.35, .25, .14)) * g * 1.1) * smoothstep(0., .35, on * 1.7 - r) * level;
}

void main() {
  vec2 at = gl_FragCoord.xy / size * 2., tile = floor(at), q = (fract(at) * 2. - 1.) * AROUND;
  int k = int(tile.x + tile.y * 2.);
  float d = hexd(q);
  // Past the edge of the wood the light is what the edge gives.
  vec3 c = d < 1.12 ? light(q, d, k) : light(q / d * 1.12, 1.08, k);
  // While the lights go in there is no pattern yet, only a glint running round them.
  float glint = .12 + 1.5 * pow(.5 + .5 * cos(atan(q.x, q.y) - t * 1.1 + float(k) * 1.3), 10.);
  c = mix(c, vec3(1., .78, .45) * glint, dots);
  frag = vec4(sqrt(c * .25), 1.);
}`;

/** The light on the piece. With drawing it can also show the cut lines and the lights going in. */
export const show = drawing => `${HEAD}
out vec4 frag;
uniform sampler2D takes_, marks_, light_;
uniform vec2 ctr;
uniform float scl, t, on, wood, lit, line, cut, dots, placed, wall, level, sel, selGlow;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 light(vec2 q, int k) {
  vec3 c = texture(light_, (vec2(k & 1, k >> 1) + clamp(q / AROUND * .5 + .5, .01, .99)) * .5).rgb;
  return c * c * 4.;
}
${drawing ? `
const float COUNT[4] = float[4](30., 36., 42., 48.);
const float RING[4] = float[4](.262, .478, .70, .915);
vec3 lines(vec2 p, vec4 marks, float d, int k, float px, vec3 glint) {
  float turn = fract(atan(p.x, p.y) / 6.2831853 + 1.), key = (float(k) + turn) / 4.;  // the laser goes tier by tier, from the middle
  float n = COUNT[k], one = fract(k == 1 || (k == 3 && d < .98) ? (floor(turn * n) + .5) / n : floor(turn * n + .5) / n);
  float mine = (float(k) + one) / 4.;                                                  // where the nearest hole comes in that order
  float reach = cut * 1.06, rim = min(abs(OUT[k] - d), k == 0 ? abs(d - IN[0]) : 9.), hole = d < IN[0] ? 9. : abs(marks.g * FAR - DEEP);
  float ln = max(smoothstep(px * 1.3, 0., rim) * step(key, reach), smoothstep(px * 1.3, 0., hole) * .8 * step(mine, reach));
  float head = max(exp(-abs(key - reach) * 420.) * smoothstep(px * 5., 0., rim), exp(-abs(mine - reach) * 700.) * smoothstep(px * 5., 0., hole)) * step(cut, .985);
  float set = step(mine, placed * 1.02 - .01), dd = d < IN[0] ? 9. : marks.b * CHIP;
  float chip = smoothstep(.0085 + px, .0085 - px, dd) * set, fresh = 4. * exp(-abs(mine - placed) * 60.) * step(placed, .985);
  float wire = smoothstep(px * 1.2, 0., abs(d - RING[k])) * .6 * step(key, placed * 1.02 - .01);
  vec3 warm = vec3(1., .78, .45);
  return (vec3(.62, .50, .34) * ln * .55 + vec3(1., .42, .12) * head * 2.6) * line
    + (vec3(.42, .52, .25) * wire + warm * chip * .9 + (glint + warm * fresh) * exp(-dd * dd * 5200.) * set * .55) * dots * .8;
}` : ''}
void main() {
  vec2 p = (gl_FragCoord.xy - ctr) / scl;
  float px = 1.3 / scl, d = hexd(p);
  vec3 col = vec3(.00085, .0006, .0004);
  if (d > 1.12) {
    float plaster = texture(marks_, p * .25).a;
    vec2 far = p * vec2(.42, .36);
    if (wall > 0.) col = mix(col, vec3(.034, .025, .018) * (.8 + .4 * plaster) * exp(-dot(far, far)) * (.45 + .55 * level), wall);
    col += light(p, 3) * exp((1.12 - d) * mix(5.5, 3.2, wall)) * mix(.05, .30, wall) * (.85 + .3 * plaster) * lit;
    ${drawing ? 'col += vec3(.62, .50, .34) * smoothstep(px * 1.6, 0., d - 1.12) * line * .5 * step(.98, cut);' : ''}
  } else {
    int k = tier(d);
    vec2 at = p / SPAN * .5 + .5;
    vec4 takes = texture(takes_, at), marks = texture(marks_, at);
    vec3 c = light(p, k);
    vec3 face = vec3(.125, .066, .032) * marks.r * marks.r
      + (c * (takes.rgb * takes.rgb * 3. + c * takes.a * .6) + vec3(.5, .36, .2) * dot(c, vec3(.4)) * takes.a * takes.a) * lit;
    if (d < IN[0]) face += vec3(1., .86, .66) * smoothstep(.19, 0., d) * 1.1 * smoothstep(0., .3, on) * level * lit;
    if (k == int(sel + .5) || sel < -.5) face += vec3(.9, .72, .42) * selGlow * smoothstep(px * 2.5, 0., OUT[k] - d) * .8;
    col = mix(col, face, wood);
    ${drawing ? 'col += lines(p, marks, d, k, px, c);' : ''}
  }
  // Film-like shoulder and screen gamma, close to 1 - exp(-x) and a 2.2 gamma but far cheaper.
  col *= 2.1;
  col = sqrt(1. - 1. / (1. + col * (1. + col * (.5 + col * .1667))));
  col = mix(col, sqrt(col), .12);
  frag = vec4(col + (hash(gl_FragCoord.xy + fract(t)) - .5) / 159., 1.);
}`;
