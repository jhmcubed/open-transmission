// @vitest-environment node
// The scopes' arithmetic: the vectorscope's axes, the spectrogram's log rows and labels, the oscilloscope's trigger.
import { describe, expect, it } from "vitest";
import { gonio, heat, hzRow, noteMarks, rowBins, rowHz, trigger } from "../src/views/scope.ts";

describe("the scopes", () => {
  it("draws a goniometer: mono up, each side alone at 45°, out of phase across", () => {
    const near = ([x, y]: [number, number]) => [+x.toFixed(4), +y.toFixed(4)];
    expect(near(gonio(1, 1))).toEqual([0, 1.4142]);
    expect(near(gonio(1, 0))).toEqual([-0.7071, 0.7071]); // +L: up and to the left
    expect(near(gonio(0, 1))).toEqual([0.7071, 0.7071]); // +R
    expect(near(gonio(1, -1))).toEqual([-1.4142, 0]);
  });

  it("gives the spectrogram's octaves equal room, low at the bottom", () => {
    const h = 300;
    expect(rowHz(h - 1, h)).toBeCloseTo(20 * Math.pow(1000, 0.5 / h), 3);
    expect(hzRow(rowHz(120, h), h)).toBeCloseTo(120, 6);
    const C = noteMarks().map((m) => hzRow(m.hz, h));
    const gaps = C.slice(1).map((y, k) => C[k] - y);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-9);
  });

  it("names the Cs as FL does, and the bass's octaves are there", () => {
    const m = noteMarks();
    expect(m[0].note).toBe("C2"); // 32.7 Hz: C1's 16 Hz is under the floor
    expect(m.find((x) => x.note === "C5")!.hz).toBeCloseTo(261.63, 2);
    expect(m.at(-1)!.note).toBe("C10");
  });

  it("covers every bin once, a low row sharing one, a high row many", () => {
    const rows = rowBins(200, 48000, 8192);
    expect(rows.every(([a, b]) => a >= 1 && b >= a && b <= 4095)).toBe(true);
    expect(rows[199][1] - rows[199][0]).toBeLessThanOrEqual(1);
    expect(rows[0][1] - rows[0][0]).toBeGreaterThan(10);
  });

  it("holds a steady wave still from a rising zero crossing", () => {
    const x = Float32Array.from({ length: 2048 }, (_, i) => Math.sin((2 * Math.PI * (i + 0.3)) / 100));
    const at = trigger(x, 1024);
    expect(x[at - 1]).toBeLessThan(0);
    expect(x[at]).toBeGreaterThanOrEqual(0);
    expect(at + 1024).toBeLessThanOrEqual(2048);
    expect(trigger(new Float32Array(2048), 1024)).toBe(-1);
  });

  it("colours a level from the abyss to lime, never yellow", () => {
    expect(heat(0)[3]).toBe(0);
    expect(heat(0.8).slice(0, 3)).toEqual([185, 255, 0]);
    for (let v = 0; v <= 1; v += 0.05) {
      const [r, g, b] = heat(v);
      expect(r > 200 && g > 200 && b < 120).toBe(false);
    }
  });
});
