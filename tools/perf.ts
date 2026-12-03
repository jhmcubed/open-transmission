// The page's speed in a headless Chrome or Edge, on the built site and a transmission on the media site (déjà vu unless
// another route is named). Phase 2's targets: the song drawn within 1 s of opening its address; pan and zoom at 60 fps
// with every row there; a wheel step's median under 2 ms.
//
// Phase 3's: every seam heard as one sound; first sound under 1 s from a cold press and 100 ms warm; a seek heard within
// 150 ms when its segment's decoded; no segment late over minutes of listening with the view moving.
//
//   npm run build  then  npm run perf -- open  [route]   4 cold opens: the address to the arrangement drawn
//                         npm run perf -- pan   [route]   a wheel step every frame: frame times, each step's cost
//                         npm run perf -- seams [route]   every seam, decoded and rendered as it plays
//                         npm run perf -- play  [route]   3 cold presses, then 3 minutes of listening, moving about
import { fileURLToPath } from "node:url";
import { browser, median, ms, pct, serve, site, sleep } from "./browser.ts";

const [mode = "", route = "deja-vu"] = process.argv.slice(2);
if (!["open", "pan", "seams", "play"].includes(mode)) {
  console.log("npm run perf -- open|pan|seams|play [route]");
  process.exit(1);
}
let failed = false;
const web = await serve(site(fileURLToPath(new URL("../dist/", import.meta.url))));
const b = await browser();
try {
  if (mode === "open") {
    await b.send("Network.enable");
    await b.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__drawn = 0; new MutationObserver(function (m, o) {
        if (document.querySelector('.arrangement .tl-lane')) { o.disconnect(); requestAnimationFrame(function () { requestAnimationFrame(function () { window.__drawn = performance.now(); }); }); }
      }).observe(document, { childList: true, subtree: true });`,
    });
    const runs: { total: number; json: number; after: number }[] = [];
    for (let i = 0; i < 4; i++) {
      b.events.length = 0;
      await b.send("Network.setCacheDisabled", { cacheDisabled: true });
      await b.send("Network.clearBrowserCache");
      await b.send("Page.navigate", { url: `${web.url}/${route}` });
      await b.until("window.__drawn > 0", 30000);
      const drawn = await b.js<number>("window.__drawn");
      // song.json and manifest.json, from asking to the last byte (the page asks for both at once)
      const json = await b.js<number[]>(`(() => { const r = performance.getEntriesByType("resource").filter((e) => /\\/(song|manifest)\\.json$/.test(e.name)); return [Math.min(...r.map((e) => e.startTime)), Math.max(...r.map((e) => e.responseEnd))]; })()`);
      runs.push({ total: drawn, json: json[1] - json[0], after: drawn - json[1] });
      await sleep(300);
    }
    const range = (k: keyof (typeof runs)[0]) => `${Math.round(Math.min(...runs.map((r) => r[k])))}–${Math.round(Math.max(...runs.map((r) => r[k])))} ms`;
    const lanes = await b.js<number>("document.querySelectorAll('.arrangement .tl-lane').length");
    console.log(`${route}, ${lanes} rows, 4 cold opens: the address to the arrangement drawn ${range("total")}; song.json and manifest.json ${range("json")}; drawn ${range("after")} after their last byte`);
  } else if (mode === "seams") {
    failed = await seams();
  } else if (mode === "play") {
    failed = await play();
  } else {
    await b.go(`${web.url}/${route}`);
    await b.until("document.querySelectorAll('.arrangement .tl-lane').length > 0", 30000);
    await sleep(2500); // (the waveforms in view arrive)
    const r = await b.js<{ lanes: number; frames: number[]; zoom: number[]; pan: number[] }>(`(async () => {
      const el = document.querySelector('.arrangement .tl-overlay');
      const box = el.getBoundingClientRect();
      // what the view is: a row of the ruler's pixels (its marks move with every zoom and pan), read outside the timing
      const ruler = document.querySelector('.arrangement .tl-ruler'), rc = ruler.getContext('2d');
      const view = () => { const d = rc.getImageData(0, Math.floor(ruler.height * 0.8), ruler.width, 1).data; let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + 3 * d[i + 1] + 7 * d[i + 3]) | 0; return h; };
      const frames = [], zoom = [], pan = [];
      let last = 0, n = 0;
      await new Promise((done) => {
        const step = (now) => {
          if (last) frames.push(now - last);
          last = now;
          if (n >= 600) return done();
          // 300 frames zooming in and out about the middle; 30 more zooming in; then 270 panning that close view
          const zooming = n < 330;
          const dir = n >= 300 && n < 330 ? -1 : Math.floor(n / 30) % 2 ? 1 : -1;
          const e = new WheelEvent('wheel', { deltaY: (zooming ? 60 : 120) * dir, shiftKey: !zooming, clientX: box.left + box.width / 2, clientY: box.top + 20, bubbles: true, cancelable: true });
          const before = view();
          const a = performance.now();
          el.dispatchEvent(e); // the handler, the store, and every lane in view redrawn, all before it returns
          const cost = performance.now() - a;
          if (view() !== before) (zooming ? zoom : pan).push(cost);
          n++;
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      return { lanes: document.querySelectorAll('.arrangement .tl-lane').length, frames, zoom, pan };
    })()`);
    console.log(`${route}: ${r.lanes} rows, a wheel step every frame for ${r.frames.length} frames. Frame to frame: median ${ms(median(r.frames))}, p95 ${ms(pct(r.frames, 0.95))}, ${r.frames.filter((x) => x > 1000 / 60 + 4).length} slower than 60 fps`);
    for (const [k, c] of [["zoom", r.zoom], ["pan", r.pan]] as const) console.log(`  a ${k} step (${c.length} moved the view): median ${ms(median(c))}, p95 ${ms(pct(c, 0.95))}, slowest ${ms(Math.max(...c))}`);
  }
} finally {
  b.close();
  web.close();
}
process.exit(failed ? 1 : 0);

type Seam = { track: string; k: number; seam: number; quiet: boolean; lag: number; corr: number; off1: number; off8: number; snr: number; stepSeam: number; stepRef: number; stepRest: number };

/** Each seam through the browser's own decoder: the overlap the two files share lines up (no lag, the same sound), and
 *  the seam as the engine plays it (rendered offline: the same pieces, fades and offset) has no step in it bigger than
 *  the music's own, next to it or in the one segment running straight through. */
async function seams(): Promise<boolean> {
  await b.go(`${web.url}/${route}`);
  await b.until("window.transmission && window.transmission.engine", 30000);
  const rows = await b.js<Seam[]>(`(async () => {
    const e = window.transmission.engine, W = 0.2, out = [];
    for (const [ti, t] of e.tracks.entries()) {
      for (let k = 0; k + 1 < t.segs.length; k++) {
        const A = t.segs[k], B = t.segs[k + 1], seam = A.end;
        if (Math.abs(B.start - seam) > 1e-6) continue;
        const [a, b] = await Promise.all([e.segment(ti, k), e.segment(ti, k + 1)]);
        const sr = a.sampleRate, n = Math.round(2 * W * sr);
        const ia = Math.round((seam - W - (A.start - A.pre)) * sr), ib = Math.round((seam - W - (B.start - B.pre)) * sr);
        let lag = 0, corr = -2, energy = 0;
        const at = new Map();
        for (let l = -64; l <= 64; l++) {
          let ab = 0, aa = 0, bb = 0;
          for (let c = 0; c < a.numberOfChannels; c++) {
            const x = a.getChannelData(c), y = b.getChannelData(c);
            for (let i = 0; i < n; i++) { const u = x[ia + i], v = y[ib + i + l] || 0; ab += u * v; aa += u * u; bb += v * v; }
          }
          const r = ab / Math.sqrt(aa * bb || 1);
          at.set(l, r);
          if (r > corr) { corr = r; lag = l; energy = aa / (n * a.numberOfChannels); }
        }
        const [played, ref] = await Promise.all([e.render(seam - W, seam + W), e.render(seam - W, seam + W, k)]);
        const s0 = Math.round(0.05 * sr), s1 = played.length - s0, c0 = Math.round((W - 0.005) * sr), c1 = Math.round((W + 0.005) * sr);
        let err = 0, sig = 0, stepSeam = 0, stepRef = 0, stepRest = 0;
        for (let c = 0; c < played.numberOfChannels; c++) {
          const y = played.getChannelData(c), x = ref.getChannelData(c);
          for (let i = s0; i < s1; i++) {
            err += (y[i] - x[i]) ** 2;
            sig += x[i] ** 2;
            const d = Math.abs(y[i + 1] - y[i]);
            if (i >= c0 && i < c1) { stepSeam = Math.max(stepSeam, d); stepRef = Math.max(stepRef, Math.abs(x[i + 1] - x[i])); }
            else stepRest = Math.max(stepRest, d);
          }
        }
        out.push({ track: t.id, k, seam, quiet: energy < 1e-6, lag, corr, off1: Math.max(at.get(lag - 1), at.get(lag + 1)), off8: Math.max(at.get(lag - 8), at.get(lag + 8)), snr: 10 * Math.log10(sig / (err || 1e-30)), stepSeam, stepRef, stepRest });
      }
    }
    return out;
  })()`);
  let bad = 0;
  for (const r of rows) {
    // Two files encoded apart aren't the same waveform even lined up (Opus codes a noisy high band, cymbals or the
    // ambience, as shaped noise), so the overlap's correlation tops out between 0.96 and 0.997, and a sample off is
    // only a little lower. What says they line up is where it peaks: at lag 0, searched 64 samples either way. The 0.95
    // says only that it's the same music; the steps say the crossfade adds no click. (Near silence: the lag and steps.)
    const ok = r.lag === 0 && (r.quiet || r.corr >= 0.95) && r.stepSeam <= 1.1 * Math.max(r.stepRef, r.stepRest);
    if (!ok) bad++;
    console.log(
      `  ${r.track} ${r.k}|${r.k + 1} at ${r.seam.toFixed(2)} s: lag ${r.lag}, correlation ${r.corr.toFixed(4)} (a sample off ${r.off1.toFixed(4)}, 8 off ${r.off8.toFixed(4)})${r.quiet ? " (quiet)" : ""}, ` +
        `played against one segment ${r.snr.toFixed(1)} dB; largest step at the seam ${r.stepSeam.toFixed(4)} (one segment there ${r.stepRef.toFixed(4)}, around it ${r.stepRest.toFixed(4)})${ok ? "" : "  ✗"}`,
    );
  }
  console.log(`${route}: ${rows.length} seams, ${bad ? `${bad} wrong` : "each heard as one sound"}${b.errors.length ? `; errors: ${b.errors.join(" | ")}` : ""}`);
  return bad > 0 || b.errors.length > 0;
}

/** Three cold presses (the cache cleared), then three minutes of listening while the view pans and zooms, the playhead
 *  is moved (keys, clicks, a drag), it's paused and played, and a stretch loops. What counts: no segment late, nothing
 *  failing, each start's time to sound, the frames while it plays, and how steadily the playhead follows the sound. */
async function play(): Promise<boolean> {
  await b.send("Network.enable");
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(5000);" });
  const ready = "document.querySelector('button.play') && window.transmission && document.querySelectorAll('.arrangement .tl-lane').length > 0";
  const colds: number[] = [];
  for (const t of ["1.1", "33.1", "65.3"]) {
    await b.send("Network.setCacheDisabled", { cacheDisabled: true });
    await b.send("Network.clearBrowserCache");
    await b.go(`${web.url}/${route}?t=${t}`);
    await b.until(ready, 30000);
    await sleep(1000);
    await b.js("document.querySelector('button.play').click()");
    await b.until("window.transmission.engine.heardAfter.length > 0", 10000);
    colds.push(await b.js<number>("window.transmission.engine.heardAfter[0].ms"));
    await sleep(500);
  }
  console.log(`${route}, 3 cold presses (the cache cleared; bars 1, 33, 65): first sound ${colds.map((x) => ms(x)).join(", ")}`);
  await b.send("Network.setCacheDisabled", { cacheDisabled: false });

  // three minutes from bar 1, the page fresh
  await b.go(`${web.url}/${route}`);
  await b.until(ready, 30000);
  await sleep(1500);
  await b.js(`(() => {
    const e = window.transmission.engine, rec = (window.__rec = { frames: [], drift: [], mb: 0 });
    let last = 0, pos = null, starts = 0;
    const f = () => {
      requestAnimationFrame(f);
      const now = performance.now(), p = e.state === "playing" ? e.position() : null;
      if (p != null && pos != null && e.heardAfter.length === starts && p >= pos) {
        rec.frames.push(now - last);
        rec.drift.push(Math.abs((p - pos) * 1000 - (now - last)));
      }
      [last, pos, starts] = [now, p, e.heardAfter.length];
      rec.mb = Math.max(rec.mb, e.decodedBytes / 1e6);
    };
    requestAnimationFrame(f);
  })()`);
  const [x0, y0, w, h] = await b.js<number[]>("(() => { const r = document.querySelector('.arrangement .tl-overlay').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()");
  const key = (k: string, shift = false) => b.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, shiftKey: ${shift}, bubbles: true }))`);
  const mouse = (type: string, x: number, extra: Record<string, unknown> = {}) => b.send("Input.dispatchMouseEvent", { type, x: x0 + x * w, y: y0 + h * 0.3, button: "left", clickCount: 1, ...extra });
  const wheel = async (n: number, deltaY: number, shift: boolean) => {
    for (let i = 0; i < n; i++) {
      await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: x0 + w / 2, y: y0 + h * 0.3, deltaX: 0, deltaY, modifiers: shift ? 8 : 0 });
      await sleep(16);
    }
  };
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const did: Record<string, number> = {};
  const t0 = Date.now();
  await key(" ");
  while (Date.now() - t0 < 180_000) {
    await sleep(2000 + rand() * 1500);
    if ((await b.js("window.transmission.engine.state")) === "idle") {
      await key(" "); // (the song ended: from the top)
      did.again = (did.again ?? 0) + 1;
      continue;
    }
    const act = ["pan", "zoom", "bars", "click", "drag", "pause", "beat", "loop", "pan"][Math.floor(rand() * 9)];
    did[act] = (did[act] ?? 0) + 1;
    if (act === "pan") await wheel(20, rand() < 0.5 ? 120 : -120, true);
    else if (act === "zoom") await wheel(10, rand() < 0.5 ? 100 : -100, false);
    else if (act === "bars") for (let i = 0, n = 1 + Math.floor(rand() * 4); i < n; i++) await key("ArrowRight", true);
    else if (act === "beat") await key("ArrowLeft");
    else if (act === "click") {
      const x = 0.05 + rand() * 0.9;
      await mouse("mousePressed", x);
      await sleep(90);
      await mouse("mouseReleased", x);
    } else if (act === "drag") {
      const x = 0.1 + rand() * 0.6;
      await mouse("mousePressed", x);
      for (let i = 1; i <= 8; i++) {
        await sleep(30);
        await mouse("mouseMoved", x + i * 0.02, { buttons: 1 });
      }
      await mouse("mouseReleased", x + 0.16);
    } else if (act === "pause") {
      await key(" ");
      await sleep(600);
      await key(" ");
    } else if (act === "loop") {
      // two bars about the playhead, looped for a few seconds
      await b.js(`(() => { const { tl } = window.transmission, s = tl.get(); tl.set({ sel: [s.t, s.t + 700] }); })()`);
      await key("l");
      await sleep(5000);
      await key("l");
    }
  }
  await key(" ");
  await sleep(300);
  const r = await b.js<{ late: number; failures: number; started: number; heard: { kind: string; decoded: boolean; ms: number }[]; frames: number[]; drift: number[]; mb: number; segs: number }>(`(() => {
    const e = window.transmission.engine, rec = window.__rec;
    return { late: e.late, failures: e.failures, started: e.started, heard: e.heardAfter, frames: rec.frames, drift: rec.drift, mb: rec.mb,
      segs: performance.getEntriesByType("resource").filter((x) => x.name.includes("/seg/")).length };
  })()`);
  const kinds = (k: string, decoded: boolean) => r.heard.filter((x) => x.kind === k && x.decoded === decoded).map((x) => x.ms);
  const sum = (xs: number[]) => (xs.length ? `${xs.length}, median ${ms(median(xs))}, slowest ${ms(Math.max(...xs))}` : "none");
  console.log(`${route}, 3 minutes of listening (${Object.entries(did).map(([k, n]) => `${n} ${k}`).join(", ")}):`);
  console.log(`  ${r.started} pieces started, ${r.late} late, ${r.failures} segments failed; ${r.segs} segment files fetched; decoded audio held at most ${r.mb.toFixed(0)} MB`);
  console.log(`  sound after a press: warm ${sum(kinds("warm", true))}; after a seek, decoded ${sum(kinds("seek", true))}; fetched first ${sum([...kinds("seek", false), ...kinds("warm", false), ...kinds("cold", false)])}`);
  console.log(`  while playing: ${r.frames.length} frames, median ${ms(median(r.frames))}, p95 ${ms(pct(r.frames, 0.95))}, ${r.frames.filter((x) => x > 1000 / 60 + 4).length} slower than 60 fps; the playhead against the clock, frame to frame: median ${ms(median(r.drift))}, p95 ${ms(pct(r.drift, 0.95))}`);
  const warm = kinds("warm", true), seek = kinds("seek", true);
  const ok = r.late === 0 && r.failures === 0 && Math.max(...colds) < 1000 && (!warm.length || Math.max(...warm) < 100) && (!seek.length || Math.max(...seek) < 150) && !b.errors.length;
  console.log(ok ? "  within phase 3's targets" : `  ✗ outside phase 3's targets${b.errors.length ? `; errors: ${b.errors.join(" | ")}` : ""}`);
  return !ok;
}
