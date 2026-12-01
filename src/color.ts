/**
 * Colour math for the looks: the sRGB transfer function, OKLab, a monotone tone
 * curve and a smooth per-hue response. Ported line by line from reference/fuji_sim.py.
 */

export type Vec3 = [number, number, number];
export type CurvePoint = readonly [x: number, y: number];
/** Hue key (OKLCh degrees) -> [hue shift in degrees, chroma multiplier, lightness delta]. */
export type HueBands = Readonly<Record<number, readonly [number, number, number]>>;

export function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function toSrgb(c: number): number {
  if (c <= 0) return 0;
  if (c >= 1) return 1;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

export function linearToOklab(r: number, g: number, b: number): Vec3 {
  const l = Math.max(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0) ** (1 / 3);
  const m = Math.max(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0) ** (1 / 3);
  const s = Math.max(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 0) ** (1 / 3);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear(L: number, a: number, b: number): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Index of the first element greater than x (Python's bisect_right). */
function bisectRight(sorted: readonly number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x < sorted[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Monotone cubic (PCHIP) through the points, sampled into an n-step table. */
export function monotoneCurve(points: readonly CurvePoint[], n = 1024): (x: number) => number {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const h = xs.slice(0, -1).map((x, i) => xs[i + 1] - x);
  const d = h.map((hi, i) => (ys[i + 1] - ys[i]) / hi);
  const m = [d[0], ...new Array<number>(xs.length - 2).fill(0), d[d.length - 1]];
  for (let k = 1; k < xs.length - 1; k++) {
    if (d[k - 1] * d[k] > 0) {
      const w1 = 2 * h[k] + h[k - 1];
      const w2 = h[k] + 2 * h[k - 1];
      m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]);
    }
  }
  const table = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    const k = Math.min(bisectRight(xs, x) - 1, h.length - 1);
    const t = (x - xs[k]) / h[k];
    const t2 = t * t;
    const t3 = t * t * t;
    table[i] =
      (2 * t3 - 3 * t2 + 1) * ys[k] +
      (t3 - 2 * t2 + t) * h[k] * m[k] +
      (-2 * t3 + 3 * t2) * ys[k + 1] +
      (t3 - t2) * h[k] * m[k + 1];
  }
  return (x) => {
    const v = Math.min(1, Math.max(0, x)) * n;
    const i = Math.min(Math.floor(v), n - 1);
    return table[i] + (table[i + 1] - table[i]) * (v - i);
  };
}

/** Smoothly interpolate (shift, chroma, lightness) around the hue circle. */
export function hueResponse(bands: HueBands): (h: number) => Vec3 {
  const keys = Object.keys(bands).map(Number).sort((a, b) => a - b);
  return (h) => {
    const i = bisectRight(keys, h);
    const k0 = i > 0 ? keys[i - 1] : keys[keys.length - 1];
    const k1 = i < keys.length ? keys[i] : keys[0];
    const h0 = i > 0 ? k0 : k0 - 360;
    const h1 = i < keys.length ? k1 : k1 + 360;
    let t = (h - h0) / (h1 - h0);
    t = t * t * (3 - 2 * t);
    const a = bands[k0];
    const b = bands[k1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
}
