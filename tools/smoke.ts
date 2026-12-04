// The built site against the made-up transmission, in a headless Chrome or Edge: the page served as Pages serves it,
// the media from a server of its own (as the media site is), and the page told where with ?media=. CI runs it after
// the build.
//
//   npm run build  then  npm run smoke
import { fileURLToPath } from "node:url";
import { browser, serve, site, sleep } from "./browser.ts";
import { madeUpFiles, ROUTE } from "../tests/fixture.ts";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const files = madeUpFiles();
const prefix = `/${ROUTE}/`;
const media = await serve((p) => (p.startsWith(prefix) ? (files.get(p.slice(prefix.length)) ?? null) : null), { "access-control-allow-origin": "*" });
const web = await serve(site(DIST));
const b = await browser();
const failed: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed.push(what);
};

try {
  const m = `media=${encodeURIComponent(media.url)}`;
  await b.go(`${web.url}/${ROUTE}?t=3.2&z=2-5&i=4&${m}`);
  await b.until("document.querySelectorAll('.arrangement .tl-lane').length > 0");
  check(await b.js(`document.title === "a made-up song ✼ open transmission"`), "opens the transmission at its address");
  check((await b.js<number>("document.querySelectorAll('.arrangement .tl-lane').length")) === 6, "a lane for each of the playlist's 6 tracks");
  check((await b.js<string>("[...document.querySelectorAll('.mixer li')].map((e) => e.dataset.index).join()")) === "0,1,2,3,4,5", "the mixer as FL's strips, in its order");
  check(await b.js(`!!document.querySelector('[aria-label="insert 4: bass"]')`), "the insert in the address opened");
  check((await b.js<number>("document.querySelectorAll('.roll .tl-lane').length")) === 1, "its piano roll");
  // bar 3.2: the bass level clip a beat into its fall from 0.8 to 0.4, so the bass's fader at 0.7 x 125% = 87.5%
  check(
    await b.js(`(() => {
      const cap = document.querySelector('.mixer li[data-index="4"] .fader > i'), v = document.querySelector('.insert [data-auto="volume:4"]');
      return Math.abs(parseFloat(cap.style.bottom) - 70) < 0.01 && v.textContent.startsWith("88%");
    })()`),
    "the automation: the bass's fader where its clip has it, and its value on the insert's panel",
  );
  check(
    await b.js(`(() => {
      const rows = [...document.querySelectorAll('.rack li')].map((li) => li.textContent).join(), cv = document.querySelector('.rack canvas');
      const px = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
      return rows === "2kick,3snare,4bass" && cv.width > 0 && px.some((x, k) => k % 4 === 3 && x > 0);
    })()`),
    "the channel rack: its channels, the bar playing drawn",
  );
  check(
    await b.js(`(async () => {
      const h = document.querySelector('.pane-bar .rows'), lane = () => document.querySelector('.arrangement .tl-lane').getBoundingClientRect().height;
      const before = lane();
      h.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      const taller = lane();
      h.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      return before === 30 && taller === 42 && lane() === 30 && localStorage.getItem("open-transmission.rows") === "30";
    })()`),
    "the playlist's track height, from its handle, kept",
  );
  check((await b.js<string>("document.querySelector('.where span').textContent")).startsWith("bar 3.2.00 ✼"), "the playhead where the address put it");
  await b.until(`performance.getEntriesByType("resource").some((e) => e.name.endsWith("/peaks/5.bin"))`).catch(() => {});
  check(media.asked.includes(`${prefix}peaks/5.bin`), "an audio clip's waveform fetched when it's drawn");
  check(
    await b.js(`(() => {
      const a = document.querySelector('.arrangement'), r = a.getBoundingClientRect();
      a.scrollTop = 1e6;
      const most = Math.max(a.scrollHeight, a.clientHeight), wide = a.scrollWidth;
      a.querySelector('.tl-overlay').dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + r.width / 2, clientY: r.bottom - 12, bubbles: true }));
      const tip = a.querySelector('.tl-tip'), t = tip.getBoundingClientRect();
      return !tip.hidden && a.scrollHeight <= most && a.scrollWidth === wide && t.bottom <= r.bottom;
    })()`),
    "the readout under the pointer stays inside the playlist: it never stretches the scroll",
  );
  await b.js(`[...document.querySelectorAll('.mixer .ins')].find((e) => e.textContent.startsWith('2 kick')).click()`);
  await b.until(`location.search.includes("i=2")`, 3000).catch(() => {});
  check(await b.js(`location.search.includes("i=2") && location.search.includes("t=3.2") && !!document.querySelector('[aria-label="insert 2: kick"]')`), "opening another insert, kept in the address");
  await b.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  check(await b.js(`!document.querySelector('.insert[aria-label]')`), "Esc closes it");
  // play: the made-up song has no sound of its own, so the engine plays silence on its audio clock
  await b.js(`document.querySelector('button.play').click()`);
  await b.until(`window.transmission.engine.state === "playing"`, 5000).catch(() => {});
  const t0 = await b.js<number>("window.transmission.tl.get().t");
  await sleep(600);
  check(await b.js(`window.transmission.tl.get().t > ${t0} + 100 && document.querySelector('button.play').getAttribute('aria-label') === "pause"`), "plays: the playhead follows the audio clock");
  check(await b.js(`window.transmission.engine.clickHeard && Math.abs(window.transmission.engine.offset) < 0.0002`), "the calibration click heard where it was put");
  check(
    await b.js(`(() => {
      const r = document.querySelector('.volume input'), e = window.transmission.engine, top = r.value === "0" && e.volume === 1;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(r, "-12");
      r.dispatchEvent(new Event("input", { bubbles: true }));
      return top && Math.abs(e.volume - 10 ** (-12 / 20)) < 1e-9 && localStorage.getItem("open-transmission.volume") === "-12";
    })()`),
    "the volume: the release as released at the top, turned down, kept",
  );
  check(await b.js(`[...document.querySelectorAll('.mixer [data-meter]')].some((m) => /scaleY\\(0\\.[1-9]/.test(m.style.transform))`), "the meters move");
  check(
    await b.js(`(() => {
      const t = window.transmission.engine.scopes(), c = [...document.querySelectorAll('.scope canvas')];
      return !!t && t.left.fftSize === 2048 && t.mono.fftSize === 8192 && c.length === 6 && c.every((x) => x.width > 50 && x.height > 50);
    })()`),
    "the scopes listening to what's heard, drawn at their size",
  );
  // solo the drums bus: the stems play (through the limiter's worklet), and a line says so
  await b.js(`document.querySelector('[aria-label="solo drums"]').click()`);
  await b.until(`window.transmission.engine.heard === "stems"`, 5000).catch(() => {});
  check(await b.js(`window.transmission.engine.heard === "stems" && document.querySelector('.heard').textContent.startsWith("the stems: soloed drums")`), "S on a bus: the stems, and a line saying what's heard");
  check(await b.js(`window.transmission.engine.worklet && window.transmission.engine.pathDelay > 0.004 && window.transmission.engine.pathDelay < 0.006`), "the stems' limiter running in its worklet");
  check(await b.js(`[...document.querySelectorAll('.mixer li')].map((l) => l.classList.contains("quiet")).join() === "false,false,false,false,true,true"`), "what isn't soloed goes quiet in the mixer");
  await b.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: " " }))`);
  check(await b.js(`window.transmission.engine.state === "idle" && document.querySelector('button.play').getAttribute('aria-label') === "play"`), "space pauses it");
  await b.until(`location.search.includes("solo=1")`, 3000).catch(() => {});
  check(await b.js(`location.search.includes("solo=1")`), "the solo kept in the address");
  await b.js(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  await b.until(`!location.search.includes("solo=")`, 3000).catch(() => {});
  check(await b.js(`window.transmission.engine.heard === "release" && document.querySelector('.heard').textContent.startsWith("the release, as released") && !location.search.includes("solo=")`), "Esc: the release again");
  // the bass's fader pulled down from the keys and its knob turned: the stems, the bass's quieter and to the left
  await b.js(`(() => { const f = document.querySelector('[aria-label="bass\\'s fader"]'); f.focus(); for (let k = 0; k < 2; k++) f.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true })); })()`);
  await b.js(`(() => { const k = document.querySelector('[aria-label="bass\\'s pan"]'); k.focus(); k.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true })); })()`);
  await b.until(`window.transmission.engine.heard === "stems" && location.search.includes("fader=4:")`, 5000).catch(() => {});
  const moved = `(() => {
    const e = window.transmission.engine, t = e.tracks.findIndex((x) => x.insert === 4), g = e.graph;
    return [e.heard, +g.levels[t].toFixed(3), g.levels[t + 1], +g.pan[t].pan.value.toFixed(3), /fader=4:[\\d.]+/.exec(location.search)?.[0], /pan=4:-?\\d+/.exec(location.search)?.[0]].join(" ");
  })()`;
  const got = await b.js<string>(moved);
  check(/^stems 0\.\d+ 1 -0\.1 fader=4:\d+(\.\d)? pan=4:-10$/.test(got), `a fader and a knob moved: the stems, that stem's gain and pan, kept in the address (${got})`);
  await b.js(`document.activeElement.blur(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  await b.until(`window.transmission.engine.heard === "release"`, 3000).catch(() => {});
  // a drum channel's hit, from the insert it plays into
  await b.js(`[...document.querySelectorAll('.mixer .ins')].find((e) => e.textContent.startsWith('2 kick')).click()`);
  await b.until(`!!document.querySelector('[aria-label="play kick\\'s hit"]')`, 3000).catch(() => {});
  await b.js(`document.querySelector('[aria-label="play kick\\'s hit"]').click()`);
  await b.until(`window.transmission.engine.hitsPlayed === 1`, 5000).catch(() => {});
  check(await b.js(`window.transmission.engine.hitsPlayed === 1`) && media.asked.includes(`${prefix}hit/kick.webm`), "a drum channel's hit plays from its insert");
  check(b.errors.length === 0, `nothing thrown or logged as an error${b.errors.length ? `: ${b.errors.join(" | ")}` : ""}`);

  await b.go(`${web.url}/${ROUTE}/?${m}`);
  await b.until("document.querySelectorAll('.arrangement .tl-lane').length > 0", 10000).catch(() => {});
  check(await b.js(`document.title === "a made-up song ✼ open transmission"`), "a trailing slash, its assets still found");
  await b.go(`${web.url}/`);
  check(await b.js(`document.querySelector('a[href="/deja-vu"]')?.textContent === "déjà vu"`), "the index lists the transmissions");
  await b.go(`${web.url}/nope?${m}`);
  await b.until(`document.body.textContent.includes("no transmission called nope.")`, 5000).catch(() => {});
  check(await b.js(`document.body.textContent.includes("no transmission called nope.")`), "says when there's no such transmission");
} catch (e) {
  check(false, String(e));
} finally {
  b.close();
  web.close();
  media.close();
}
console.log(failed.length ? `\n${failed.length} failed` : "\nall good");
process.exit(failed.length ? 1 : 0);
