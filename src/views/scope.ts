// The scopes' arithmetic, as Wave Candy's three on ghillie's master draw: the vectorscope's point for a pair of
// samples, the spectrogram's rows on a log scale (so the sub and the bass get room) and its labels, the oscilloscope's
// trigger, and the colour a level is drawn in. Pure; no canvas.

export const SPECTRUM_LO = 20; // Hz: the spectrogram's floor and ceiling
export const SPECTRUM_HI = 20000;

/** A sample pair on the vectorscope, as a goniometer draws it: mono straight up, the left alone up and to the left
 *  (+L), the right alone up and to the right (+R), out of phase across. −1..1 a side at full scale. */
export function gonio(l: number, r: number): [number, number] {
  return [(r - l) * Math.SQRT1_2, (l + r) * Math.SQRT1_2];
}

/** The frequency at a row of the spectrogram, `y` from the top of `h` rows, on a log scale. */
export function rowHz(y: number, h: number, lo = SPECTRUM_LO, hi = SPECTRUM_HI): number {
  return lo * Math.pow(hi / lo, 1 - (y + 0.5) / h);
}

/** Where a frequency sits, in rows from the top. */
export function hzRow(hz: number, h: number, lo = SPECTRUM_LO, hi = SPECTRUM_HI): number {
  return (1 - Math.log(hz / lo) / Math.log(hi / lo)) * h - 0.5;
}

/** For each row, the FFT bins it covers [first, last] (a low row shares a bin with its neighbours; a high one takes the
 *  loudest of many). */
export function rowBins(h: number, sampleRate: number, fftSize: number, lo = SPECTRUM_LO, hi = SPECTRUM_HI): [number, number][] {
  const per = sampleRate / fftSize, last = fftSize / 2 - 1;
  return Array.from({ length: h }, (_, y) => {
    const top = lo * Math.pow(hi / lo, 1 - y / h), bottom = lo * Math.pow(hi / lo, 1 - (y + 1) / h);
    const a = Math.max(1, Math.min(last, Math.round(bottom / per))), b = Math.max(a, Math.min(last, Math.round(top / per)));
    return [a, b];
  });
}

/** The labels down the spectrogram's side, as Wave Candy's: each C with its frequency, named as FL names them (MIDI 60,
 *  middle C, is C5: 261.6 Hz; a riddim bass sits between C2 and C3, 33 to 65 Hz). */
export function noteMarks(lo = SPECTRUM_LO, hi = SPECTRUM_HI): { note: string; hz: number }[] {
  const out: { note: string; hz: number }[] = [];
  for (let oct = 0; oct <= 10; oct++) {
    const hz = 440 * Math.pow(2, (oct * 12 - 69) / 12); // (C0 is MIDI 0: 8.18 Hz)
    if (hz >= lo && hz <= hi) out.push({ note: `C${oct}`, hz });
  }
  return out;
}

export const hzText = (hz: number) => (hz >= 1000 ? `${+(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}k` : `${Math.round(hz)}`);

/** Where the oscilloscope starts its sweep: the last rising zero crossing that leaves `span` samples after it, so a
 *  steady note stands still. -1 when there's none (silence, noise): the newest `span` then. */
export function trigger(x: Float32Array, span: number): number {
  for (let i = x.length - span - 1; i > 0; i--) if (x[i - 1] < 0 && x[i] >= 0) return i;
  return -1;
}

/** A level (0..1) as the spectrogram colours it: the abyss, then teal, lime and pale lime at the loudest. No yellow. */
export function heat(v: number): [number, number, number, number] {
  const stops: [number, number, number, number, number][] = [
    [0, 0, 0, 0, 0],
    [0.3, 4, 60, 70, 0.55],
    [0.55, 4, 148, 170, 0.9],
    [0.8, 185, 255, 0, 1],
    [1, 200, 255, 230, 1], // (a pale lime: redder would turn yellow)
  ];
  const t = Math.max(0, Math.min(1, v));
  let k = 1;
  while (k < stops.length - 1 && stops[k][0] < t) k++;
  const [a, b] = [stops[k - 1], stops[k]], f = (t - a[0]) / (b[0] - a[0] || 1);
  const mix = (i: number) => a[i] + (b[i] - a[i]) * f;
  return [Math.round(mix(1)), Math.round(mix(2)), Math.round(mix(3)), mix(4)];
}
