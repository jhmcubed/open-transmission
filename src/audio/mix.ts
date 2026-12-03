// Solo and mute, as the mixer tree runs (each insert under the one it sends its sound to). Pure.
//
// The nearest S or M on the way from a stem up to the root decides it: an S there and it sounds, an M and it's silent
// (an insert with both: the S). With any S on anywhere, a stem with neither above it is silent. So soloing a bus solos
// everything that feeds it, muting a bus mutes it, a mute inside a soloed bus still mutes, and a solo inside a muted
// bus still plays.

export interface Mix {
  solo: number[];
  mute: number[];
}

export const NO_MIX: Mix = { solo: [], mute: [] };

/** Nothing soloed or muted: the release plays. */
export const isRelease = (m: Mix) => m.solo.length === 0 && m.mute.length === 0;

/** Whether `insert` sounds under `m`, walking `parents` (mixerParents) up to the root. */
export function sounds(insert: number, m: Mix, parents: Map<number, number | null>): boolean {
  const solo = new Set(m.solo), mute = new Set(m.mute);
  const seen = new Set<number>();
  for (let n: number | null | undefined = insert; n != null && !seen.has(n); n = parents.get(n)) {
    seen.add(n);
    if (solo.has(n)) return true;
    if (mute.has(n)) return false;
  }
  return solo.size === 0;
}

/** The stems that sound under `m` (null: nothing's soloed or muted, so it's the release). */
export function sounding(stems: number[], m: Mix, parents: Map<number, number | null>): Set<number> | null {
  return isRelease(m) ? null : new Set(stems.filter((s) => sounds(s, m, parents)));
}

/** S or M switched on an insert: on if it was off, off if it was on. */
export function toggle(m: Mix, kind: "solo" | "mute", insert: number): Mix {
  const list = m[kind].includes(insert) ? m[kind].filter((i) => i !== insert) : [...m[kind], insert].sort((a, b) => a - b);
  return { ...m, [kind]: list };
}

/** The inserts with a stem at or under them: the ones S and M do anything for. */
export function withStems(stems: number[], parents: Map<number, number | null>): Set<number> {
  const out = new Set<number>();
  for (const s of stems) {
    const seen = new Set<number>();
    for (let n: number | null | undefined = s; n != null && !seen.has(n); n = parents.get(n)) {
      seen.add(n);
      out.add(n);
    }
  }
  return out;
}
