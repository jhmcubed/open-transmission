// The privacy check every file transmit writes goes through: nothing that looks like a path on someone's computer or a
// street address, and none of the strings named (the project's path, its samples' and plugins' paths, the user's name,
// names the config renames), in any case.

/** A street address as a phone names a recording after where it was made: a number, one to four words, a street type.
 *  Case-sensitive, as phones write them, so "2 way" and "12 - Lane" aren't one. */
export const STREET_ADDRESS =
  /\b\d{1,6}\s+(?:(?:[A-Z][A-Za-z.'-]*|\d+(?:st|nd|rd|th))\s+){1,4}(?:Rd|Road|St|Street|Ave|Avenue|Dr|Drive|Ln|Lane|Way|Blvd|Boulevard|Ct|Court|Pl|Place|Pkwy|Parkway|Hwy|Highway|Cir|Circle|Ter|Terrace|Trl|Trail|Loop|Pike|Sq|Square)\b/;

const PATHLIKE: [RegExp, string][] = [
  [/(^|[^A-Za-z])[A-Za-z]:[\\/]/, "a Windows path"],
  [/\\\\[^\\\s]+\\/, "a network path"],
  [/\/(Users|home|Volumes|private)\//, "a home folder"],
  [/[^\s\\]+\\[^\s\\]+\\[^\s\\]+/, "backslashed folders"],
  [STREET_ADDRESS, "a street address (rename it in the config's rename)"],
];

/** What's wrong with a text that's about to leave the desktop: [] when nothing is. */
export function privacyProblems(raw: string, forbid: string[] = []): string[] {
  const text = raw.replace(/\\\\/g, "\\"); // JSON doubles a backslash: read it as one
  const out: string[] = [];
  for (const [re, what] of PATHLIKE) {
    const m = text.match(re);
    if (m) out.push(`${what}: …${text.slice(Math.max(0, (m.index ?? 0) - 20), (m.index ?? 0) + 40)}…`);
  }
  const low = text.toLowerCase();
  for (const f of new Set(forbid.map((s) => s.trim()).filter((s) => s.length >= 3))) {
    if (low.includes(f.toLowerCase())) out.push(`a private string (${f.length} characters) appears`);
  }
  return out;
}
