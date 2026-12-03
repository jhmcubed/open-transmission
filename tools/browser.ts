// A headless Chrome or Edge driven over the DevTools protocol, and a small file server: for the smoke test and the perf
// numbers. No dependencies (as Debrief's scripts/perf.mjs).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
export const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
export const ms = (x: number) => `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".bin": "application/octet-stream", ".svg": "image/svg+xml", ".webm": "audio/webm", ".m4a": "audio/mp4", ".wav": "audio/wav",
};

/** Serves what `files(path)` gives (null: a 404) at http://127.0.0.1:<a free port>. `asked` lists the paths asked for. */
export function serve(files: (path: string) => Uint8Array | string | null, headers: Record<string, string> = {}) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    asked.push(path);
    const body = files(path);
    if (body == null) {
      res.writeHead(404, headers);
      res.end("not here");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(path)] ?? TYPES[".html"], ...headers });
    res.end(body);
  });
  return new Promise<{ url: string; asked: string[]; close(): void }>((r) =>
    server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, close: () => server.close() })),
  );
}

/** A built site as Cloudflare Pages serves one with no 404.html: the file, or index.html for any other path. */
export function site(dir: string) {
  const root = normalize(dir);
  return (path: string) => {
    const f = normalize(join(root, path));
    if (f.startsWith(root) && existsSync(f) && statSync(f).isFile()) return readFileSync(f);
    return readFileSync(join(root, "index.html"));
  };
}

const BROWSERS = [
  process.env.BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

type Message = { id?: number; method?: string; params?: Record<string, unknown> & { [k: string]: any }; result?: any; sessionId?: string };

/** A fresh headless browser with one page. `errors` gathers what the page throws or logs as an error. */
export async function browser(width = 1440, height = 1000) {
  const exe = BROWSERS.find((b) => b && existsSync(b));
  if (!exe) throw new Error("no Chrome or Edge found: set BROWSER to one");
  const profile = mkdtempSync(join(tmpdir(), "open-transmission-"));
  // port 0: the browser picks a free one and writes it to DevToolsActivePort in its profile
  const args = ["--headless=new", "--hide-scrollbars", "--no-first-run", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`];
  if (process.env.CI) args.push("--no-sandbox"); // (Ubuntu 24.04's runners don't give Chrome its sandbox)
  const proc = spawn(exe, [...args, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  proc.stderr?.on("data", (d) => (said = (said + d).slice(-2000)));
  const file = join(profile, "DevToolsActivePort");
  let targets: { type: string; webSocketDebuggerUrl: string }[] = [];
  for (let i = 0; i < 300 && !targets.some((t) => t.type === "page"); i++) {
    await sleep(100);
    if (proc.exitCode != null) break;
    const port = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/)[0].trim() : "";
    if (port) targets = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json(), () => []);
  }
  const page = targets.find((t) => t.type === "page");
  if (!page) {
    proc.kill();
    throw new Error(`${exe} didn't start${proc.exitCode != null ? ` (it exited with ${proc.exitCode})` : ""}: ${said}`);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map<number, (m: Message) => void>();
  const events: Message[] = [];
  const errors: string[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as Message;
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
      return;
    }
    if (!m.method) return;
    events.push(m);
    if (m.method === "Runtime.exceptionThrown") errors.push(String(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text));
    if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") errors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" "));
    if (m.method === "Log.entryAdded" && m.params?.entry?.level === "error") errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  };
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Message>((r) => {
      const i = ++id;
      waiting.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const js = async <T = any>(expression: string): Promise<T> => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value as T;
  };
  const until = async (expr: string, wait = 20000) => {
    for (const t = Date.now(); Date.now() - t < wait; await sleep(40)) if (await js(expr)) return;
    throw new Error(`never: ${expr}`);
  };
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Log.enable")]);
  const go = async (url: string) => {
    await send("Page.navigate", { url });
    await until("document.readyState === 'complete'");
  };
  const close = () => {
    ws.close();
    proc.kill();
    setTimeout(() => {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        // (Windows holds the profile a moment after the browser goes)
      }
    }, 500).unref();
  };
  return { send, js, until, go, events, errors, close };
}
