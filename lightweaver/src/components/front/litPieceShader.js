// The front door's piece: a stepped wooden hexagon pierced with diamonds, drawn
// by one fragment shader. No picture is downloaded, and every light can change.
// The four wooden tiers sit at different depths, so tilting shows the relief.

export const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0., 1.); }`;

export const FRAGMENT = `#version 300 es
precision highp float;
out vec4 frag;
uniform vec2 ctr, mouse, tilt;
uniform float scl, t, on, wood, lit, line, cut, dots, placed, wall, dim, level, near, sel, selGlow;
uniform vec3 pal[16];   // four colours for each of the four tiers
uniform float mode[4];  // how each tier moves

const float IN[4] = float[4](.17, .37, .59, .83);
const float OUT[4] = float[4](.37, .59, .83, 1.12);
const float HIGH[4] = float[4](.115, .078, .040, 0.);

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
float hexd(vec2 p) { p = abs(p); return max(p.x, p.x * .5 + p.y * .8660254); }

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
  vec2 p = (gl_FragCoord.xy - ctr) / scl;
  float px = 1.3 / scl;
  vec3 bg = vec3(.00085, .0006, .0004);
  float plaster = noise(p * 5.) * .5 + noise(p * 17.) * .3 + noise(p * 60.) * .2;
  vec3 room = vec3(.034, .025, .018) * (.8 + .4 * plaster) * exp(-dot(p * vec2(.42, .36), p * vec2(.42, .36))) * (.45 + .55 * level);
  bg = mix(bg, room, wall);
  float back = hexd(p);
  vec3 halo = light(normalize(p + 1e-5) * 1.12, 1.08, 3) * exp(-max(back - 1.12, 0.) * mix(5.5, 3.2, wall)) * mix(.05, .30, wall) * (.85 + .3 * plaster);
  vec3 col = bg + halo * lit;

  // Which tier is on top here? The nearest one is looked at first.
  int k = -1; vec2 q = p; float d = back; bool middle = false;
  for (int i = 0; i < 4; i++) {
    vec2 s = p - tilt * HIGH[i]; float e = hexd(s);
    if (i == 0 && e < IN[0]) { middle = true; k = 0; q = s; d = e; break; }
    if (e < OUT[i]) { k = i; q = s; d = e; break; }
  }
  if (k < 0) {
    float edge = smoothstep(px * 1.6, 0., back - 1.12);
    col += vec3(.62, .50, .34) * edge * line * .5 * step(.98, cut);
  } else {
    // The seam: light spilling from under the tier above.
    float seam = k == 0 ? d - IN[0] : hexd(p - tilt * HIGH[k - 1]) - OUT[k - 1];
    float rim = OUT[k] - d;
    float grain = noise(vec2(q.x * 38. + float(k) * 9., q.y * 1.6 + noise(q * 3.) * 1.2)) * .55 + noise(vec2(q.x * 120., q.y * 3. + float(k))) * .45;
    vec3 wd = mix(vec3(.052, .027, .013), vec3(.125, .066, .032), grain);
    vec3 lg = light(q, d, k);
    float spill = exp(-max(seam, 0.) / .055) * 1.15 + exp(-max(seam, 0.) / .17) * .35;
    vec3 face = wd * .16 * wood + wd * lg * spill * 7. * lit;
    face += lg * smoothstep(px * 2., 0., seam) * .7 * lit;
    // The cut edge catches the light, more on the side turned towards you.
    float turned = 1. + 1.6 * clamp(dot(normalize(q + 1e-5), -tilt) * 2., -.4, 1.);
    face += wd * smoothstep(max(px * 3., .007), 0., rim) * (.5 * wood + lg * 2.4 * lit) * turned;
    if (middle) {
      float c = smoothstep(.19, 0., d);
      face = lit * (light(q, .05, 0) * (1.1 + 1.5 * c) + vec3(1., .86, .66) * c * 1.1 * smoothstep(0., .3, on) * level) + wd * .1 * wood * (1. - lit);
    }

    float ang = fract(atan(q.x, q.y) / 6.2831853 + 1.);
    float reach = cut * 1.06;
    float key = (float(k) + ang) / 4.;                       // the laser goes tier by tier, from the middle
    float ln = smoothstep(px * 1.3, 0., min(abs(rim), k == 0 ? abs(d - IN[0]) : 9.)) * step(key, reach);
    float head = exp(-abs(key - reach) * 420.) * step(cut, .985) * smoothstep(px * 5., 0., abs(rim));
    float chip = 0., glow = 0., wire = 0.;
    int rows = k == 3 ? 2 : 1;
    if (!middle) for (int i = 0; i < rows; i++) {
      float rm = k == 0 ? .262 : k == 1 ? .478 : k == 2 ? .70 : i == 0 ? .915 : 1.03;
      float n = k == 0 ? 30. : k == 1 ? 36. : k == 2 ? 42. : 48.;
      float hh = k == 0 ? .052 : k == 1 ? .053 : k == 2 ? .050 : i == 0 ? .040 : .020;
      float ww = k == 0 ? .0195 : k == 1 ? .0205 : k == 2 ? .0205 : i == 0 ? .017 : .009;
      float st = 6.2831853 / n;
      bool on_ = k == 1 || (k == 3 && i == 0);
      float a = on_ ? (floor(atan(q.x, q.y) / st) + .5) * st : floor(atan(q.x, q.y) / st + .5) * st;
      vec2 u = vec2(sin(a), cos(a)), c = u * rm / hexd(u), l = q - c;
      float r = dot(l, u), w = dot(l, vec2(u.y, -u.x));
      float sd = (abs(r) / hh + abs(w) / ww - 1.) * ww * .92, m = smoothstep(px * .7, -px * .7, sd);
      vec3 cl = light(c, rm, k);
      float core = 1. - clamp(length(vec2(w / ww, r / hh)), 0., 1.);
      // The hole is deep: its near wall hides part of the light when tilted.
      float wallIn = smoothstep(-.012, .004, sd + dot(l, tilt) * .22);
      vec3 hole = wd * .03 * wood + lit * (cl * (.75 + 1.5 * core) + cl * cl * core * .6 + vec3(.5, .36, .2) * core * core * dot(cl, vec3(.4)));
      hole = mix(hole, wd * (.2 * wood + cl * 6. * lit), wallIn * .55);
      face = mix(face, hole, m);
      face += cl * exp(-max(sd, 0.) / .018) * .10 * (1. - m) * lit;
      float ak = (float(k) + fract(a / 6.2831853 + 1.)) / 4.;
      ln = max(ln, smoothstep(px * 1.3, 0., abs(sd)) * .8 * step(ak, reach));
      head = max(head, exp(-abs(ak - reach) * 700.) * step(cut, .985) * smoothstep(px * 5., 0., abs(sd)));
      if (i == 0) {
        float set = step(ak, placed * 1.02 - .01), dd = length(l), fresh = exp(-abs(ak - placed) * 60.) * step(placed, .985);
        chip = smoothstep(.0085 + px, .0085 - px, dd) * set;
        glow = exp(-dd * dd * 5200.) * set * (.12 + 1.5 * pow(.5 + .5 * cos(a - t * 1.1 + float(k) * 1.3), 10.) + 4. * fresh);
        wire = smoothstep(px * 1.2, 0., abs(d - rm)) * .6 * step(key, placed * 1.02 - .01);
      }
    }
    if (k == int(sel + .5) || sel < -.5) face += vec3(.9, .72, .42) * selGlow * smoothstep(px * 2.5, 0., rim) * .8;
    col = mix(col, face, wood);
    col += vec3(.62, .50, .34) * ln * line * .55;
    col += vec3(1., .42, .12) * head * line * 2.6;
    col += (vec3(.42, .52, .25) * wire + vec3(1., .78, .45) * (chip * .9 + glow * .55)) * dots * .8;
  }
  col *= dim;
  col = pow(1. - exp(-col * 2.1), vec3(.4545));
  col += (hash(gl_FragCoord.xy + fract(t)) - .5) / 255. * 1.6;
  frag = vec4(col, 1.);
}`;
