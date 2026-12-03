// The page's speed in a headless Chrome or Edge, on the built site and a transmission on the media site (déjà vu unless
// another route is named). Phase 2's targets: the song drawn within 1 s of opening its address; pan and zoom at 60 fps
// with every row there; a wheel step's median under 2 ms.
//
//   npm run build  then  npm run perf -- open [route]   4 cold opens: the address to the arrangement drawn
//                         npm run perf -- pan  [route]   a wheel step every frame: frame times, each step's cost
import { fileURLToPath } from "node:url";
import { browser, median, ms, pct, serve, site, sleep } from "./browser.ts";

const [mode = "", route = "deja-vu"] = process.argv.slice(2);
if (!["open", "pan"].includes(mode)) {
  console.log("npm run perf -- open|pan [route]");
  process.exit(1);
}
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
process.exit(0);
