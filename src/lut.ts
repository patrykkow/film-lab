import {
  hueResponse,
  linearToOklab,
  monotoneCurve,
  oklabToLinear,
  smoothstep,
  toLinear,
  toSrgb,
  type Vec3,
} from "./color";
import type { LookParams } from "./looks";

/** How much of the shadow tint skin tones (hue ~45-75) are spared. */
const SKIN_PROTECT = 0.65;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** The colour transform of a look, sRGB in / sRGB out, all channels in 0..1. */
export function makeTransform(p: LookParams): (r: number, g: number, b: number) => Vec3 {
  const curve = monotoneCurve(p.curve);
  const hues = hueResponse(p.hues);
  const [sa, sb] = p.shadowTint;
  const [ha, hb] = p.highlightTint;

  return (r, g, b) => {
    // Film curve per channel: adds contrast and lets highlights desaturate.
    let [L, A, B] = linearToOklab(toLinear(curve(r)), toLinear(curve(g)), toLinear(curve(b)));
    let C = Math.hypot(A, B);
    let h = ((RAD * Math.atan2(B, A)) % 360 + 360) % 360;
    const [shift, hueChroma, dl] = hues(h);
    let chroma = hueChroma;
    const ws = smoothstep(0, 0.25, L) * smoothstep(0.75, 0.3, L);
    const wh = smoothstep(0.6, 0.95, L);
    const skin = smoothstep(0.02, 0.05, C) * smoothstep(30, 10, Math.abs(h - 60));
    const tint = ws * (1 - SKIN_PROTECT * skin);
    chroma *= p.sat * (1 + (p.satShadow - 1) * ws + (p.satHighlight - 1) * wh);
    L += dl * smoothstep(0.02, 0.1, C);
    h = (h + shift) * DEG;
    C *= chroma;
    A = C * Math.cos(h) + sa * tint + ha * wh;
    B = C * Math.sin(h) + sb * tint + hb * wh;
    const [lr, lg, lb] = oklabToLinear(L, A, B);
    return [toSrgb(lr), toSrgb(lg), toSrgb(lb)];
  };
}

/** Bake a look into an RGB 3D LUT, red varying fastest (the .cube and WebGL order). */
export function buildLut(p: LookParams, size = 33): Float32Array<ArrayBuffer> {
  const transform = makeTransform(p);
  const lut = new Float32Array(size * size * size * 3);
  const n = size - 1;
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const out = transform(r / n, g / n, b / n);
        lut[i++] = out[0];
        lut[i++] = out[1];
        lut[i++] = out[2];
      }
    }
  }
  return lut;
}

/** Adobe/Resolve .cube text for a LUT from buildLut. */
export function toCube(lut: Float32Array, size: number, title: string): string {
  const lines = [
    `TITLE "${title.replace(/"/g, "'")}"`,
    `LUT_3D_SIZE ${size}`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0",
  ];
  for (let i = 0; i < lut.length; i += 3) {
    lines.push(`${lut[i].toFixed(6)} ${lut[i + 1].toFixed(6)} ${lut[i + 2].toFixed(6)}`);
  }
  return lines.join("\n") + "\n";
}
