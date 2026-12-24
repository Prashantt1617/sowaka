#version 460 core
// Suwi's living globe: the mascot on getsowaka.com (site.js, "The living globe"), line for line, so the
// app's Suwi moves and takes shapes exactly as the site's does. b is its shape in the canvas's -1..1
// space: half width, half height, corner. t is its clock, e its energy (how much the edge breathes).
#include <flutter/runtime_effect.glsl>
precision highp float;

uniform vec2 uSize;
uniform float t;
uniform float e;
uniform vec3 b;

out vec4 fragColor;

float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(h(i), h(i + vec2(1., 0.)), f.x), mix(h(i + vec2(0., 1.)), h(i + vec2(1., 1.)), f.x), f.y);
}
float sd(vec2 p) {
  vec2 q = abs(p) - b.xy + b.z;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - b.z;
}

void main() {
  // The site draws in GL's space (y up); the light comes from the upper left there, so here too.
  vec2 v = FlutterFragCoord().xy / uSize * 2. - 1.;
  v.y = -v.y;
  float a = atan(v.y, v.x);
  float w = e * .014 * sin(a * 2. + t * 1.3) + e * .01 * sin(a * 3. - t * 1.7);
  float d = sd(v) - w, m = min(b.x, b.y);
  float x = mix(2., 4.5, clamp(1. - b.z / m, 0., 1.));
  vec2 u = abs(v) / b.xy + .0001;
  float k = clamp(pow(pow(u.x, x) + pow(u.y, x), 1. / x), 0., 1.), z = sqrt(max(0., 1. - k * k));
  vec2 gr = sign(v) * pow(u, vec2(x - 1.)) / b.xy;
  gr /= max(length(gr), .0001);
  vec3 N = normalize(vec3(gr * k, z + .001));
  vec2 p = v / .62 * (1.3 - .5 * z);
  float q = n(p * 1.1 + vec2(t * .2, -t * .15)), f = n(p * 1.2 + vec2(q * 1.8, -q * 1.4) + t * .13);
  f = mix(f, n(p * 2. + q * 2. + 9.), .22);
  vec3 c = mix(vec3(.68, .19, .02), vec3(.97, .47, .18), smoothstep(.1, .55, f));
  c = mix(c, vec3(1., .8, .55), smoothstep(.4, .95, f + z * .1));
  c *= .72 + .42 * max(0., dot(N, normalize(vec3(-.45, .65, .6))));
  c += vec3(1., .95, .85) * pow(max(0., dot(N, normalize(vec3(-.42, .55, .72)))), 14.) * .55;
  c += vec3(1., .55, .25) * pow(1. - z, 3.) * .45;
  // The edge is softened over about a pixel and a half of this canvas, whatever its size (the site: a fixed .006 on its 720 px canvas).
  float px = 1.5 / min(uSize.x, uSize.y);
  float M = smoothstep(px, -px, d);
  float s = (1. - M) * exp(-max(d, 0.) * 13.) * .2 * smoothstep(1., .8, max(abs(v.x), abs(v.y)));
  fragColor = vec4(min(c, 1.) * M + vec3(.55, .22, .08) * s, M + s);
}
