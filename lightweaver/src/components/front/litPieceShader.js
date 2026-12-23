// The front door's piece: a stepped wooden hexagon pierced with diamonds. No
// picture is downloaded, and every light can change. The page is a stack of
// finished pictures the browser slides and scales by itself, so scrolling draws
// nothing. Only LIGHT runs while the light moves, on a small patch behind the wood.
//   WOOD   once: the wood, as what it leaves of the light behind it.
//   ROOM   once: the wall it hangs on.
//   LIGHT  while the light moves: the light behind the wood, or its glow on the wall.

export const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0., 1.); }`;

/** How far each picture reaches from the middle of the piece, whose edge is at 1.12. */
export const REACH = { wood: 1.31, glow: 2.6, room: 5 };

const HEAD = `#version 300 es
precision highp float;
out vec4 frag;
uniform vec2 from;
uniform float size, reach;
const float IN[4] = float[4](.17, .37, .59, .83);
const float OUT[4] = float[4](.37, .59, .83, 1.12);
float hexd(vec2 p) { p = abs(p); return max(p.x, p.x * .5 + p.y * .8660254); }
int tier(float d) { return d < OUT[0] ? 0 : d < OUT[1] ? 1 : d < OUT[2] ? 2 : 3; }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
vec3 film(vec3 light) { return pow(1. - exp(-light * 2.1), vec3(.4545)); }
// All that light does at the middle of a hole, where it is brightest.
vec3 hole(vec3 c) { return c * (2.25 + c * .6) + vec3(.5, .36, .2) * dot(c, vec3(.4)); }
vec2 place() { return ((gl_FragCoord.xy - from) / size * 2. - 1.) * reach; }
`;

export const WOOD = `${HEAD}
const float RING[5] = float[5](.262, .478, .70, .915, 1.03);
const float COUNT[5] = float[5](30., 36., 42., 48., 48.);
const float TALL[5] = float[5](.052, .053, .050, .040, .020);
const float WIDE[5] = float[5](.0195, .0205, .0205, .017, .009);

// The nearest diamond in ring j: the distance to it, and how central in it.
vec2 diamond(vec2 q, int j) {
  float st = 6.2831853 / COUNT[j], at = atan(q.x, q.y) / st;
  float a = j == 1 || j == 3 ? (floor(at) + .5) * st : floor(at + .5) * st;
  vec2 u = vec2(sin(a), cos(a)), l = q - u * RING[j] / hexd(u);
  vec2 s = vec2(dot(l, vec2(u.y, -u.x)) / WIDE[j], dot(l, u) / TALL[j]);
  return vec2((abs(s.x) + abs(s.y) - 1.) * WIDE[j] * .92, 1. - clamp(length(s), 0., 1.));
}
void main() {
  float px = reach * 2.4 / size;
  vec2 q = place();
  float d = hexd(q);
  int k = tier(d);
  float grain = noise(vec2(q.x * 38. + float(k) * 9., q.y * 1.6 + noise(q * 3.) * 1.2)) * .55 + noise(vec2(q.x * 120., q.y * 3. + float(k))) * .45;
  vec3 wd = mix(vec3(.052, .027, .013), vec3(.125, .066, .032), grain);
  vec2 h = diamond(q, k);
  if (k == 3) { vec2 h2 = diamond(q, 4); h = vec2(min(h.x, h2.x), max(h.y, h2.y)); }

  // The seam: light spilling from under the tier above. The cut edge catches it.
  float seam = d - IN[k], edge = smoothstep(.007, 0., OUT[k] - d);
  vec3 bare = wd * (.16 + .5 * edge);
  vec3 take = wd * ((exp(-max(seam, 0.) / .055) * 1.15 + exp(-max(seam, 0.) / .17) * .35) * 7. + 2.4 * edge) + smoothstep(px * 2., 0., seam) * .7;
  // The hole is deep: its wall hides part of the light.
  float shade = smoothstep(-.012, .004, h.x) * .55, m = smoothstep(px * .7, -px * .7, h.x);
  bare = mix(bare, wd * mix(.03, .2, shade), m);
  take = mix(take, mix(vec3(.75 + 1.5 * h.y), wd * 6., shade), m) + exp(-max(h.x, 0.) / .018) * .10 * (1. - m);
  float deep = h.y * m * (1. - shade);

  // The browser multiplies this with the light behind. How much is left is worked out
  // for LIKE, a middling light in the first pattern's colours.
  const vec3 LIKE = vec3(.62, .24, .07);
  vec3 seen = bare + LIKE * (take + LIKE * deep * .6) + vec3(.5, .36, .2) * dot(LIKE, vec3(.4)) * deep * deep;
  vec3 left = seam < 0. ? vec3(1.) : clamp(film(seen) / film(hole(LIKE)), 0., 1.);
  float inside = smoothstep(px * .5, -px * .5, d - 1.12);
  frag = vec4(left, 1.) * inside;
}`;

export const ROOM = `${HEAD}
void main() {
  vec2 p = place(), far = p * vec2(.42, .36);
  float plaster = noise(p * 5. + 40.) * .6 + noise(p * 17. + 90.) * .4;
  vec3 wall = film(vec3(.034, .025, .018) * (.8 + .4 * plaster) * exp(-dot(far, far)));
  float there = smoothstep(reach, reach * .6, length(p));
  frag = vec4(wall + (hash(gl_FragCoord.xy) - .5) / 255., 1.) * there;
}`;

export const LIGHT = `${HEAD}
uniform vec2 mouse;
uniform float t, on, level, near, wall, sel, flare, glowing;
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
  vec2 q = place();
  float d = hexd(q), grit = (hash(gl_FragCoord.xy + fract(t)) - .5) / 255.;
  if (glowing > .5) {
    vec3 c = film(light(q / max(d, .01) * 1.12, 1.08, 3) * exp(-max(d - 1.12, 0.) * mix(5.5, 3.2, wall)) * mix(.05, .15, wall)) + grit;
    frag = vec4(c, max(c.r, max(c.g, c.b))) * smoothstep(reach, reach * .7, length(q));
    return;
  }
  int k = tier(d);
  vec3 c = light(q, d, k);
  // Tiers can play different patterns, so blend across the last dot of a border.
  float fine = reach * 2. / size, over = d - IN[k], under = OUT[k] - d;
  if (k > 0 && over < fine) c = mix(light(q, d, k - 1), c, .5 + .5 * over / fine);
  else if (k < 3 && under < fine) c = mix(light(q, d, k + 1), c, .5 + .5 * under / fine);
  if (k == int(sel + .5) || sel < -.5) c *= 1. + flare;
  float middle = smoothstep(.19, 0., d);
  vec3 open = c * (1.1 + 1.5 * middle) + vec3(1., .86, .66) * middle * 1.1 * smoothstep(0., .3, on) * level;
  vec3 seen = mix(film(open), film(hole(c)), smoothstep(-fine, fine, d - IN[0]));
  frag = vec4(seen + grit, 1.) * step(d, 1.115);
}`;
