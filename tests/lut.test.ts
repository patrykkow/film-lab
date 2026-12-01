import { describe, expect, it } from "vitest";
import { LOOKS } from "../src/looks";
import { buildLut, makeTransform, toCube } from "../src/lut";
import reference from "./fixtures/reference.json";

// reference.json is produced by reference/make_fixture.py from the original Python looks:
// for every look, rows of [r, g, b, R, G, B] (input and expected sRGB output).
const fixture = reference as Record<string, number[][]>;

describe("TypeScript port matches the Python reference", () => {
  for (const look of LOOKS) {
    it(look.name, () => {
      const rows = fixture[look.id];
      expect(rows.length).toBeGreaterThan(300);
      const transform = makeTransform(look.params);
      let worst = 0;
      for (const [r, g, b, ...expected] of rows) {
        const actual = transform(r, g, b);
        for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(actual[c] - expected[c]));
      }
      expect(worst).toBeLessThan(1e-9);
    });
  }
});

describe("LUT baking", () => {
  it("puts red on the fastest axis and keeps values in range", () => {
    const size = 5;
    const lut = buildLut(LOOKS[0].params, size);
    expect(lut.length).toBe(size ** 3 * 3);
    const transform = makeTransform(LOOKS[0].params);
    const [r, g, b] = transform(1, 0.25, 0.5); // node (r=4, g=1, b=2)
    const i = ((2 * size + 1) * size + 4) * 3;
    expect(lut[i]).toBeCloseTo(r, 6);
    expect(lut[i + 1]).toBeCloseTo(g, 6);
    expect(lut[i + 2]).toBeCloseTo(b, 6);
    expect(Math.min(...lut)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...lut)).toBeLessThanOrEqual(1);
  });

  it("writes a valid .cube file", () => {
    const size = 3;
    const cube = toCube(buildLut(LOOKS[1].params, size), size, 'Film Lab "Chrome"');
    const lines = cube.trim().split("\n");
    expect(lines[0]).toBe("TITLE \"Film Lab 'Chrome'\"");
    expect(lines[1]).toBe("LUT_3D_SIZE 3");
    expect(lines.length).toBe(4 + size ** 3);
    expect(lines[4]).toMatch(/^\d\.\d{6} \d\.\d{6} \d\.\d{6}$/);
  });
});
