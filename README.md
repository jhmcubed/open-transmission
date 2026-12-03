# open transmission ✼

**A ghillie song's FL Studio project, played in the browser.** The song's arrangement is drawn from its own `.flp`
in time with the music. Every mixer insert can be soloed or muted from the stem FL rendered for it, and opening one
shows its plugin chain, its notes in a piano roll and its drum hit. In ghillie's lore it's a transmission,
declassified.

**Being built.** The first transmission is déjà vu, and mud follows. déjà vu opens now, silent, at
[open-transmission.pages.dev/deja-vu](https://open-transmission.pages.dev/deja-vu): its arrangement, its mixer, and
any insert opened. The sound comes next. It will live at `transmission.ghillie.wiki`, linked from each song's page
on [ghillie.wiki](https://ghillie.wiki).

## How it's built

- **The decoder** ([`src/flp`](src/flp)). An `.flp` is FL Studio's own binary format, undocumented, and it changes
  between versions. The reader here is a TypeScript port of the one ghillie's tools use, and it reads all 5,395 of the
  projects on ghillie's computer the same way, across FL 20, 24 and 2026. It reads channels, patterns and notes, the
  playlist's clips (whose size changed in FL 21 and again in FL 2026), track names and colours, and the mixer
  (inserts, effect slots, routing and send levels). It has no dependencies, so it runs in Node and in a browser worker.
- **Making a transmission** ([`tools/transmit`](tools/transmit)). From a song's project, the stems FL rendered for it
  and its release, transmit makes the files the page plays. It checks each step before the next: the stems against
  the project's inserts, their sum against FL's own render, and the release lined up within 10 ms. Then it sets fair
  levels, cuts every track into segments on bar lines and encodes them, and writes `song.json` (the arrangement,
  notes and mixer, with no paths and no plugin state) and `manifest.json`. Every file it writes is checked for paths
  from the computer that made it, and for street addresses. `npm run transmit -- --config <song.json>` makes one, and
  `npm run upload` puts every one made on the media site.
- **The page** ([`src/views`](src/views)). A transmission opens at its own address, such as `/deja-vu`. Across the
  top is the arrangement: a lane for each playlist track, under a ruler in bars and beats. A pattern clip shows its
  notes small inside it, and an audio clip shows its insert's waveform. Below is the mixer as a tree, each insert
  under the one it sends its sound to. Opening an insert shows its chain, its sends, the channels that play into it,
  and their notes in a piano roll. Where you are is kept in the address (`/deja-vu?t=33.1&z=17-49&i=106` is the
  playhead, the bars in view and the insert opened), so any moment can be shared as a link. déjà vu has 82 rows and
  97 inserts. Its arrangement is drawn 90–217 ms after its address opens, and a wheel step takes a median of 0.5 ms
  to zoom and 0.3 ms to pan, with no frame slower than 60 fps (headless Edge).
- **Many tracks on one clock.** Every stem and the release will be scheduled on one Web Audio clock, in short segments
  cut on bar lines, so they stay sample-aligned. Only the audio around the playhead will be decoded, inside a memory
  budget. The playhead will be read from the audio's own output time.
- **The timeline** is already its own package: [`jhmcubed/timeline`](https://github.com/jhmcubed/timeline), the
  engine that came out of [Debrief](https://github.com/jhmcubed/debrief), so both use one. It's one store for the
  playhead and the view, canvas lanes, zoom, pan and keys. Moving the playhead redraws one overlay canvas, with no React render.
- **The stack:** React 19, TypeScript (strict), Vite, Vitest and Testing Library. GitHub Actions checks every push,
  and Cloudflare Pages deploys `main`.

## Running it

    npm install
    npm run dev
    npm test
    npm run build && npm run smoke     the built site against a made-up transmission, in headless Chrome or Edge
    npm run perf -- open|pan           opening déjà vu, and zooming and panning it

## Licence

The code is MIT ([LICENSE](LICENSE)). The transmissions themselves (the songs' audio and stems, their notes and
their arrangements' data) are © Jace Masters, all rights reserved. They're served to the page from their own site,
[open-transmission-media.pages.dev](https://open-transmission-media.pages.dev), and are never in this repository.

The format's event numbers were first worked out by [PyFLP](https://github.com/demberto/PyFLP) (GPL-3.0); none of
its code is used here. FL Studio is Image-Line's, and this project isn't affiliated with Image-Line.
