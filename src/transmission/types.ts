// song.json and manifest.json, typed: what transmit writes and the page reads. A song's facts only: never a sample's
// path, a plugin's saved state, the project's path or anything with a user name in it (transmit's privacy check).

export type Rgb = [number, number, number];

export interface Song {
  format: 1;
  reader: string; // the decoder that read it: "src/flp <version>"
  fl: string; // the FL Studio version that saved the project
  ppq: number;
  tempo: number; // BPM, as FL counts it (déjà vu's 221 is felt as 110.5)
  timesig: [number, number];
  barTicks: number;
  stretch: Stretch; // what the transmission plays
  arrangement: string | null;
  tracks: SongTrack[]; // the playlist's rows, down to the last one with a clip in the stretch
  clips: SongClip[]; // every clip that touches the stretch, muted ones too (drawn dimmed)
  patterns: SongPattern[]; // those the clips show
  channels: SongChannel[]; // those the clips play
  inserts: SongInsert[]; // the mixer's inserts the stretch's sound passes through, the Master first
}

export interface Stretch {
  start: number; // ticks
  end: number;
  firstBar: number; // counted from 1, as FL counts
  lastBar: number; // the last bar, included
  seconds: number;
}

export interface SongTrack {
  index: number;
  name: string | null;
  color: Rgb | null;
  on: boolean;
}

export interface SongClip {
  track: number;
  pos: number; // ticks from the playlist's start
  length: number;
  muted: boolean; // muted itself or on a track switched off: silent
  pattern?: number; // a pattern clip, showing its pattern from start to end, or
  start?: number;
  end?: number;
  channel?: number; // an audio or automation clip
  offset?: number; // an automation clip trimmed on the left: ticks into its points where it starts
}

export interface SongPattern {
  id: number;
  name: string | null;
  color: Rgb | null;
  /** The notes that play (muted ones left out), five numbers each: position, length, key, velocity, channel. */
  notes: number[];
}

export type ChannelKind = "sampler" | "plugin" | "layer" | "audio clip" | "automation" | "other";

export interface SongChannel {
  index: number;
  name: string;
  kind: ChannelKind;
  generator: string | null; // the instrument or FL plugin (a VST's own name), or null for a sample
  vendor: string | null;
  insert: number; // 0 for a channel straight into the Master
  color: Rgb | null;
  on: boolean;
  layer?: number[]; // a layer's channels
  auto?: SongAuto; // an automation clip's curve and what it moves
}

/** An automation clip: its points, three numbers each (beats from the clip's start, the value 0-1, the bend of the
 *  curve from the point before, -1 to 1), and what it moves. */
export interface SongAuto {
  points: number[];
  targets: SongAutoTarget[];
}

/** What an automation clip moves, on one insert: its fader (the value x 125%, as FL's fader), its pan (0.5 centre),
 *  an effect slot's mix (0-100%), its send to another insert (x 125%), a plugin's parameter in a slot, or something
 *  else of the insert's (FL's built-in EQ's bands, ...). */
export interface SongAutoTarget {
  insert: number;
  what: "volume" | "pan" | "mix" | "send" | "param" | "other";
  slot?: number; // mix and param
  to?: number; // send
  param?: number; // param: the plugin's parameter index; other: FL's own id for it
}

export interface SongSlot {
  slot: number;
  plugin: string; // what the slot shows
  vendor: string | null;
  on: boolean; // switched on as saved (the insert's effects switch is its own: SongInsert.fx)
  mix: number; // 0-1
}

export interface SongRoute {
  to: number;
  level: number; // 1 = 100%; 0 = a sidechain-only send
}

export interface SongInsert {
  index: number;
  name: string;
  color: Rgb | null;
  on: boolean;
  fx: boolean; // the insert's "effects on" switch
  volume: number; // FL's own fader value over 12,800 (bounce.py's UNITY, which it sets for a fader at 0 dB)
  pan: number; // FL's own pan value, as saved (0 = centre)
  slots: SongSlot[];
  routes: SongRoute[];
  stem: boolean; // carries sound in the stretch, so it has a stem of its own
  channels: number[]; // the channels that play into it
  separator?: boolean; // FL draws a separator before it (Insert > Group > Separator)
}

/** manifest.json: where every segment is, and the levels and checks transmit measured. */
export interface Manifest {
  format: 1;
  route: string; // the song's route: deja-vu, mud
  title: string;
  rights: string; // the transmission is the artist's, all rights reserved (the code is MIT)
  codec: "opus" | "aac";
  ext: "webm" | "m4a";
  sampleRate: number; // the sources' (44,100); segments decode to the page's own rate
  frames: number; // the stretch's length at sampleRate
  segmentBars: number;
  overlap: number; // seconds each segment carries either side, at most
  release: Track;
  stems: (Track & { insert: number; name: string })[];
  gains: { stems: number; release: number }; // the fair levels: one gain for every stem, one for the release
  levels: { stemsLufs: number; stemsTruePeak: number; releaseLufs: number; releaseTruePeak: number };
  env: { file: string; fps: number; inserts: number[] }; // the meters: a byte per insert per frame, insert by insert
  calibration: { file: string; sampleRate: number; clickAt: number };
  /** the drum hits: a drum channel's one-shot from ghillie's drum kit, if its transmission has them */
  hits?: Hit[];
  checks: Checks;
}

/** One hit of a drum channel (both layers of a layered one), as the kit took it: through its own insert, after its
 *  fader, the Master's effects off. It plays at the stems' gain, as loud as that insert's stem. */
export interface Hit {
  channels: number[];
  file: string; // named by its content's hash, as segments are
  seconds: number;
  mono: boolean;
  bytes: number;
}

export interface Track {
  lag?: number; // the release only: frames it sits later than the stems (lined up by cross-correlation)
  segments: Segment[]; // bars where it's silent have none
  peaks: string; // its waveform pyramid
}

export interface Segment {
  bars: [number, number]; // the first and last bar it holds, counted from 1
  first: number; // its first frame from the stretch's start (on the stems' clock), not counting the overlap
  frames: number;
  pre: number; // overlap frames before and after
  post: number;
  file: string;
  mono: boolean;
  bytes: number;
}

export interface Checks {
  stemsMatchSong: boolean;
  sumCorrelation: number; // the stems summed against FL's flat copy, at lag 0
  sumLag: number; // where that correlation peaks (0, or transmit stops)
  releaseLag: number; // frames
  releaseCorrelation: number;
  releaseBy?: "highs"; // lined up by its highs: its buses make it sound too unlike the stems for the whole sound to say
  releaseStandout?: number; // then: how far the highs' match stood above any other within a second
  privacy: string[]; // problems found (none, or transmit stops)
}
