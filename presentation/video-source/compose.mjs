import { spawn } from "node:child_process";
const PORT = 9334, HTTP = 8777;
const server = spawn("python3", ["-I", "server.py", String(HTTP)], { stdio: "ignore" });
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.cwd()}/compose-profile`,
   "--window-size=1440,1010", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
   "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank"], { stdio: "ignore" });
const kill = () => { chrome.kill(); server.kill(); };
process.on("exit", kill);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 50; i++) { try { t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.type === "page"); if (t) break; } catch {} await sleep(200); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener("open", r));
let id = 0; const pend = new Map();
ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value;
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1010, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `http://127.0.0.1:${HTTP}/compose.html?dir=${process.argv[2] ?? "out"}` });
let last = -1;
for (;;) {
  await sleep(3000);
  const s = await ev("JSON.stringify({d: window.__done, e: window.__error, p: window.__progress, tot: window.__total, m: window.__mime})");
  const o = JSON.parse(s ?? "{}");
  if (o.e) { console.log("error", o.e); break; }
  if (o.d) { console.log("done", JSON.stringify(o.d), o.m); break; }
  const p = Math.floor((o.p ?? 0) * 10); if (p !== last) { console.log(`progress ${(o.p ?? 0) * 100 | 0}% of ${o.tot?.toFixed?.(0)}s`); last = p; }
}
kill(); process.exit(0);
