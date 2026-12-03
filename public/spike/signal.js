// The codec spike's test signal, the same in Node (to make the files) and in the page (to check them): two log sine
// sweeps, one per channel, so a sample out of place anywhere shows as a phase error. 20 s at 44.1 kHz, cut into four
// 5 s segments; and a calibration file, 0.25 s of silence with one click at a known sample.
export const SR = 44100;
export const SECONDS = 20;
export const SEGMENT_S = 5;
export const PAD_S = 0.25;
export const CLICK_AT = 4800;
export const CAL_S = 0.25;
const SWEEPS = [
  [110, 3520],
  [220, 880],
];
const AMP = 0.4;

/** The signal's value on channel ch (0 left, 1 right) at time t seconds. */
export function value(ch, t) {
  const [f0, f1] = SWEEPS[ch];
  const k = Math.log(f1 / f0);
  return AMP * Math.sin(((2 * Math.PI * f0 * SECONDS) / k) * (Math.exp((k * t) / SECONDS) - 1));
}

/** The segments: [start, end) in samples, and how much padding each file carries either side. */
export function segments() {
  const n = SECONDS / SEGMENT_S;
  const pad = Math.round(PAD_S * SR);
  return Array.from({ length: n }, (_, i) => {
    const start = i * SEGMENT_S * SR;
    const end = (i + 1) * SEGMENT_S * SR;
    return { i, start, end, pre: i === 0 ? 0 : pad, post: i === n - 1 ? 0 : pad };
  });
}
