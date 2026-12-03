# open transmission ✼

**A ghillie song's FL Studio project, played in the browser.** The song's arrangement is drawn from its own `.flp`
in time with the music. Every mixer insert can be soloed or muted from the stem FL rendered for it, and opening one
shows its plugin chain, its notes in a piano roll and its drum hit. In ghillie's lore it's a transmission,
declassified.

**Being built.** The first transmission is déjà vu, and mud follows. It will live at `transmission.ghillie.wiki`,
linked from each song's page on [ghillie.wiki](https://ghillie.wiki).

## How it will be built

- **The decoder.** An `.flp` is FL Studio's own binary format, undocumented, and it changes between versions. The
  reader here will be a TypeScript port of the one ghillie's tools have used on 302 real projects, across FL 20, 24 and
  2026. It will read channels, patterns and notes, the playlist's clips (whose size changed in FL 21 and again in FL
  2026), and the mixer (inserts, effect slots, routing and send levels). It will run in Node, to make a transmission,
  and in a browser worker.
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

## Licence

The code is MIT ([LICENSE](LICENSE)). The transmissions themselves (the songs' audio and stems, their notes and
their arrangements' data) are © Jace Masters, all rights reserved. They're served to the page from their own site and
are never in this repository.

The format's event numbers were first worked out by [PyFLP](https://github.com/demberto/PyFLP) (GPL-3.0); none of
its code is used here. FL Studio is Image-Line's, and this project isn't affiliated with Image-Line.
