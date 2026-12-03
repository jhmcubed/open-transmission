"""Parity, the Python side: what ghillie's flp.py reads from each project, as JSON lines, for parity.ts to hold the
TypeScript reader against. Local only: it runs on Jace's desktop, reads his projects read-only and writes nothing but
its output.

    python -I parity_dump.py <ghillie's tools/drum-kit folder> <list.json: {"projects": [paths]}> <out.jsonl>
"""
import json
import os
import struct
import sys


def main(kit, listing, out_path):
    sys.path.insert(0, kit)
    import flp  # noqa: E402  (ghillie's reader, from the folder named)

    def dump(path):
        pr = flp.Project(path)
        sel = next(((a, b) for e, d in pr.events if e == flp.E_LOOP_RANGE and len(d) >= 8
                    for a, b in [struct.unpack("<ii", d[:8])]), None)
        cur = 0
        for e, d in pr.events:
            if e == flp.E_ARR_CURRENT:
                cur = flp.ival(d)
        song = pr.song
        out = {
            "version": pr.version, "tempo": pr.tempo, "ppq": pr.ppq, "timesig": list(pr.timesig),
            "loop_active": pr.loop_active, "selection": list(sel) if sel and 0 <= sel[0] < sel[1] else None,
            "current": cur, "bar_ticks": pr.bar_ticks,
            "channels": [[c["index"], c["type"], c["type_name"], c["insert"], c["enabled"], c["name"], c["display"],
                          c["plugin"], c["vst"], c.get("vst_vendor"), c["sample"], c["children"], c["levels"], c["label"]]
                         for c in pr.channels],
            "patterns": [[p["id"], p["name"], len(p["notes"])] for p in sorted(pr.patterns.values(), key=lambda p: p["id"])],
            "arrangements": [[a["id"], a["name"], len(a["items"]), a["unreadable"], sorted(a["muted"]), a["tracks"]]
                             for a in pr.arrangements],
            "song": song["id"] if song else None,
            "items": [[it["pos"], it["length"], it["track"], it["clip_muted"], it.get("pattern"), it.get("start"),
                       it.get("end"), it.get("channel")] for it in (song["items"] if song else [])],
            "notes": {str(c["index"]): [[pid, n["pos"], n["key"], n["vel"], n["length"], t]
                                        for pid, n, t in pr.song_notes(c["index"])] for c in pr.channels},
            "clips": {str(c["index"]): [[it["pos"], it["length"], it["track"]] for it in pr.song_clips(c["index"])]
                      for c in pr.channels},
            "inserts": [[i["index"], i["name"], i["flags"], i["routes"], sorted([k, v] for k, v in i["route_levels"].items()),
                         i["volume"], i["pan"], i["fx_on"], i["enabled"], i["label"],
                         [[s["slot"], s.get("internal"), s.get("display"), s.get("name"), s.get("vendor"), s["enabled"],
                           s["mix"], s["label"], s.get("pins_unconnected", False)] for s in i["slots"]]]
                        for i in pr.inserts],
            "paths": {str(i["index"]): pr.paths(i["index"]) for i in pr.inserts
                      if any(c["insert"] == i["index"] for c in pr.channels)},
        }
        return out

    with open(listing, encoding="utf8") as f:
        projects = json.load(f)["projects"]
    with open(out_path, "w", encoding="utf8") as out:
        for p in projects:
            if not os.path.exists(p):
                continue
            try:
                row = {"path": p, "ok": True, "read": dump(p)}
            except Exception as e:                          # noqa: BLE001  (a project flp.py can't read is a result too)
                row = {"path": p, "ok": False, "error": f"{type(e).__name__}: {e}"}
            out.write(json.dumps(row, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:4])
