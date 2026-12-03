// The page's speed in a headless Chrome or Edge, on the built site and a transmission on the media site (déjà vu unless
// another route is named). Phase 2's targets: the song drawn within 1 s of opening its address; pan and zoom at 60 fps
// with every row there; a wheel step's median under 2 ms.
//
// Phase 3's: every seam heard as one sound; first sound under 1 s from a cold press and 100 ms warm; a seek heard within
// 150 ms when its segment's decoded; no segment late over minutes of listening with the view moving.
//
// Phase 4's: every stem decoded and summed against FL's flat copy (correlation at least 0.99, its peak at lag 0); a
// solo heard within 50 ms when its stems are decoded and 300 ms when they're fetched first; the switch and the solos
// with no click; the release through untouched, the stems' sum under -1 dBTP; decoded audio never over the budget, a
// seek storm leaving no source playing once it's paused; what a full listen downloads.
//
//   npm run build  then  npm run perf -- open   [route]   4 cold opens: the address to the arrangement drawn
//                         npm run perf -- pan    [route]   a wheel step every frame: frame times, each step's cost
//                         npm run perf -- seams  [route]   every seam of every track, decoded and rendered as it plays
//                         npm run perf -- play   [route]   3 cold presses, then 3 minutes of listening, moving about
//                         npm run perf -- solo   [route]   3 cold solos, then solos, mutes and the switch both ways
//                         npm run perf -- storm  [route]   50 seeks in 10 s with every stem playing, at 256 MB and 128 MB
//                         npm run perf -- sum    [route]   the stems summed against FL's flat copy (on this computer)
//                         npm run perf -- ramps  [route]   the switch and the solos rendered offline; the limiter
//                         npm run perf -- listen [route]   the whole song twice, the release then the stems: downloaded
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { browser, median, ms, pct, serve, site, sleep } from "./browser.ts";
import { resolveConfig } from "./transmit/index.ts";

const MODES = ["open", "pan", "seams", "play", "solo", "storm", "sum", "ramps", "listen"];
const [mode = "", route = "deja-vu"] = process.argv.slice(2);
if (!MODES.includes(mode)) {
  console.log(`npm run perf -- ${MODES.join("|")} [route]`);
  process.exit(1);
}
let failed = false;
// the sum's reference, FL's flat copy, is on this computer only: served to the headless browser from here, never uploaded
const flat = mode === "sum" ? resolveConfig(JSON.parse(readFileSync(new URL(`../out/configs/${route}.json`, import.meta.url), "utf8"))).flat : null;
const built = site(fileURLToPath(new URL("../dist/", import.meta.url)));
const web = await serve((path) => (flat && path === "/__flat.wav" ? readFileSync(flat) : built(path)));
const b = await browser();
const READY = "document.querySelector('button.play') && window.transmission && document.querySelectorAll('.arrangement .tl-lane').length > 0";
const press = (k: string) => b.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true }))`);
/** S or M on an insert's row, pressed as a click would (no pointer comes to the mixer first: nothing's warmed). */
const mixButton = (insert: number, kind: "s" | "m") =>
  b.js(`(() => { const li = [...document.querySelectorAll('.mixer li')].find((l) => l.querySelector('.ins .n').textContent === "${insert}"); li.querySelector('.sm .${kind}').click(); })()`);
/** The stems with sound from the playhead on, for a second or more. */
const stemsHere = () =>
  b.js<number[]>(`(() => {
    const e = window.transmission.engine, p = e.position() ?? 0, at = (t, x) => t.segs.some((s) => s.start <= x && s.end > x);
    return e.tracks.filter((t) => t.insert != null && at(t, p + 0.3) && at(t, p + 1.5)).map((t) => t.insert);
  })()`);
const heard = (kind: string) => b.js<{ kind: string; decoded: boolean; ms: number }[]>(`window.transmission.engine.heardAfter.filter((h) => h.kind === "${kind}")`);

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
  } else if (mode === "solo") {
    failed = await solo();
  } else if (mode === "storm") {
    failed = await storm();
  } else if (mode === "sum") {
    failed = await sum();
  } else if (mode === "ramps") {
    failed = await ramps();
  } else if (mode === "listen") {
    failed = await listen();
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
      e.forget(); // (a track at a time: every one held at once would be most of a gigabyte)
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
        const [played, ref] = await Promise.all([e.render(seam - W, seam + W, { tracks: [ti] }), e.render(seam - W, seam + W, { tracks: [ti], seg: k })]);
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
        const near = (d) => Math.max(at.get(lag - d) ?? -1, at.get(lag + d) ?? -1);
        out.push({ track: t.id, k, seam, quiet: !(energy >= 1e-6), lag, corr, off1: near(1), off8: near(8), snr: 10 * Math.log10(sig / (err || 1e-30)), stepSeam, stepRef, stepRest });
      }
    }
    return out;
  })()`);
  let bad = 0;
  for (const r of rows) {
    // Two files encoded apart aren't the same waveform even lined up: Opus codes a noisy high band (cymbals, hats, the
    // ambience) as shaped noise, so the overlap's correlation tops out between 0.96 and 0.997 for the release and as low
    // as 0.71 for a stem that's mostly hats, and a sample off is only a little lower for the release. What says they line
    // up is where it peaks: at lag 0, searched 64 samples either way. The 0.5 says only that it's the same music
    // (unrelated audio sits near 0); the steps say the crossfade adds no click (under -80 dB counts as none). Near
    // silence (a stem's tail, or nothing at all where its segment carries on) has no lag to find: there, only the steps.
    const ok = (r.quiet || (r.lag === 0 && r.corr >= 0.5)) && r.stepSeam <= 1.1 * Math.max(r.stepRef, r.stepRest) + 1e-4;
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

/** Three cold solos (the cache cleared, the release playing, the mixer never touched: the stem's fetched when its S is
 *  pressed), then on that page, its stems arriving around the playhead: solos and mutes among them, the switch back to
 *  the release and to the stems again. */
async function solo(): Promise<boolean> {
  await b.send("Network.enable");
  const colds: { ms: number; decoded: boolean }[] = [];
  for (const t of ["17.1", "49.1", "81.1"]) {
    await b.send("Network.setCacheDisabled", { cacheDisabled: true });
    await b.send("Network.clearBrowserCache");
    await b.go(`${web.url}/${route}?t=${t}`);
    await b.until(READY, 30000);
    await sleep(800);
    await b.js("document.querySelector('button.play').click()");
    await b.until(`window.transmission.engine.state === "playing"`, 10000);
    await sleep(1500);
    const here = await stemsHere();
    await mixButton(here[0], "s");
    await b.until(`window.transmission.engine.heardAfter.some((h) => h.kind === "switch")`, 10000);
    colds.push((await heard("switch"))[0]);
  }
  console.log(`${route}, 3 solos cold (the cache cleared, the release playing; bars 17, 49, 81): heard after ${colds.map((c) => `${ms(c.ms)}${c.decoded ? " (decoded?)" : ""}`).join(", ")}`);
  await b.send("Network.setCacheDisabled", { cacheDisabled: false });
  // the same page: its stems arrive around the playhead; solos and mutes come and go among them
  await sleep(4000);
  for (let i = 0; i < 12; i++) {
    const here = await stemsHere();
    await mixButton(here[(i * 7) % here.length], i % 3 === 2 ? "m" : "s");
    await sleep(700);
  }
  await press("Escape");
  await sleep(1500);
  const back = (await heard("switch")).at(-1)!;
  await mixButton((await stemsHere())[0], "s");
  await sleep(1500);
  const again = (await heard("switch")).at(-1)!;
  const solos = await heard("solo");
  const r = await b.js<{ late: number; failures: number }>("({ late: window.transmission.engine.late, failures: window.transmission.engine.failures })");
  const dec = solos.filter((x) => x.decoded).map((x) => x.ms), cold = solos.filter((x) => !x.decoded).map((x) => x.ms);
  console.log(`  solos and mutes among the stems: decoded ${dec.length}, median ${ms(median(dec))}, slowest ${ms(Math.max(...dec))}${cold.length ? `; fetched first ${cold.map(ms).join(", ")}` : ""}`);
  console.log(`  the switch to the release ${ms(back.ms)}${back.decoded ? "" : " (fetched first)"}, to the stems again ${ms(again.ms)}${again.decoded ? "" : " (fetched first)"}; ${r.late} late, ${r.failures} failed`);
  const ok = colds.every((c) => c.ms <= 300) && dec.length > 0 && Math.max(...dec) <= 50 && cold.every((x) => x <= 300) && back.ms <= 100 && again.ms <= 300 && r.late === 0 && r.failures === 0 && !b.errors.length;
  console.log(ok ? "  within phase 4's targets" : `  ✗ outside phase 4's targets${b.errors.length ? `; errors: ${b.errors.join(" | ")}` : ""}`);
  return !ok;
}

/** Every stem playing (the Master soloed), then 50 seeks in 10 s, at the desktop's budget and a phone's (or what every
 *  stem needs at once, if that's more): decoded audio never over it, the sound back after the last seek, and once
 *  paused, no source left playing. */
async function storm(): Promise<boolean> {
  let ok = true;
  for (const budget of [256e6, 128e6]) {
    await b.go(`${web.url}/${route}`);
    await b.until(READY, 30000);
    await sleep(800);
    await b.js(`window.transmission.engine.baseBudget = ${budget}`);
    await mixButton(0, "s");
    await b.js("document.querySelector('button.play').click()");
    await b.until(`window.transmission.engine.state === "playing" && window.transmission.engine.heard === "stems"`, 20000);
    await sleep(3000);
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    // 49 anywhere, the last a third of the way in (so the song's still playing to be paused)
    for (let i = 0; i < 50; i++) {
      await b.js(`window.transmission.tl.seek(${i < 49 ? rand() : 0.33} * window.transmission.tl.length * 0.95)`);
      await sleep(200);
    }
    await b.until(`window.transmission.engine.state === "playing"`, 10000).catch(() => {});
    await sleep(2000);
    const playing = await b.js<boolean>(`window.transmission.engine.state === "playing"`);
    if (playing) await press(" ");
    await sleep(800);
    const r = await b.js<{ peak: number; now: number; sources: number; failures: number; budget: number }>(`(() => { const e = window.transmission.engine; return { peak: e.peakBytes, now: e.decodedBytes, sources: e.sources, failures: e.failures, budget: e.budget }; })()`);
    const good = r.budget >= budget && r.peak <= r.budget && playing && r.sources === 0 && r.failures === 0;
    ok &&= good;
    const kept = r.budget > budget ? ` (every stem at once needs more here: ${(r.budget / 1e6).toFixed(0)} MB)` : "";
    console.log(`${route}, every stem playing, 50 seeks in 10 s at a ${budget / 1e6} MB budget${kept}: decoded audio at most ${(r.peak / 1e6).toFixed(0)} MB (${(r.now / 1e6).toFixed(0)} MB once paused); ${playing ? "playing after the last" : "✗ not playing after the last"}; ${r.sources} sources left once paused; ${r.failures} failed${good ? "" : "  ✗"}`);
  }
  if (b.errors.length) console.log(`  errors: ${b.errors.join(" | ")}`);
  return !ok || b.errors.length > 0;
}

/** Every stem, decoded as the page decodes them and summed as it sums them (offline, without the limiter, ten seconds
 *  at a time), against FL's flat copy decoded by the same browser: the song, lined up to the sample. */
async function sum(): Promise<boolean> {
  await b.go(`${web.url}/${route}`);
  await b.until(READY, 30000);
  const r = await b.js<{ corr: number; lag: number; atLag: number; worst: { from: number; corr: number }; seconds: number; rate: number }>(`(async () => {
    const e = window.transmission.engine, stems = e.tracks.map((_, i) => i).filter((i) => i > 0);
    const rate = (await e.render(0, 0.05, { tracks: [] })).sampleRate;
    const flat = await new OfflineAudioContext(2, 1, rate).decodeAudioData(await (await fetch("/__flat.wav")).arrayBuffer());
    const L = 64, ab = new Float64Array(2 * L + 1), STEP = 10, chunks = [];
    let aa = 0, bb = 0;
    for (let from = 0; from < e.length - 0.01; from += STEP) {
      const to = Math.min(e.length, from + STEP), a0 = Math.max(0, from - 0.1), a1 = Math.min(e.length, to + 0.1);
      const y = await e.render(a0, a1, { tracks: stems });
      const skip = Math.round((from - a0) * rate), n = Math.min(Math.round((to - from) * rate), flat.length - Math.round(from * rate) - L), base = Math.round(from * rate);
      let cab = 0, caa = 0, cbb = 0;
      for (let c = 0; c < 2; c++) {
        const s = y.getChannelData(c), f = flat.getChannelData(Math.min(c, flat.numberOfChannels - 1));
        for (let i = 0; i < n; i++) {
          const u = s[skip + i], j = base + i, v = f[j];
          for (let l = -L; l <= L; l++) ab[l + L] += u * (f[j + l] || 0);
          caa += u * u; cbb += v * v; cab += u * v;
        }
      }
      aa += caa; bb += cbb;
      chunks.push({ from, corr: cab / Math.sqrt(caa * cbb || 1) });
      e.forget();
    }
    let lag = 0;
    for (let l = -L; l <= L; l++) if (ab[l + L] > ab[lag + L]) lag = l;
    const worst = chunks.filter((c) => c.corr === c.corr).sort((a, b) => a.corr - b.corr)[0];
    return { corr: ab[L] / Math.sqrt(aa * bb), lag, atLag: ab[lag + L] / Math.sqrt(aa * bb), worst, seconds: e.length, rate };
  })()`);
  const ok = r.lag === 0 && r.corr >= 0.99 && !b.errors.length;
  console.log(`${route}: every stem summed as the page plays them (${r.seconds.toFixed(1)} s at ${r.rate} Hz) against FL's flat copy: correlation ${r.corr.toFixed(5)} at lag 0, its peak at lag ${r.lag}${r.lag ? ` (${r.atLag.toFixed(5)})` : ""}; the least alike ten seconds, from ${r.worst.from} s: ${r.worst.corr.toFixed(4)}${ok ? "" : "  ✗"}`);
  if (b.errors.length) console.log(`  errors: ${b.errors.join(" | ")}`);
  return !ok;
}

/** Offline, through the limiter: the release to a stem, a second soloed, the first muted, back to the release, every
 *  stem, each change's largest step against the two mixes it goes between and the music's own (no click); the release
 *  through untouched, only later by the lookahead; the stems' sum under -1 dBTP, and how loud against the release. */
async function ramps(): Promise<boolean> {
  await b.go(`${web.url}/${route}`);
  await b.until(READY, 30000);
  const r = await b.js<{ changes: { at: number; what: string; step: number; ref: number }[]; rest: number; untouched: number; latency: number; peak: number; mid: number; unlimited: number; stemsDb: number; releaseDb: number; from: number }>(`(async () => {
    const e = window.transmission.engine, stems = e.tracks.map((_, i) => i).filter((i) => i > 0);
    // four seconds where the stems are busy
    let from = 0, most = -1;
    for (let t = 10; t < e.length - 10; t += 2) {
      const n = e.tracks.filter((x) => x.insert != null && x.segs.some((s) => s.start <= t && s.end >= t + 4)).length;
      if (n > most) [most, from] = [n, t];
    }
    const to = from + 4;
    const busy = e.tracks.filter((x) => x.insert != null && x.segs.some((s) => s.start <= from && s.end >= to)).map((x) => x.insert);
    const [A, B] = busy, all = new Set(e.tracks.filter((x) => x.insert != null).map((x) => x.insert));
    const changes = [
      { at: from + 0.6, sounding: new Set([A]), what: "the release → a stem" },
      { at: from + 1.2, sounding: new Set([A, B]), what: "a second soloed" },
      { at: from + 1.8, sounding: new Set([B]), what: "the first muted" },
      { at: from + 2.4, sounding: null, what: "→ the release" },
      { at: from + 3.0, sounding: all, what: "→ every stem" },
    ];
    const tracksOf = (m) => (m ? e.tracks.map((x, i) => (x.insert != null && m.has(x.insert) ? i : -1)).filter((i) => i >= 0) : [0]);
    const y = await e.render(from, to, { changes, limit: true });
    const rate = y.sampleRate;
    const step = (buf, a, b) => { let m = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = Math.max(0, a); i < Math.min(b, d.length - 1); i++) m = Math.max(m, Math.abs(d[i + 1] - d[i])); } return m; };
    const win = (at) => [Math.round((at - from - 0.005) * rate), Math.round((at - from + 0.04 + 0.015) * rate)];
    const out = [];
    let before = null;
    for (const c of changes) {
      const [a, b] = win(c.at);
      const [x, z] = await Promise.all([e.render(from, to, { tracks: tracksOf(before), limit: true }), e.render(from, to, { tracks: tracksOf(c.sounding), limit: true })]);
      out.push({ at: c.at - from, what: c.what, step: step(y, a, b), ref: Math.max(step(x, a, b), step(z, a, b)) });
      before = c.sounding;
    }
    // the music's own steps, away from every change
    let rest = 0;
    const edges = [Math.round(0.05 * rate), ...changes.flatMap((c) => win(c.at)), y.length - Math.round(0.05 * rate)];
    for (let i = 0; i < edges.length; i += 2) rest = Math.max(rest, step(y, edges[i], edges[i + 1]));
    // the release through the limiter's path against the release alone: the same, only later by the lookahead
    const [rel, raw] = await Promise.all([e.render(from, to, { tracks: [0], limit: true }), e.render(from, to, { tracks: [0] })]);
    const latency = Math.round(rate * e.pathDelay);
    let untouched = 0;
    for (let c = 0; c < 2; c++) { const p = rel.getChannelData(c), q = raw.getChannelData(c); for (let i = 0; i + latency < p.length; i++) untouched = Math.max(untouched, Math.abs(p[i + latency] - q[i])); }
    // every stem through the limiter: its peak, between samples too; its loudness against the release's
    const [lim, unl] = await Promise.all([e.render(from, to, { tracks: stems, limit: true }), e.render(from, to, { tracks: stems })]);
    // (between samples: interpolated 4x, 64 taps long, finer than the limiter's own)
    const k = (x) => (x === 0 ? 1 : ((Math.sin(Math.PI * x) / (Math.PI * x)) * Math.sin((Math.PI * x) / 32)) / ((Math.PI * x) / 32));
    const taps = [0.25, 0.5, 0.75].map((f) => Array.from({ length: 64 }, (_, j) => k(f - (j - 31))));
    let peak = 0, mid = 0, unlimited = 0, s2 = 0, r2 = 0;
    for (let c = 0; c < 2; c++) {
      const d = lim.getChannelData(c), u = unl.getChannelData(c), q = raw.getChannelData(c);
      for (let i = 31; i + 33 < d.length; i++) {
        peak = Math.max(peak, Math.abs(d[i]));
        for (const t of taps) { let v = 0; for (let j = 0; j < 64; j++) v += d[i - 31 + j] * t[j]; mid = Math.max(mid, Math.abs(v)); }
        unlimited = Math.max(unlimited, Math.abs(u[i]));
        s2 += d[i] * d[i]; r2 += q[i] * q[i];
      }
    }
    const db = (x) => 20 * Math.log10(x);
    e.forget();
    return { changes: out, rest, untouched, latency, peak: db(peak), mid: db(mid), unlimited: db(unlimited), stemsDb: 10 * Math.log10(s2 / lim.length / 2), releaseDb: 10 * Math.log10(r2 / raw.length / 2), from };
  })()`);
  let ok = !b.errors.length;
  console.log(`${route}, four seconds from ${r.from} s rendered through the limiter:`);
  for (const c of r.changes) {
    const good = c.step <= 1.1 * Math.max(c.ref, r.rest);
    ok &&= good;
    console.log(`  at ${c.at.toFixed(1)} s, ${c.what}: largest step ${c.step.toFixed(4)} (the two mixes there ${c.ref.toFixed(4)}, the music elsewhere ${r.rest.toFixed(4)})${good ? "" : "  ✗"}`);
  }
  const untouched = r.untouched < 1e-5;
  const under = r.peak <= -1 + 0.01 && r.mid <= -1 + 0.1;
  ok &&= untouched && under;
  console.log(`  the release through the stems' path: ${untouched ? "untouched" : "✗ changed"} (at most ${r.untouched.toExponential(1)} off), ${r.latency} samples later`);
  console.log(`  every stem through the limiter: peak ${r.peak.toFixed(2)} dBFS, between samples ${r.mid.toFixed(2)} dB (${r.unlimited.toFixed(1)} dBFS without it)${under ? "" : "  ✗"}; ${(r.stemsDb - r.releaseDb).toFixed(1)} dB against the release here (RMS ${r.stemsDb.toFixed(1)} and ${r.releaseDb.toFixed(1)})`);
  if (b.errors.length) console.log(`  errors: ${b.errors.join(" | ")}`);
  return !ok;
}

/** The whole song, the cache cleared, as the release and then as every stem (the Master soloed): what it downloads,
 *  nothing late, and the decoded audio held. */
async function listen(): Promise<boolean> {
  await b.send("Network.enable");
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(5000);" });
  let ok = true;
  for (const stems of [false, true]) {
    await b.send("Network.setCacheDisabled", { cacheDisabled: true });
    await b.send("Network.clearBrowserCache");
    await b.go(`${web.url}/${route}`);
    await b.until(READY, 30000);
    await sleep(1500);
    if (stems) await mixButton(0, "s");
    await b.js("document.querySelector('button.play').click()");
    await b.until(`window.transmission.engine.state === "playing"`, 20000);
    await b.until(`window.transmission.engine.ended`, 200000);
    // (the media site sends no Timing-Allow-Origin, so resource timing has no sizes: the engine counts what it fetched)
    const r = await b.js<{ fetched: number; segs: number; late: number; failures: number; peak: number }>(`(() => {
      const e = window.transmission.engine, res = performance.getEntriesByType("resource").filter((x) => x.name.includes("/${route}/"));
      return { fetched: e.fetchedBytes, segs: res.filter((x) => x.name.includes("/seg/")).length, late: e.late, failures: e.failures, peak: e.peakBytes };
    })()`);
    const good = r.late === 0 && r.failures === 0;
    ok &&= good;
    console.log(`${route}, the whole song as ${stems ? "every stem (the release kept ready under them)" : "the release"}: ${(r.fetched / 1e6).toFixed(1)} MB of audio fetched (${r.segs} segment files), ${r.late} late, ${r.failures} failed, decoded audio at most ${(r.peak / 1e6).toFixed(0)} MB${good ? "" : "  ✗"}`);
  }
  if (b.errors.length) console.log(`  errors: ${b.errors.join(" | ")}`);
  return !ok || b.errors.length > 0;
}
