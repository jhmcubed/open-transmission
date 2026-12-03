# open transmission ✼

**A ghillie song's FL Studio project, played in the browser.** The song's arrangement is drawn from its own `.flp`
in time with the music. Every mixer insert can be soloed or muted from the stem FL rendered for it, and opening one
shows its plugin chain, its notes in a piano roll and, for a drum, one hit of it alone. In ghillie's lore it's a
transmission, declassified.

**Being built.** The first transmission is déjà vu, and mud follows. déjà vu plays now at
[open-transmission.pages.dev/deja-vu](https://open-transmission.pages.dev/deja-vu): the release, and every insert's
own stem to solo and mute, in time with its arrangement and its mixer's meters, with any insert opened and its drums'
hits. It will live
at `transmission.ghillie.wiki`, linked from each song's page on [ghillie.wiki](https://ghillie.wiki).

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
  notes and mixer, with no paths and no plugin state) and `manifest.json`. Each stem's waveform is scaled to its own
  loudest point (the scale is in the file), so a quiet one, like déjà vu's outside ambience at −64 dBFS, still shows
  its shape. Given the folder ghillie's drum kit rendered for the project, it adds each drum channel's hit: one take
  of it through its own insert, after its fader, taken only where the kit's channels are the song's by name. Names can
  be changed for the page (the config's `rename`), and a name changed is then checked to be gone from every file, as
  paths from the computer that made it and street addresses are. `npm run transmit -- --config <song.json>` makes
  one, and `npm run upload` puts every one made on the media site.
- **The page** ([`src/views`](src/views)). A transmission opens at its own address, such as `/deja-vu`. Across the
  top is the arrangement: a lane for each playlist track, under a ruler in bars and beats. A pattern clip shows its
  notes small inside it, and an audio clip shows its insert's waveform. Below is the mixer as a tree, each insert
  under the one it sends its sound to. Opening an insert shows its chain, its sends, the channels that play into it,
  and their notes in a piano roll. Where you are is kept in the address (`/deja-vu?t=33.1&z=17-49&i=106` is the
  playhead, the bars in view and the insert opened; `&loop=33-40` loops bars 33 to 40), so any moment can be shared
  as a link. déjà vu has 82 rows and 97 inserts. Its arrangement is drawn 90–217 ms after its address opens, and a
  wheel step takes a median of 0.5 ms to zoom and 0.3 ms to pan, with no frame slower than 60 fps (headless Edge).
- **The sound on one clock** ([`src/audio`](src/audio)). The release plays in segments cut on bar lines, each with a
  quarter second of overlap, scheduled on one Web Audio clock two seconds ahead and fetched fifteen ahead. Each seam
  is a 5 ms crossfade in the middle of the overlap. Where this browser's decoder puts audio early or late is measured
  once from a calibration click, and corrected. Only the audio around the playhead stays decoded. The playhead is
  drawn each frame from the time the speakers are playing (the output's own timestamp), straight into the timeline's
  store, so nothing re-renders while it plays. A seek, a pause or a loop's end fades over 10 ms. A press on the
  playlist holds the playhead silent and plays on from where it's let go. The mixer's meters read each stem's level,
  measured 30 times a second by transmit, at the time being heard. The volume slider's top plays the release exactly
  as released, and the page keeps where you leave it.
  Measured on déjà vu (headless Edge, the built site, the media site): its 13 seams each line up at lag 0, and none
  has a step bigger than the music's own around it. First sound comes 169–475 ms after a cold press (the cache
  cleared), and 70 ms after a warm one or a seek to a decoded place (30 ms of scheduling lead plus the 40 ms of
  output latency the browser reports); 148 ms when the place had to be fetched. Over 3 minutes of listening while
  panning, zooming, seeking, clicking, dragging, pausing and looping: 87 pieces started, 0 late, at most 13 MB of
  decoded audio held, no frame slower than 60 fps, and the playhead within 0.6 ms of the audio clock frame to frame
  (p95).
- **Solo, mute and the stems** ([`src/audio`](src/audio)). The release plays until anything is soloed or muted (S and
  M on an insert's row, or `s` and `m` for the insert opened). Then the sound crossfades over 40 ms, on the audio
  clock, to the stems: every insert's own, cut and scheduled like the release, with a line saying what's heard.
  Soloing a bus solos everything that feeds it, a mute inside it still mutes, and the address keeps them
  (`&solo=12,34&mute=5`). Esc, or clearing every S and M, goes back to the release. The stems are each insert as it
  leaves its own fader, without the buses, the pre-master and the master chain, so at the release's loudness their
  sum peaks far over full scale (déjà vu's at +9.4 dBTP). A lookahead limiter in the page (an AudioWorklet, 5 ms
  ahead, reading peaks between samples 8x) holds it at −1 dBTP, before the volume. The release passes untouched, held
  back the same 5 ms so the two stay lined up. What the limiter takes costs loudness: all of déjà vu's stems together
  play 3.5 LU under the release (−14.1 LUFS to its −10.5). The stems load only once the mixer's been touched. Decoded
  audio is kept to a budget: 256 MB, 128 MB on a phone, or what playing every stem at once needs if that's more (déjà
  vu's busiest moment needs 189 MB). The least needed is let go first. A stem that's soloed but still arriving blinks
  its ✼.
  Measured on déjà vu (headless Edge, the built site, the media site):
  - every stem, decoded and summed as the page plays them, correlates 0.994 with FL's own flat render, peaking at
    lag 0;
  - all 201 of the stems' seams play as one sound: the 117 that aren't silent line up at lag 0 (the hats' Opus
    noise least alike, at 0.71), and no seam steps more than one segment's own sound there;
  - the switch and the solos, rendered offline, click nowhere; the release comes out sample for sample, 5 ms later,
    and the stems peak at −1.0 dB, between samples too (+8.3 dB without the limiter);
  - a solo is heard 45 ms after it's pressed when its stem is decoded, and 155–206 ms when it's fetched first; the
    switch back to the release takes 55 ms;
  - 50 seeks in 10 s with every stem playing stay inside the budget (at most 255 of 256 MB), and leave no source
    playing once paused;
  - the whole song, start to end, fetches 1.6 MB of audio as the release (its 14 segments). As every stem it's
    22.0 MB in 289 fetches: the song has 281 segment files (21.6 MB), and the budget let a few go that came back.
    Decoded audio peaked at 254 MB. Both listens: 0 late, 0 failed.
- **The drum hits** ([`src/views/Insert.tsx`](src/views/Insert.tsx)). An insert opened lists the channels that play
  into it, and a drum channel among them has ▶ hit: one hit of it, alone, as it leaves that insert, played over
  whatever plays, through the stems' limiter at the stems' level. déjà vu has 14, from its kicks to its knock, 72 KB
  in all, fetched only when one's pressed.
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
    npm run perf -- seams|play         its seams, as decoded and played; 3 minutes of listening while moving about
    npm run perf -- solo|storm|ramps   solos timed; a seek storm inside the budget; the switch and the limiter offline
    npm run perf -- sum|listen         every stem summed against FL's flat copy (on the computer that made it); what
                                       a whole listen downloads, as the release and as every stem

## Licence

The code is MIT ([LICENSE](LICENSE)). The transmissions themselves (the songs' audio and stems, their notes and
their arrangements' data) are © Jace Masters, all rights reserved. They're served to the page from their own site,
[open-transmission-media.pages.dev](https://open-transmission-media.pages.dev), and are never in this repository.

The format's event numbers were first worked out by [PyFLP](https://github.com/demberto/PyFLP) (GPL-3.0); none of
its code is used here. FL Studio is Image-Line's, and this project isn't affiliated with Image-Line.
