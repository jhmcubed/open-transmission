// Runs the codec spike headless in every browser installed here (Edge, Chrome, Firefox): a small server hands out
// public/ (and out/spike-local/ as /spike/local/) and takes each page's report at POST /result. No dependencies.
// Safari is checked by hand on the MacBook and the iPhone: open /spike/ and press "run the check".
//
//   node tools/spike/run.mjs [--set local]     local: the real recording make.mjs --source wrote
//   node tools/spike/run.mjs --serve [--lan]   only serve, for a browser by hand; --lan to the home network too
//                                              (the sweeps only: the recording stays on this machine)
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../public/", import.meta.url));
const LOCAL = fileURLToPath(new URL("../../out/spike-local/", import.meta.url));
const arg = (name) => process.argv.includes(name);
const LAN = arg("--lan");
const TYPES = { ".f32": "application/octet-stream", ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webm": "audio/webm", ".m4a": "audio/mp4" };
const BROWSERS = [
  { name: "edge", path: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", args: (p, url) => ["--headless=new", "--no-first-run", "--disable-gpu", `--user-data-dir=${p}`, url] },
  { name: "chrome", path: "C:/Program Files/Google/Chrome/Application/chrome.exe", args: (p, url) => ["--headless=new", "--no-first-run", "--disable-gpu", `--user-data-dir=${p}`, url] },
  { name: "firefox", path: "C:/Program Files/Mozilla Firefox/firefox.exe", args: (p, url) => ["-headless", "-no-remote", "-profile", p, url] },
].filter((b) => existsSync(b.path));

let waiting = null;
const server = createServer((req, res) => {
  if (req.method === "POST" && req.url === "/result") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.end("ok");
      waiting?.(JSON.parse(body));
    });
    return;
  }
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const [base, rel] = url.startsWith("/spike/local/") ? [LOCAL, url.slice("/spike/local/".length)] : [ROOT, url];
  if (base === LOCAL && LAN) return res.writeHead(404).end();
  const path = normalize(join(base, rel));
  const file = path.endsWith("\\") || path.endsWith("/") ? join(path, "index.html") : path;
  if (!file.startsWith(base) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }).end(readFileSync(file));
});
if (arg("--serve")) {
  await new Promise((r) => server.listen(LAN ? 5190 : 0, LAN ? "0.0.0.0" : "127.0.0.1", r));
  const port = server.address().port;
  const hosts = LAN ? Object.values(networkInterfaces()).flat().filter((n) => n.family === "IPv4" && !n.internal).map((n) => n.address) : ["127.0.0.1"];
  for (const h of hosts) console.log(`http://${h}:${port}/spike/`);
  console.log("serving until stopped (Ctrl+C)");
  await new Promise(() => {});
}
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const set = process.argv.includes("--set") ? process.argv[process.argv.indexOf("--set") + 1] : "";
const url = `http://127.0.0.1:${server.address().port}/spike/?auto${set ? `&set=${encodeURIComponent(set)}` : ""}`;

const all = [];
for (const b of BROWSERS) {
  const profile = mkdtempSync(join(tmpdir(), `ot-spike-${b.name}-`));
  const child = spawn(b.path, b.args(profile, url), { stdio: "ignore" });
  const report = await Promise.race([
    new Promise((r) => (waiting = r)),
    new Promise((r) => setTimeout(() => r({ error: "no report within 90 s" }), 90_000)),
  ]);
  waiting = null;
  try {
    execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  } catch {}
  await new Promise((r) => setTimeout(r, 1500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  all.push({ browser: b.name, ...report });
}
server.close();
console.log(JSON.stringify(all, null, 2));
