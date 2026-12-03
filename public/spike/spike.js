// The codec spike, in the page (PLAN.md, phase 0). For each codec: decode the calibration click to learn this
// browser's decoder offset, decode the four segments, join them in an OfflineAudioContext with 5 ms crossfades at the
// seams (as the engine will), and measure the result against the exact signal: the lag in every half-second window (it
// should be 0), the residual near the seams against elsewhere, and the largest jump between samples at a seam.
import { CLICK_AT, SECONDS, SR, value } from "./signal.js";

const XF = 0.005;
// libopus high-passes everything it encodes (dc_reject, one pole at 3 Hz). That leads low pitches by a fraction of a
// sample (1.5 samples at 117 Hz, nothing above 1 kHz), the same in every file, so stems and the release still agree
// with each other. The reference goes through the same filter, so the lag measures only what the seams and the
// decoder do. AAC has no such filter.
const ENCODER_HIGH_PASS_HZ = { opus: 3, aac: 0 };
const WIN = 1102;
const out = document.getElementById("out");
// ?set=local: the run on a real recording (make.mjs --source), which only run.mjs serves, from out/: never committed
// or deployed
const SET = new URLSearchParams(location.search).get("set") === "local" ? "local/" : "audio/";
const log = (s) => (out.textContent = s);

async function fetchDecode(url) {
  const bytes = await (await fetch(url)).arrayBuffer();
  const ctx = new OfflineAudioContext(2, SR, SR);
  return await ctx.decodeAudioData(bytes);
}

function decoderOffset(cal) {
  const x = cal.getChannelData(0);
  let k = 0;
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i;
  // (sub-sample: a parabola through the peak and its neighbours)
  const a = Math.abs(x[k - 1] ?? 0), b = Math.abs(x[k]), c = Math.abs(x[k + 1] ?? 0);
  const frac = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
  return (k + frac) / cal.sampleRate - CLICK_AT / SR;
}

/** Schedule the segments on one context as the engine will: each from its nominal start, the padding skipped. */
function schedule(ctx, segs, bufs, d, at = 0) {
  const last = segs.length - 1;
  segs.forEach((s, i) => {
    const a = s.start / SR, b = s.end / SR;
    const lead = i === 0 ? 0 : XF / 2, tail = i === last ? 0 : XF / 2;
    let when = a - lead, offset = s.pre / SR + d - lead;
    if (offset < 0) { when -= offset; offset = 0; }
    const src = ctx.createBufferSource();
    src.buffer = bufs[i];
    const g = ctx.createGain();
    src.connect(g).connect(ctx.destination);
    if (lead) { g.gain.setValueAtTime(0, at + when); g.gain.linearRampToValueAtTime(1, at + when + XF); }
    if (tail) { g.gain.setValueAtTime(1, at + b - tail); g.gain.linearRampToValueAtTime(0, at + b + tail); }
    src.start(at + when, offset, b - a + lead + tail);
  });
}

/**
 * The joined result against the exact signal. Lag: in half-second windows (long enough that the sweep's changing pitch
 * leaves one true peak), the shift of ±32 samples that fits best, to a hundredth of a sample; windows that straddle a
 * seam are counted apart. Residual: the error at no shift, in 25 ms windows, near the seams and elsewhere. And the
 * largest jump between two samples within 10 ms of a seam, against the signal's own largest.
 */
function measure(buf, seams, hpHz = 0, source = (ch, i) => value(ch, i / SR)) {
  const lags = { seam: [], elsewhere: [] }, db = { seam: [], elsewhere: [] };
  let maxJumpSeam = 0, refMaxJump = 0;
  const near = (a, b) => seams.some((s) => s > a && s < b);
  for (let ch = 0; ch < 2; ch++) {
    const y = buf.getChannelData(ch);
    const r = new Float64Array(y.length);
    const k = (6.3 * hpHz) / SR;
    for (let i = 0, m = 0; i < r.length; i++) { const x = source(ch, i); r[i] = x - m; m = k * x + (1 - k) * m; }
    const ref = (i) => (i >= 0 && i < r.length ? r[i] : 0);
    const L = Math.round(0.5 * SR);
    for (let w = Math.round(0.25 * SR); w + L < y.length - 0.05 * SR; w += Math.round(L / 2)) {
      const fit = (lag) => { let e = 0; for (let n = w; n < w + L; n++) e += (y[n] - ref(n - lag)) ** 2; return e; };
      let best = 0, bestE = Infinity;
      for (let lag = -32; lag <= 32; lag++) { const e = fit(lag); if (e < bestE) { bestE = e; best = lag; } }
      const a = fit(best - 1), b = bestE, c = fit(best + 1);
      const frac = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
      (near(w / SR, (w + L) / SR) ? lags.seam : lags.elsewhere).push(best + frac);
    }
    for (let w = Math.round(0.05 * SR); w + WIN < y.length - 0.05 * SR; w += WIN) {
      let e = 0, p = 0;
      for (let n = w; n < w + WIN; n++) { const v = ref(n); e += (y[n] - v) ** 2; p += v * v; }
      const mid = (w + WIN / 2) / SR;
      (seams.some((s) => Math.abs(mid - s) < 0.025) ? db.seam : db.elsewhere).push(10 * Math.log10(e / p));
    }
    for (const s of seams) {
      for (let n = Math.round((s - 0.01) * SR); n < (s + 0.01) * SR; n++) maxJumpSeam = Math.max(maxJumpSeam, Math.abs(y[n] - y[n - 1]));
    }
    for (let n = 1; n < y.length; n++) refMaxJump = Math.max(refMaxJump, Math.abs(ref(n) - ref(n - 1)));
  }
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const worst = (xs) => Math.max(...xs.map(Math.abs));
  return {
    lagSamples: { worstAtSeams: +worst(lags.seam).toFixed(2), worstElsewhere: +worst(lags.elsewhere).toFixed(2) },
    residualDbAtSeams: { median: +med(db.seam).toFixed(1), worst: +Math.max(...db.seam).toFixed(1) },
    residualDbElsewhere: { median: +med(db.elsewhere).toFixed(1), worst: +Math.max(...db.elsewhere).toFixed(1) },
    maxJumpAtSeams: +maxJumpSeam.toFixed(4),
    signalsOwnMaxJump: +refMaxJump.toFixed(4),
  };
}

const cache = {};
async function load(manifest, name) {
  if (cache[name]) return cache[name];
  const c = manifest.codecs[name];
  const cal = await fetchDecode(SET + c.cal);
  const d = decoderOffset(cal);
  const bufs = await Promise.all(c.segments.map((s) => fetchDecode(SET + s.file)));
  return (cache[name] = { c, d, bufs });
}

async function check(manifest, name, source) {
  const mime = { opus: 'audio/webm; codecs="opus"', aac: 'audio/mp4; codecs="mp4a.40.2"' }[name];
  const row = { codec: name, canPlayType: new Audio().canPlayType(mime) || "no" };
  try {
    const { c, d, bufs } = await load(manifest, name);
    row.decodedRate = bufs[0].sampleRate;
    row.decoderOffsetMs = +(d * 1000).toFixed(3);
    const ctx = new OfflineAudioContext(2, SECONDS * SR, SR);
    schedule(ctx, c.segments, bufs, d);
    const t0 = performance.now();
    const joined = await ctx.startRendering();
    row.renderMs = Math.round(performance.now() - t0);
    Object.assign(row, measure(joined, c.segments.slice(1).map((s) => s.start / SR), ENCODER_HIGH_PASS_HZ[name] ?? 0, source));
    row.ok = Math.max(row.lagSamples.worstAtSeams, row.lagSamples.worstElsewhere) < 0.5 && row.residualDbAtSeams.median < row.residualDbElsewhere.median + 3 && row.maxJumpAtSeams <= row.signalsOwnMaxJump;
  } catch (e) {
    row.ok = false;
    row.error = String(e && e.message ? e.message : e);
  }
  return row;
}

async function run() {
  log("running …");
  const manifest = await (await fetch(SET + "manifest.json")).json();
  let source;
  if (manifest.reference) {
    const pcm = new Float32Array(await (await fetch(SET + manifest.reference)).arrayBuffer());
    source = (ch, i) => pcm[2 * i + ch];
  }
  const rows = [];
  for (const name of Object.keys(manifest.codecs)) rows.push(await check(manifest, name, source));
  const report = { userAgent: navigator.userAgent, set: manifest.reference ? "recording" : "sweeps", rows };
  log(JSON.stringify(report, null, 2));
  out.className = rows.every((r) => r.ok) ? "" : "bad";
  return report;
}

let live = null;
async function play(name) {
  const manifest = await (await fetch(SET + "manifest.json")).json();
  live?.close();
  live = new AudioContext();
  const { c, d, bufs } = await load(manifest, name);
  schedule(live, c.segments, bufs, d, live.currentTime + 0.1);
}

document.getElementById("run").onclick = run;
document.getElementById("play-opus").onclick = () => play("opus");
document.getElementById("play-aac").onclick = () => play("aac");
if (new URLSearchParams(location.search).has("auto")) {
  run().then((r) => fetch("/result", { method: "POST", body: JSON.stringify(r) }), (e) => fetch("/result", { method: "POST", body: JSON.stringify({ userAgent: navigator.userAgent, error: String(e) }) }));
}
