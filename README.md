# open transmission ✼

**A ghillie song's FL Studio project, played in the browser.**

**[▶ Open it live: transmission.ghillie.wiki/deja-vu](https://transmission.ghillie.wiki/deja-vu)** · React 19 · TypeScript · Web Audio and AudioWorklet · canvas · 134 tests (Vitest, Testing Library) · CI tests the built site in headless Chrome before it deploys to Cloudflare Pages

![open transmission playing déjà vu from bar 33, laid out as FL Studio is: the playhead crosses the playlist's tracks of clips, with notes and waveforms inside them; insert 80, the kick, is opened, its clips lit, its chain of ten plugins on the left and its notes in the piano roll; the scopes and the mixer's meters move with the music](docs/open-transmission.webp)

Readers for FL Studio's `.flp` files already exist, for browsers and Node: dawparse, @xiaoxianthis/jsflp, ts-flp and
FLTools among them. None of them plays one. Open transmission opens a released song's own project and plays the song
through it. The arrangement is drawn from the `.flp` in time with the release. Every mixer insert can be soloed,
muted, turned up or down and panned, from the stem FL rendered for it, and opening one shows its plugin chain, its notes in a piano roll and, for a
drum, one hit of it alone. The reader is ghillie's own, written for his projects and checked against every one of
them. In ghillie's lore it's a transmission, declassified.

Try it with
[the kick opened](https://transmission.ghillie.wiki/deja-vu?t=33.1&i=80),
[the drums alone](https://transmission.ghillie.wiki/deja-vu?t=33.1&solo=114),
[the vocals alone](https://transmission.ghillie.wiki/deja-vu?t=33.1&solo=78),
[everything but the drums](https://transmission.ghillie.wiki/deja-vu?t=33.1&mute=114) or
[bars 33 to 40 on a loop](https://transmission.ghillie.wiki/deja-vu?t=33.1&loop=33-40).

**Status:** two transmissions so far, [déjà vu](https://transmission.ghillie.wiki/deja-vu) and [mud](https://transmission.ghillie.wiki/mud), both on [the front page](https://transmission.ghillie.wiki). It's tested in Edge and Chrome (the codec's seams in
Firefox too); Safari and iOS haven't been tried yet.

## What it shows

- **Laid out as FL is,** after ghillie's own FL layout: on a computer the page is one window of FL's windows, each
  under a title bar: the playlist filling what the header and the mixer leave, the piano roll when an insert with
  notes is open, and the mixer docked at the foot (drag its title bar to make it taller or shorter; the page keeps the
  height). F5, F6, F7 and F9, or the buttons by the volume, show and hide the playlist, the channel rack, the piano
  roll and the mixer, as in FL, and the page remembers which are hidden. On a phone it's a page that scrolls: the playlist, the mixer's
  strips to swipe through, the insert opened under them.
- **The arrangement,** across the top: FL's playlist as it's saved, a lane for each track under a ruler in bars and
  beats, and FL's scroll bar over it (drag it to move along, drag its ends to zoom, double-click for the whole song).
  A pattern clip shows its notes small inside it, an audio clip its insert's waveform and an automation clip its
  curve. FL's handle at the playlist's top right makes every track taller or shorter (drag it up and down; the page
  keeps the height; under 22 px the clips go without names, as in FL). The playhead follows the sound, and its counter keeps one width as it counts. Click a clip's name to open the
  insert its sound goes through: that insert's clips stay lit and the rest go faint, and the playlist's title bar
  says what's lit. Its ×, the name or the strip clicked again, or Esc closes it and lights every clip again.
  Double-click a clip to loop its bars (again to stop).
- **The automation, moving:** whatever ghillie's automation clips move, they move here as the song plays: a fader, a
  pan knob, and on the insert opened, a list of everything automated on it (a slot's mix, a send, a plugin's
  parameter) with its value as it plays. FL's rule holds: the last clip to start is in charge, it holds its last value
  after it ends, and before any clip the value saved in the project stands. It's only to watch: the stems were
  rendered with their automation, so the sound already has it, and a fader the listener moves stays where they put it.
  The curves' bends are matched by eye to FL's, not decoded.
- **The channel rack,** under the playlist (F6): every channel that plays notes, in FL's order, with its light, the
  insert it plays into and its name, and beside it the bar under the playhead as FL's step buttons, or as FL's little
  piano roll for a channel with a melody or long notes. The step playing is outlined as the song moves. Click a
  channel to open its insert. Its title folds it away to the title bar and back (kept). (On a phone it starts hidden.)
- **The scopes,** down the right beside the playlist, as ghillie keeps three Wave Candys on his master: a
  vectorscope (the stereo picture: mono straight up, each side alone at 45°), a spectrogram (the last few seconds of
  frequencies, each C labelled as FL names them, on a log scale so the sub and the bass have room) and an
  oscilloscope (the wave, held still on a rising zero crossing). They read what's heard, the release or the stems as
  soloed, muted and moved, before the listener's volume, as Wave Candy in the master's slots does. Drawn only while it
  plays; the scopes button hides them (on a phone they start hidden, a row of three under the playlist).
- **The mouse, as FL's:** the wheel scrolls the tracks up and down, ctrl-wheel (or a trackpad's pinch) zooms around
  the pointer, shift-wheel moves along the song, and the middle button drags the playlist both ways. On a phone, a
  swipe up or down scrolls the tracks.
- **The mixer,** as FL's compact mixer draws it: a narrow strip for every insert side by side in FL's order, the
  Master first, each tinted its colour with its number on top and its name written upward, a meter that moves with
  the music (drawn every frame the screen draws, between the 30 levels a second transmit measured, and falling
  steadily as FL's do), its pan knob and fader, a round switch that mutes (ctrl-click or right-click: solo, as in FL) and S to
  solo. Solo and mute follow every route an insert sends on, as FL's do: soloing a bus plays everything that reaches
  it by any route, and muting one silences what can only reach the Master through it. A send (a reverb's bus, or a
  parallel chain: everything sent to it also reaches the Master another way, and mostly louder) adds nothing the
  stems hold, so its S plays what's sent to it, as it is, and it has no M. A gap between strips is a separator ghillie put there in FL, between the song's sections. The wheel moves
  along the strips. With an insert open, the strips it sends to have a lime ▲ at the foot and
  those sending into it a pink ▼ (sc for a sidechain).
- **The faders and pan knobs work:** drag one up or down as in FL (ctrl or shift: fine), or focus it and use the
  arrow keys; double-click puts it back where the project saved it. A moved fader or knob turns pink, and the stems
  play. A fader moves its own stem by FL's own fader law (gain = value^2.832, so the top, 125%, is +5.5 dB), and its
  meter with it; a bus's fader moves every stem under it (each stem hangs from the loudest bus it sends to that isn't
  a send), and a send's fader moves nothing. The stems were rendered with every fader where it was saved,
  so the faders start there. A bus's effects aren't in the stems, so turning a bus down is a plain gain: a compressor
  on it won't answer the change as it would in FL. A knob pans its stem (a bus's, every stem under it) on top of where
  the project put it.
- **An insert, opened** (click its strip, or a clip's name): on the mixer's left, where ghillie's FL keeps them, its ten slots in order (plugin,
  vendor, on or off, mix; the empty ones faint), where it sends and how much, the channels that play into it, and
  their notes in a piano roll under the arrangement. A drum channel has ▶ hit.
- **What's heard:** the release, exactly as released, until anything is soloed, muted or moved. Then the stems,
  every insert's own, with a line saying so. Esc goes back to the release, the faders and knobs too.
- **The address keeps the place:** `/deja-vu?t=33.1&z=17-49&i=106&loop=33-40&solo=12,34&mute=5&fader=80:60&pan=80:-30`
  is the playhead, the bars in view, the insert opened, a loop, what's soloed and muted, and the faders (FL's
  percent) and knobs (percent left or right) moved. Any moment, and any mix, can be shared as a link. A refresh
  starts the listening over: the release as released, nothing soloed, muted, moved or looped, the playhead and the
  insert opened where they were. (The volume and which windows are shown are the listener's own, and stay.)
- **The keys:** space plays and pauses, the arrows seek, Page Up and Page Down zoom (as in FL), F5, F6, F7 and F9
  show and hide FL's windows, `l` loops the selection in whole bars, `s` and `m` solo and mute the insert opened, and `?`
  lists the rest.

## How it's built

- **The decoder** ([`src/flp`](src/flp)). An `.flp` is FL Studio's own binary format, undocumented, and it changes
  between versions. This reader is a TypeScript port of the one ghillie's tools use (below), with no dependencies, so
  it runs in Node and in a browser worker. It reads channels, patterns and notes, the playlist's clips, track names
  and colours, and the mixer: inserts, effect slots, routing and send levels.
- **Making a transmission** ([`tools/transmit`](tools/transmit)). From a song's project, the stems FL rendered for it
  and its release, transmit makes the files the page plays. It checks each step before the next: the stems against
  the project's inserts, their sum against FL's own render, and the release lined up within 10 ms. A release whose
  buses change its sound too much for the whole of it to say where it sits (mud's: its stems, without the buses,
  correlate with it at only 0.31) is lined up by its highs, whose match has to be at least twice as strong as any
  other within a second, the drums' repeat a beat away included (mud's is 3.2 times). Then it sets fair
  levels, cuts every track into segments on bar lines and encodes them (Opus), and writes `song.json` (the
  arrangement, notes and mixer, with no paths and no plugin state) and `manifest.json`. Each stem's waveform is scaled
  to its own loudest point (the scale is in the file), so a quiet one, like déjà vu's outside ambience at −64 dBFS,
  still shows its shape. Given the folder ghillie's drum kit rendered for the project, it adds each drum channel's
  hit: one take of it through its own insert, after its fader, taken only where the kit's channels are the song's by
  name. Names can be changed for the page (the config's `rename`), and a name changed is then checked to be gone from
  every file, as paths from the computer that made it and street addresses are. `npm run transmit -- --config
  <song.json>` makes one, `--song-only` remakes just its `song.json` (after the decoder learns something new, without
  rendering the sound again), and `npm run upload` puts every one made on the media site.
- **The page** ([`src/views`](src/views)). A transmission opens at its own address, and only the arrangement, the
  mixer and the waveforms in view are fetched to draw it. The timeline's store holds the playhead and the view, and
  moving either redraws canvases without a React render. The front page
  ([`src/views/Front.tsx`](src/views/Front.tsx)) plays one transmission after the other, silently: its own playlist
  drawn by the same lanes, from its loudest bars, and its stems' meters under it from the levels transmit measured,
  with a link that opens the song at the bar on screen to hear it.
- **The sound on one clock** ([`src/audio`](src/audio)). The release plays in segments cut on bar lines, each with a
  quarter second of overlap, scheduled on one Web Audio clock two seconds ahead and fetched fifteen ahead. Each seam
  is a 5 ms crossfade in the middle of the overlap. Where this browser's decoder puts audio early or late is measured
  once from a calibration click, and corrected. Only the audio around the playhead stays decoded. The playhead is
  drawn each frame from the time the speakers are playing (the output's own timestamp), straight into the timeline's
  store. A seek, a pause or a loop's end fades over 10 ms. A press on the playlist holds the playhead silent and
  plays on from where it's let go. The meters read each stem's level, measured 30 times a second by transmit, at the
  time being heard. The volume slider's top plays the release exactly as released, and the page keeps where you leave
  it.
- **Solo, mute and the stems** ([`src/audio`](src/audio)). Anything soloed or muted crossfades the sound over 40 ms,
  on the audio clock, to the stems: every insert's own, cut and scheduled like the release. Soloing a bus solos
  everything that feeds it, and a mute inside it still mutes. The stems are each insert as it leaves its own fader,
  without the buses, the pre-master and the master chain, so at the release's loudness their sum peaks far over full
  scale (déjà vu's at +9.4 dBTP). A lookahead limiter in the page (an AudioWorklet, 5 ms ahead, reading peaks between
  samples 8x) holds it at −1 dBTP, before the volume. The release passes untouched, held back the same 5 ms so the two
  stay lined up. What the limiter takes costs loudness: all of déjà vu's stems together play 3.5 LU under the release
  (−14.1 LUFS to its −10.5). The stems load only once the mixer's been touched. Decoded audio is kept to a budget:
  256 MB, 128 MB on a phone, or what playing every stem at once needs if that's more (déjà vu's busiest moment needs
  189 MB). The least needed is let go first. A stem that's soloed but still arriving blinks its ✼.
- **The drum hits** ([`src/views/Insert.tsx`](src/views/Insert.tsx)). A drum channel's ▶ hit plays one hit of it,
  alone, as it leaves its insert, over whatever plays, through the stems' limiter at the stems' level. déjà vu has 14,
  from its kicks to its knock, 72 KB in all, fetched only when one's pressed.
- **The timeline** is its own package: [`jhmcubed/timeline`](https://github.com/jhmcubed/timeline), the engine that
  came out of [Debrief](https://github.com/jhmcubed/debrief), so both use one. It's one store for the playhead and
  the view, canvas lanes, zoom, pan and keys.
- **The cursor and the right-click menu** are ghillie.wiki's field kit, shared by every site of his:
  [`public/field-kit.js`](public/field-kit.js) is a copy of [jhmcubed/ghillie](https://github.com/jhmcubed/ghillie)'s
  `public/field-kit.js` (copy it again when that one changes), with this site's own menu set in `index.html`. The
  mixer's own right-click (solo) comes first.
- **The stack:** React 19, TypeScript (strict), Vite, Vitest and Testing Library, Web Audio and an AudioWorklet.
  GitHub Actions checks every push, including the built site in a headless browser, and Cloudflare Pages deploys
  `main` to [transmission.ghillie.wiki](https://transmission.ghillie.wiki) (also open-transmission.pages.dev). The
  music is served from its own Pages site and is never in this repository.

## The decoder's story

ghillie's tools read his projects before this existed: `tools/drum-kit/flp.py`, 669 lines of Python with no packages,
which his drum kit uses to find every kick and piece of percussion in them and render each as a one-shot. It was written because PyFLP, which
first worked out the format's events, can't read FL 24's mixer and runs only on Python 3.10 or older. flp.py takes
PyFLP's event numbers and none of its code.

An `.flp` is a short header and a flat list of events: an id byte and a value, whose size the id decides. What the
events mean moves between versions. The playlist's clip records grew in FL 21 and again in FL 2026. Projects from
FL 2025 on open with a three-byte event (172) the older ones don't have. FL 2026 numbers the mixer's tracks from 448
instead of 128, and saves a channel's insert as event 104 instead of 22. Each was found on a project that read wrong,
and each has a test.

The port to TypeScript was checked against flp.py on every `.flp` on ghillie's computer: 5,395 projects from FL 20
to 2026, not only the ones his own index lists. Both read the same channels, patterns, arrangements, playlist
items, notes, clips, inserts, slots and paths from every one. The largest, 902.9 MB with its audio inside it, reads in
326 ms. The port also reads what flp.py never needed: the names and colours of tracks, channels, patterns and inserts,
the mixer's separators, and the automation: an automation channel's points (event 234: from one point to the next in
beats, the value, the bend), what it moves (event 227: the same id bytes as a mixer setting, so a fader, a pan, a
slot's mix, a send or a plugin's parameter), and where a clip of it was trimmed on the left.

Reading déjà vu closely found two things in the project itself. ghillie's own clipper, bale, sits on the pre-master's
last slot, saved switched off (the first read missed it). And one clap goes to no insert at all, straight into the
Master, so at first it played in every stem FL rendered. The stem renders were changed to mute such channels, and
with it out, the 46 stems sum to FL's own render of the whole song at a correlation of 0.9996.

## How fast

The goals were set before any code. Measured in headless Edge on an Intel i9-14900K, against the built site and the
media site over a home connection, except where it says Node. The ranges span every run of each.

| | goal | measured |
|---|---|---|
| mud's project (5.8 MB) read, in Node | under 100 ms | 18 ms cold, 2.2 ms warm |
| projects read as flp.py reads them | all of his | all 5,395 `.flp` files on his computer |
| déjà vu's arrangement drawn, from opening its address | under 1 s | 90–217 ms |
| a wheel step, at the median | under 2 ms | 0.3 ms panning, 0.5 ms zooming |
| frames slower than 60 fps while panning and zooming | none | none |
| first sound after pressing play, cold / warm | under 1 s / under 100 ms | 169–475 ms / 70 ms |
| a solo heard, its stem decoded / fetched first | under 50 ms / under 300 ms | 45 ms / 155–206 ms |
| every stem summed against FL's own render of the song | lag 0, correlation ≥ 0.99 | lag 0, 0.994 |
| segments late in 3 minutes of moving about | none | none of 87 |
| decoded audio held | 256 MB at most | 255 MB at most |
| a whole listen downloaded, as the release / as every stem | | 1.6 MB / 22.0 MB |

- **Warm** is 30 ms of scheduling lead plus the 40 ms of output latency the browser reports. A seek to a place that
  had to be fetched starts in 148 ms.
- **The seams:** all 13 of the release's line up at lag 0, and all 201 of the stems' play as one sound (the 117 that
  aren't silent at lag 0; the hats' Opus noise is least alike, at 0.71). No seam steps more than the music's own
  sound around it.
- **No clicks:** the switch to the stems and every solo, rendered offline, click nowhere. The release comes out
  sample for sample, 5 ms later, and the stems peak at −1.0 dB between samples too (+8.3 dB without the limiter).
- **The 3 minutes** were scripted: panning, zooming, seeking, clicking, dragging, pausing and looping. The playhead
  stayed within 0.6 ms of the audio clock frame to frame (p95), and at most 13 MB of audio was decoded.
- **The budget** held through 50 seeks in 10 seconds with every stem playing, and nothing kept playing once paused.
- **Switching to every stem at once,** live with nothing fetched yet, took 376 ms while the release played on; the
  switch back took 55 ms.
- **A whole listen as every stem** is 289 fetches: the song has 281 segment files (21.6 MB), and the budget let a few
  go that came back. Decoded audio peaked at 254 MB. Both listens: 0 late, 0 failed.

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
their arrangements' data) are © Jace Masters, all rights reserved, and so is the picture of déjà vu above. They're
served to the page from their own site, [open-transmission-media.pages.dev](https://open-transmission-media.pages.dev),
and are never in this repository.

## Credits

The format's event numbers were first worked out by [PyFLP](https://github.com/demberto/PyFLP) (GPL-3.0); none of its
code is used here. The timeline is [`jhmcubed/timeline`](https://github.com/jhmcubed/timeline) (MIT), shared with
[Debrief](https://github.com/jhmcubed/debrief). The drum hits come from ghillie's drum kit, and the songs from
[ghillie.wiki](https://ghillie.wiki).

FL Studio is Image-Line's. This project isn't affiliated with or endorsed by Image-Line.
