// @vitest-environment node
// The stems' limiter: nothing over the ceiling, between samples too (an interpolation longer than its own says so),
// quiet sound passed through untouched, a lone spike caught by the lookahead, the gain back once it's over, and the
// worklet's text running the same.
import { describe, expect, it } from "vitest";
import { Limiter, limiterModule } from "../src/audio/limiter.ts";

const SR = 48000;
const ceiling = 10 ** (-1 / 20);

function run(l: Limiter, x: Float32Array, y: Float32Array = x) {
  const outL = new Float32Array(x.length), outR = new Float32Array(x.length);
  // in blocks of 128, as a worklet gets them
  for (let i = 0; i < x.length; i += 128) l.process(x.subarray(i, i + 128), y.subarray(i, i + 128), outL.subarray(i, i + 128), outR.subarray(i, i + 128));
  return [outL, outR];
}

/** The true peak, as near as a 4x interpolation 64 taps long (Lanczos, a = 32) sees: not the limiter's own. */
const truePeak = (y: Float32Array) => {
  const k = (x: number) => (x === 0 ? 1 : ((Math.sin(Math.PI * x) / (Math.PI * x)) * Math.sin((Math.PI * x) / 32)) / ((Math.PI * x) / 32));
  let m = 0;
  for (let i = 31; i + 33 < y.length; i++) {
    m = Math.max(m, Math.abs(y[i]));
    for (const f of [0.25, 0.5, 0.75]) {
      let v = 0;
      for (let j = -31; j <= 32; j++) v += y[i + j] * k(f - j);
      m = Math.max(m, Math.abs(v));
    }
  }
  return m;
};

describe("the limiter", () => {
  it("holds a sum far over full scale under its ceiling, sample by sample and between them", () => {
    const x = new Float32Array(SR), r = new Float32Array(SR);
    for (let i = 0; i < SR; i++) {
      // a kick-like thump every quarter second over a chord, peaking near +12 dB
      const t = i / SR, k = t % 0.25;
      x[i] = 2.5 * Math.exp(-k * 30) * Math.sin(2 * Math.PI * 55 * k) + 0.6 * Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 7040 * t);
      r[i] = x[i] * 0.8;
    }
    const l = new Limiter(SR);
    const [yl, yr] = run(l, x, r);
    const peak = Math.max(...yl.map(Math.abs), ...yr.map(Math.abs));
    expect(peak).toBeLessThanOrEqual(ceiling + 1e-6);
    expect(Math.max(truePeak(yl), truePeak(yr))).toBeLessThanOrEqual(ceiling * 1.01); // (within 0.09 dB)
    expect(l.taken()).toBeGreaterThan(9); // (about 12 dB over: most of it taken)
    expect(l.taken()).toBe(0); // (read: it starts over)
  });

  it("passes sound under the ceiling through untouched, only later by its lookahead", () => {
    const x = new Float32Array(SR / 4);
    for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin(i / 7) + 0.3 * Math.sin(i / 3.1);
    const l = new Limiter(SR);
    const [y] = run(l, x);
    expect(l.latency).toBe(247); // 5 ms at 48 kHz, and the 8 samples a peak between samples is known after
    for (let i = 0; i + l.latency < x.length; i++) expect(y[i + l.latency]).toBe(x[i]);
    expect(l.taken()).toBe(0);
  });

  it("sees a lone spike coming and is down by the time it plays, then comes back", () => {
    const x = new Float32Array(SR);
    for (let i = 0; i < x.length; i++) x[i] = 0.1 * Math.sin(i / 11);
    const spike = 10000;
    x[spike] = 4;
    const l = new Limiter(SR);
    const [y] = run(l, x);
    expect(Math.abs(y[spike + l.latency])).toBeLessThanOrEqual(ceiling + 1e-6);
    // it ramps down across the lookahead before it (no step), not after it plays
    const g = (i: number) => (x[i] === 0 ? 1 : y[i + l.latency] / x[i]);
    expect(g(spike - l.lookahead - 20)).toBeCloseTo(1, 6);
    const steps: number[] = [];
    for (let i = spike - l.lookahead; i < spike; i++) if (Math.abs(x[i]) > 0.02) steps.push(g(i));
    expect(steps.every((v, k) => k === 0 || v <= steps[k - 1] + 1e-6)).toBe(true);
    // let go over the release: most of the way back in a quarter second, all of it by 0.6 s
    expect(g(spike + 0.25 * SR + 3)).toBeGreaterThan(0.85);
    expect(g(spike + 0.6 * SR + 3)).toBeGreaterThan(0.99);
  });

  it("runs the same from its worklet text", () => {
    let Proc: any = null;
    const scope = {
      sampleRate: SR,
      AudioWorkletProcessor: class {
        port = { postMessage: (m: number) => posted.push(m) };
      },
      registerProcessor: (name: string, c: unknown) => {
        expect(name).toBe("ot-limiter");
        Proc = c;
      },
    };
    const posted: number[] = [];
    new Function(...Object.keys(scope), limiterModule())(...Object.values(scope));
    const p = new Proc({ processorOptions: {} });
    const x = new Float32Array(SR / 4);
    for (let i = 0; i < x.length; i++) x[i] = 3 * Math.sin(i / 9);
    const out = [new Float32Array(x.length), new Float32Array(x.length)];
    for (let i = 0; i < x.length; i += 128) p.process([[x.subarray(i, i + 128)]], [[out[0].subarray(i, i + 128), out[1].subarray(i, i + 128)]]);
    const [direct] = run(new Limiter(SR), x);
    expect(Array.from(out[0])).toEqual(Array.from(direct));
    expect(Array.from(out[1])).toEqual(Array.from(direct)); // (a mono input on both sides)
    expect(posted.length).toBeGreaterThan(0);
    expect(posted[0]).toBeGreaterThan(9);
  });
});
