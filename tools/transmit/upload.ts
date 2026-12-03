// upload: every transmission transmit has made (out/transmissions/<route>) put on the media site, a Cloudflare Pages
// project of its own, by wrangler from the desktop (signed in there). The files are never committed.
//
//   node tools/transmit/upload.ts [--project open-transmission-media] [--dry]
//
// A deploy replaces the whole site, so every route made goes up each time; wrangler sends only the files that changed.
// Before it does, the media folder is checked again: every file the manifests name is there at its size, nothing
// private is in any file (paths, a street address, this computer's user), and Cloudflare's limits hold.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { privacyProblems } from "../../src/transmission/privacy.ts";
import type { Manifest } from "../../src/transmission/types.ts";
import { RIGHTS, walk } from "./index.ts";

export const PROJECT = "open-transmission-media";
export const WRANGLER = "wrangler@4.170.0"; // the version CI deploys the page with
export const MAX_FILE = 25 * 1024 * 1024; // Pages' limits on the free plan
export const MAX_FILES = 20_000;

/** The site's headers: anyone may fetch the files (the page lives at more than one address, and they're public
 *  anyway), segments and drum hits are cached for good (their names are their content's hash; the rest revalidates),
 *  and search engines leave the raw files alone. */
export const HEADERS = `# Open transmission's media. ${RIGHTS}
/*
  Access-Control-Allow-Origin: *
  Cross-Origin-Resource-Policy: cross-origin
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex

/:route/seg/*
  Cache-Control: public, max-age=31536000, immutable

/:route/hit/*
  Cache-Control: public, max-age=31536000, immutable
`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function indexPage(routes: { route: string; title: string }[]): string {
  return `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="robots" content="noindex">
<title>open transmission ✼ media</title>
<body style="background:#000;color:#ddd;font:15px/1.6 ui-monospace,monospace;max-width:40em;margin:3em auto;padding:0 1em">
<h1 style="font-size:1.1em">open transmission ✼ media</h1>
<p>The files a transmission is played from: a ghillie song's stems, release, notes and arrangement, for the page at
<a style="color:#9cf" href="https://open-transmission.pages.dev">open-transmission.pages.dev</a>.</p>
<p><b>${esc(RIGHTS.split(".")[0])}.</b> The music, its stems and the songs' data here are not licensed for any use. The
code that plays them is MIT, at <a style="color:#9cf" href="https://github.com/jhmcubed/open-transmission">jhmcubed/open-transmission</a>.</p>
<ul>
${routes.map((r) => `<li>${esc(r.title)}: <a style="color:#9cf" href="${esc(r.route)}/manifest.json">${esc(r.route)}/manifest.json</a></li>`).join("\n")}
</ul>
</body>
</html>
`;
}

/** The media folder made from every finished transmission, checked; what's in it. */
export function buildMedia(transmissions: string, media: string) {
  const routes = existsSync(transmissions)
    ? readdirSync(transmissions).filter((r) => !r.endsWith(".making") && existsSync(join(transmissions, r, "manifest.json"))).sort()
    : [];
  if (!routes.length) throw new Error(`no transmission in ${transmissions}: make one with transmit first`);
  const problems: string[] = [];
  const listed: { route: string; title: string }[] = [];
  for (const route of routes) {
    const dir = join(transmissions, route);
    const m: Manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    if (m.route !== route) problems.push(`${route}: its manifest says it's ${m.route}`);
    listed.push({ route, title: m.title });
    const want = new Map<string, number | null>([["song.json", null], [m.env.file, null], [m.calibration.file, null]]);
    for (const t of [m.release, ...m.stems]) {
      want.set(t.peaks, null);
      for (const g of t.segments) want.set(g.file, g.bytes);
    }
    for (const h of m.hits ?? []) want.set(h.file, h.bytes);
    for (const [f, bytes] of want) {
      const p = join(dir, f);
      if (!existsSync(p)) problems.push(`${route}/${f} is missing`);
      else if (bytes !== null && statSync(p).size !== bytes) problems.push(`${route}/${f} isn't the ${bytes} bytes its manifest says`);
    }
    const extra = walk(dir).map((f) => f.slice(dir.length + 1).replace(/\\/g, "/")).filter((f) => f !== "manifest.json" && !want.has(f));
    if (extra.length) problems.push(`${route} has files its manifest doesn't name: ${extra.slice(0, 3).join(", ")}`);
  }
  const home = homedir(), user = userInfo().username;
  const needles = [home, home.replace(/\\/g, "/"), `Users\\${user}`, `Users/${user}`].flatMap((s) => [Buffer.from(s, "utf8"), Buffer.from(s, "utf16le")]);
  let files = 0, bytes = 0;
  for (const route of routes) {
    for (const f of walk(join(transmissions, route))) {
      const b = readFileSync(f), name = `${route}/${f.slice(join(transmissions, route).length + 1).replace(/\\/g, "/")}`;
      files++;
      bytes += b.length;
      if (b.length > MAX_FILE) problems.push(`${name} is over Pages' 25 MiB a file`);
      if (f.endsWith(".json")) problems.push(...privacyProblems(b.toString("utf8")).map((p) => `${name}: ${p}`));
      if (needles.some((n) => b.indexOf(n) >= 0)) problems.push(`${name} carries a path from this computer`);
    }
  }
  if (files + 2 > MAX_FILES) problems.push(`${files} files: over Pages' ${MAX_FILES} a site`);
  if (problems.length) throw new Error(`not uploading:\n  ${problems.join("\n  ")}`);
  rmSync(media, { recursive: true, force: true });
  mkdirSync(media, { recursive: true });
  for (const route of routes) cpSync(join(transmissions, route), join(media, route), { recursive: true });
  writeFileSync(join(media, "_headers"), HEADERS);
  writeFileSync(join(media, "index.html"), indexPage(listed));
  return { routes, files: files + 1, bytes };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/transmit/upload.ts")) {
  const a = process.argv;
  const project = a.includes("--project") ? a[a.indexOf("--project") + 1] : PROJECT;
  const media = resolve("out", "media");
  try {
    const r = buildMedia(resolve("out", "transmissions"), media);
    console.log(`the media folder: ${r.routes.join(", ")}; ${r.files} files, ${(r.bytes / 1e6).toFixed(1)} MB, checked`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  if (a.includes("--dry")) process.exit(0);
  const deploy = spawnSync("npx", ["--yes", WRANGLER, "pages", "deploy", "out/media", `--project-name=${project}`, "--branch=main", "--commit-dirty=true"], {
    stdio: "inherit", shell: process.platform === "win32",
  });
  process.exit(deploy.status ?? 1);
}
