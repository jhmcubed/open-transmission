// The mixer's meters: env.bin read past its header, each insert's levels where they belong, drawn between the measured
// frames, and falling steadily as FL's meters do.
import { describe, expect, it } from "vitest";
import { FALL, fallen, readMeters } from "../src/audio/meters.ts";

/** env.bin as transmit writes it: "ENV1", the frames per insert, then each insert's frames in turn. */
function envBin(frames: number[][]): ArrayBuffer {
  const per = frames[0].length;
  const b = new Uint8Array(8 + per * frames.length);
  b.set([0x45, 0x4e, 0x56, 0x31]);
  new DataView(b.buffer).setUint32(4, per, true);
  frames.forEach((f, k) => b.set(f, 8 + k * per));
  return b.buffer;
}

describe("the meters", () => {
  const m = readMeters(envBin([[0, 255, 0, 0], [51, 51, 102, 204]]), [4, 9], 10);

  it("reads each insert's own levels past the file's header, at the middle of each frame", () => {
    expect(m.level(4, 0.15)).toBeCloseTo(1, 9); // frame 1's middle
    expect(m.level(9, 0.05)).toBeCloseTo(0.2, 9);
    expect(m.level(9, 0.35)).toBeCloseTo(0.8, 9);
    expect(m.level(5, 0.1)).toBeNull(); // no meter of its own
    expect(m.level(4, 99)).toBe(0); // past the end
  });

  it("draws between the measured frames, so a meter moves at the screen's rate", () => {
    expect(m.level(4, 0.1)).toBeCloseTo(0.5, 9); // halfway from frame 0's middle to frame 1's
    expect(m.level(9, 0.3)).toBeCloseTo(0.6, 9); // halfway from frame 2 (0.4) to frame 3 (0.8)
  });

  it("rises as fast as the sound and falls steadily", () => {
    expect(fallen(0.2, 0.9, 1 / 60)).toBe(0.9);
    expect(fallen(0.9, 0, 0.1)).toBeCloseTo(0.9 - FALL * 0.1, 9);
    expect(fallen(0.9, 0.85, 0.1)).toBe(0.85);
    expect(fallen(0.9, 0, 5)).toBeCloseTo(0.9 - FALL * 0.25, 9); // (a long gap between frames: no leap)
  });
});
