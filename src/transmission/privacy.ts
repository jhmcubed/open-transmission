// The privacy check every file transmit writes goes through: nothing that looks like a path on someone's computer, and
// none of the strings named (the project's path, its samples' and plugins' paths, the user's name), in any case.

const PATHLIKE: [RegExp, string][] = [
  [/(^|[^A-Za-z])[A-Za-z]:[\\/]/, "a Windows path"],
  [/\\\\[^\\\s]+\\/, "a network path"],
  [/\/(Users|home|Volumes|private)\//, "a home folder"],
  [/[^\s\\]+\\[^\s\\]+\\[^\s\\]+/, "backslashed folders"],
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
