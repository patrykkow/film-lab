import type { CurvePoint, HueBands } from "./color";

export interface LookParams {
  /** Tone curve applied to each sRGB channel. */
  curve: CurvePoint[];
  /** Overall chroma multiplier, plus extra multipliers in the shadows and highlights. */
  sat: number;
  satShadow: number;
  satHighlight: number;
  /** OKLab (a, b) offsets: -a green / +a magenta, -b blue / +b yellow. */
  shadowTint: [number, number];
  highlightTint: [number, number];
  hues: HueBands;
  /** Grain strength as a standard deviation in 8-bit levels. */
  grain: number;
}

export interface Look {
  id: string;
  name: string;
  description: string;
  params: LookParams;
}

// Hue keys are OKLCh angles: red ~29, orange/skin ~55-65, yellow ~110, green ~142,
// cyan ~195, sky blue ~235-250, blue ~264, magenta ~328.
export const LOOKS: readonly Look[] = [
  {
    id: "classic-neg",
    name: "Negative",
    description: "Cyan-teal shadows, crimson reds, soft highlights",
    params: {
      curve: [[0, 0.012], [0.08, 0.055], [0.25, 0.21], [0.5, 0.505], [0.75, 0.8], [0.92, 0.945], [1, 0.985]],
      sat: 0.86, satShadow: 1.0, satHighlight: 0.85,
      shadowTint: [-0.008, -0.009],
      highlightTint: [-0.002, 0.009],
      hues: {
        20: [-4, 1.0, 0.0],
        35: [-6, 1.05, -0.01],
        60: [-3, 0.92, 0.0],
        85: [-2, 0.88, 0.0],
        110: [0, 0.85, 0.0],
        142: [12, 0.7, -0.02],
        195: [-4, 0.88, 0.0],
        240: [-22, 0.8, 0.01],
        265: [-15, 0.8, 0.0],
        300: [0, 0.8, 0.0],
        330: [-3, 0.85, 0.0],
      },
      grain: 3.2,
    },
  },
  {
    id: "classic-chrome",
    name: "Chrome",
    description: "Muted colour, olive greens, deep skies",
    params: {
      curve: [[0, 0.0], [0.1, 0.055], [0.3, 0.24], [0.5, 0.48], [0.75, 0.77], [0.9, 0.905], [1, 0.975]],
      sat: 0.74, satShadow: 0.85, satHighlight: 0.8,
      shadowTint: [-0.002, -0.007],
      highlightTint: [0.003, 0.005],
      hues: {
        30: [3, 0.82, -0.015],
        60: [0, 0.9, 0.0],
        105: [-6, 0.72, 0.0],
        142: [-8, 0.6, -0.01],
        195: [0, 0.85, 0.0],
        240: [-5, 1.0, -0.06],
        265: [-4, 0.95, -0.05],
        300: [0, 0.75, 0.0],
        330: [0, 0.75, 0.0],
      },
      grain: 2.8,
    },
  },
  {
    id: "nostalgic-neg",
    name: "Nostalgic",
    description: "Amber highlights, gentle contrast, warm skin",
    params: {
      curve: [[0, 0.02], [0.25, 0.235], [0.5, 0.505], [0.75, 0.765], [0.92, 0.915], [1, 0.965]],
      sat: 0.94, satShadow: 1.1, satHighlight: 0.88,
      shadowTint: [0.004, 0.002],
      highlightTint: [0.005, 0.022],
      hues: {
        30: [3, 1.05, 0.0],
        60: [0, 1.0, 0.0],
        100: [-5, 0.95, 0.0],
        142: [-10, 0.75, 0.0],
        200: [0, 0.9, 0.0],
        240: [-10, 0.85, 0.01],
        300: [0, 0.85, 0.0],
      },
      grain: 2.8,
    },
  },
];

export function cloneParams(p: LookParams): LookParams {
  return {
    ...p,
    curve: p.curve.map(([x, y]) => [x, y] as const),
    shadowTint: [...p.shadowTint],
    highlightTint: [...p.highlightTint],
  };
}
