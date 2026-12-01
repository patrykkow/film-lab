export const VERTEX = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;

uniform sampler2D u_image;
uniform sampler3D u_lut;
uniform float u_lutSize;
uniform float u_strength;     // 0 = original, 1 = full look
uniform float u_grain;        // grain standard deviation in 0..1 units
uniform float u_grainSize;    // grain clump size in image pixels
uniform uint u_seed;
uniform vec2 u_imageSize;     // image size in pixels
uniform vec2 u_origin;        // image top-left in target pixels, top-down
uniform float u_scale;        // target pixels per image pixel
uniform float u_targetHeight;
uniform bool u_flip;          // the screen's origin is bottom-left, the image's top-left
uniform float u_split;        // before/after divider in image pixels, < 0 = off
uniform vec3 u_background;

out vec4 outColor;

// pcg3d hash (Jarzynski & Olano, 2020).
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

// A standard normal sample per grain cell (Box-Muller).
float gaussian(ivec2 cell) {
  uvec3 h = pcg3d(uvec3(uvec2(cell + 65536), u_seed));
  float u1 = (float(h.x) + 0.5) * (1.0 / 4294967296.0);
  float u2 = float(h.y) * (1.0 / 4294967296.0);
  return sqrt(-2.0 * log(u1)) * cos(6.2831853 * u2);
}

// Monochrome grain clumped over u_grainSize pixels, about unit standard deviation.
float grain(vec2 px) {
  vec2 p = px / u_grainSize;
  ivec2 i = ivec2(floor(p));
  vec2 f = p - floor(p);
  vec2 s = f * f * (3.0 - 2.0 * f);
  float a = gaussian(i);
  float b = gaussian(i + ivec2(1, 0));
  float c = gaussian(i + ivec2(0, 1));
  float d = gaussian(i + ivec2(1, 1));
  // A Hermite blend of four independent samples keeps ~0.743 of their deviation.
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y) * 1.346;
}

vec3 applyLut(vec3 c) {
  vec3 coord = c * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
  return texture(u_lut, coord).rgb;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  if (u_flip) frag.y = u_targetHeight - frag.y;
  vec2 px = (frag - u_origin) / u_scale;

  // Sample before any branching so the mipmap level comes from smooth derivatives.
  vec3 src = texture(u_image, clamp(px / u_imageSize, 0.0, 1.0)).rgb;
  vec3 graded = mix(src, applyLut(src), u_strength);

  // Like the reference: strongest in the midtones, 35% in deep shadows and highlights.
  float luma = clamp(dot(graded, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
  float mask = 0.35 + 0.65 * pow(max(sin(3.14159265 * luma), 0.0), 0.75);
  graded = clamp(graded + grain(px) * u_grain * mask, 0.0, 1.0);

  bool inside = all(greaterThanEqual(px, vec2(0.0))) && all(lessThan(px, u_imageSize));
  vec3 color = (u_split >= 0.0 && px.x < u_split) ? src : graded;
  outColor = vec4(inside ? color : u_background, 1.0);
}
`;
