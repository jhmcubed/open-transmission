// @vitest-environment node
// The playlist's clips, as the page finds them under the pointer: where each one's sound goes.
import { describe, expect, it } from "vitest";
import { clipAt, placedClips } from "../src/views/lanes.ts";
import { BAR, madeUpSong } from "./fixture.ts";

describe("the clips", () => {
  const song = madeUpSong();
  const clips = placedClips(song);

  it("knows the inserts each clip's sound goes through, the most played first", () => {
    const at = (track: number, t: number) => clipAt(clips.get(track), t);
    expect(at(0, BAR)?.inserts).toEqual([2, 3]); // the drums: eight kicks, four snares
    expect(at(1, 3 * BAR)).toMatchObject({ name: "bass line", inserts: [4] });
    expect(at(2, 5 * BAR)).toMatchObject({ name: "vox", inserts: [5] });
    expect(at(3, 0)?.inserts).toEqual([4]); // automation: no sound of its own, so the insert it moves (the bass's EQ)
  });

  it("finds the clip at a time, and none between them", () => {
    expect(clipAt(clips.get(1), 2 * BAR)?.t).toBe(2 * BAR);
    expect(clipAt(clips.get(1), 2 * BAR - 1)).toBeNull();
    expect(clipAt(clips.get(1), 6 * BAR)).toBeNull(); // (its end is the next one's start)
    expect(clipAt(undefined, 0)).toBeNull();
  });
});
