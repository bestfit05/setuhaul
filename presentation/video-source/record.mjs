// Drives the live SetuHaul Demo studio in headless Chrome over CDP and records a screencast with captions.
// Output: frames/*.jpg + timeline.json (frames, captions, wait segments, title cards).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE ?? "https://setuhaul-ops.vercel.app";
const OUT = path.resolve(process.argv[2] ?? "out");
const PORT = 9333;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });

const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${path.join(OUT, "profile")}`,
    "--window-size=1440,900",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ],
  { stdio: "ignore" },
);
process.on("exit", () => chrome.kill());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    if (targets.some((t) => t.type === "page")) break;
  } catch {}
  await sleep(200);
}
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let seq = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  } else if (msg.method) listeners.forEach((l) => l(msg));
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

// ---- timeline -------------------------------------------------------------------------------------------------
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const timeline = { frames: [], events: [] };
let caption = { scene: "", text: "" };
let waiting = false;
let frameNo = 0;
let recording = false;
listeners.push(async (msg) => {
  if (msg.method !== "Page.screencastFrame") return;
  const { data, sessionId } = msg.params;
  send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  if (!recording) return;
  const file = `frames/${String(frameNo++).padStart(5, "0")}.jpg`;
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  timeline.frames.push({ t: now(), file, caption: { ...caption }, waiting });
});
const say = (scene, text) => {
  caption = { scene, text };
  timeline.events.push({ t: now(), type: "caption", scene, text });
};
const card = (title, lines) => timeline.events.push({ t: now(), type: "card", title, lines });

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval error");
  return r.result.value;
};
const HELPERS = `
window.__q = (sel, text) => [...document.querySelectorAll(sel)].filter(el =>
  (!text || el.textContent.includes(text)) && !el.disabled && el.offsetParent !== null);
window.__flash = (el) => { el.scrollIntoView({block:'center', behavior:'smooth'});
  const o = el.style.outline, s = el.style.boxShadow;
  el.style.outline = '4px solid #ff8a3d'; el.style.boxShadow = '0 0 0 10px rgba(255,138,61,.25)';
  setTimeout(() => { el.style.outline = o; el.style.boxShadow = s; }, 1100); };`;

async function waitFor(js, timeout = 120000, label = js) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await evaluate(`(()=>{${HELPERS}; return !!(${js});})()`)) return;
    } catch {}
    await sleep(300);
  }
  throw new Error(`timeout: ${label}`);
}
async function click(sel, text, { index = 0, last = false } = {}) {
  const js = `(()=>{${HELPERS}; const els = __q(${JSON.stringify(sel)}, ${JSON.stringify(text ?? "")});
    return els.length > ${index}; })()`;
  await waitFor(js, 120000, `click ${sel} ${text ?? ""}`);
  await evaluate(`(()=>{${HELPERS}; const els = __q(${JSON.stringify(sel)}, ${JSON.stringify(text ?? "")});
    const el = ${last ? "els[els.length-1]" : `els[${index}]`}; __flash(el); })()`);
  await sleep(1100);
  await evaluate(`(()=>{${HELPERS}; const els = __q(${JSON.stringify(sel)}, ${JSON.stringify(text ?? "")});
    const el = ${last ? "els[els.length-1]" : `els[${index}]`}; el.click(); })()`);
}
const idle = () => waitFor(`document.querySelector('#driver-message') && !document.querySelector('#driver-message').disabled`);
async function typeAndSend(text) {
  await idle();
  await evaluate(`(()=>{${HELPERS}; const i=document.querySelector('#driver-message'); __flash(i); i.focus();})()`);
  for (const ch of text) {
    await send("Input.insertText", { text: ch });
    await sleep(28);
  }
  await sleep(700);
  await click('button[aria-label="Send message"]');
}
async function think(fn) {
  waiting = true;
  timeline.events.push({ t: now(), type: "wait-start" });
  await fn();
  waiting = false;
  timeline.events.push({ t: now(), type: "wait-end" });
}
async function open(url, ready) {
  await send("Page.navigate", { url: BASE + url });
  await waitFor(ready, 90000, `ready ${url}`);
  await sleep(800);
}
const chatText = `(document.querySelector('[aria-label="Chat messages"]')?.innerText || '')`;
const slotsReady = `__q('.demo-slot').length > 0 && !document.querySelector('#driver-message').disabled`;
const boardReady = `document.querySelector('main') && !document.body.innerText.includes('Loading workspace')`;
async function scrollBy(px, steps = 12) {
  for (let i = 0; i < steps; i++) {
    await evaluate(`window.scrollBy(0, ${px / steps})`);
    await sleep(60);
  }
}

await send("Page.startScreencast", { format: "jpeg", quality: 82, everyNthFrame: 1 });
// warm up: create the visitor sandbox before recording starts
await open("/simulator?scenario=delay", "document.querySelector('#driver-message')");
recording = true;

// ---- Scenario 1 ---------------------------------------------------------------------------------------------
card("SetuHaul · scenario run", [
  "A late truck gets a safe new dock time on WhatsApp.",
  "Recorded on the live app: setuhaul-ops.vercel.app → Demo studio",
  "1 Delay → options → planner approval",
  "2 Same booking in Hindi",
  "3 Two trucks want the same slot",
  "4 Nothing safe today → escalate → tomorrow",
  "5 Dock breaks before approval",
]);
card("1 · Delay to approval", ["Arjun Das (SHP1012) reports a tyre delay.", "Watch: only safe slots offered → driver picks → planner approves."]);
const S1 = "1 · Delay to approval";
say(S1, "Arjun, a late driver, messages the assistant (WhatsApp simulator)");
await typeAndSend("Tyre repaired. I will reach at 11:10 and need to finish unloading by 13:30.");
say(S1, "The AI reads the message; the rule engine checks every dock against 11 rules");
await think(() => waitFor(slotsReady));
say(S1, "Only slots that really work: ready 11:40, 45-min unload, done before 13:30");
await sleep(3500);
say(S1, "Arjun picks option A: the slot is held for 30 minutes, his old booking is kept");
await click(".demo-slot");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length > 0`));
say(S1, "The request lands on the planner's desk: one click to approve");
await sleep(2500);
await click(".demo-desk button", "Approve");
await think(() => idle());
say(S1, "Rules re-checked, booking confirmed, driver told in his language");
await sleep(3500);
say(S1, "The Dock planner shows the new booking straight away (marked updated)");
await open("/schedule", boardReady);
await scrollBy(420);
await sleep(4500);

// ---- Scenario 2 ---------------------------------------------------------------------------------------------
card("2 · Same booking in Hindi", ["The driver writes in Hindi.", "Watch: same safe slots, replies in Hindi."]);
const S2 = "2 · Hindi conversation";
await open("/simulator?scenario=hindi", "document.querySelector('#driver-message')");
say(S2, "Arjun writes in Hindi: “I'll reach by 11:10, must leave by 13:30”");
await typeAndSend("मैं 11:10 तक पहुँचूँगा, 13:30 तक निकलना है।");
await think(() => waitFor(slotsReady));
say(S2, "Same safe slots as in English; the assistant answers in Hindi");
await sleep(3500);
await click(".demo-slot");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length > 0`));
say(S2, "Planner approves; the confirmation goes back in Hindi");
await click(".demo-desk button", "Approve");
await think(() => idle());
await sleep(3500);

// ---- Scenario 3 ---------------------------------------------------------------------------------------------
card("3 · Two trucks, same time", ["Arjun and Pradeep both reach at 11:10.", "Watch: first to pick wins; the other is refused and offered fresh slots."]);
const S3 = "3 · Two trucks, same time";
await open("/simulator?scenario=rush", "document.querySelector('#driver-message')");
say(S3, "Arjun reports 11:10 and sees the free slots");
await typeAndSend("I will reach at 11:10. Please find me a slot.");
await think(() => waitFor(slotsReady));
await sleep(2000);
say(S3, "Now play a second driver: Pradeep is also late");
await click(".demo-driver", "Pradeep");
await think(() => idle());
await typeAndSend("Traffic jam on the highway, reaching at 11:10. Need a new slot.");
await think(() => waitFor(slotsReady));
say(S3, "Pradeep picks D2 first: it is now held for him");
await click(".demo-slot", "D2");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length > 0`));
await sleep(1500);
say(S3, "Back to Arjun: he tries the same D2 slot");
await click(".demo-driver", "Arjun");
await think(() => waitFor(slotsReady));
await click(".demo-slot", "D2");
await think(() => idle());
say(S3, "Refused (“just taken”) with fresh safe options; no double booking");
await sleep(4000);
await think(() => waitFor(slotsReady));
say(S3, "Arjun takes another safe slot");
await click(".demo-slot");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length > 1`));
say(S3, "The planner approves both from one queue");
await click(".demo-desk button", "Approve");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length === 1`));
await click(".demo-desk button", "Approve");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length === 0`));
await sleep(2000);
say(S3, "Both trucks on the Dock planner, on different doors");
await open("/schedule", boardReady);
await scrollBy(420);
await sleep(4500);

// ---- Scenario 4 ---------------------------------------------------------------------------------------------
card("4 · Nothing safe today → escalate", [
  "Mohammed Salim's fridge (reefer) load arrives late evening.",
  "Only reefer door D5 is under maintenance 18:00–22:00; no unload starts after 21:00.",
  "Watch: no guessing → coordinator case → tomorrow offered → driver says yes.",
]);
const S4 = "4 · Escalation → tomorrow";
await open("/simulator?scenario=tomorrow", "document.querySelector('#driver-message')");
say(S4, "The reefer driver reports a late-evening arrival");
await typeAndSend("I will reach at 20:30 tonight with the reefer load.");
await think(() => waitFor(`__q('.demo-desk button', 'Offer tomorrow').length > 0`));
say(S4, "No safe slot today: a coordinator case opens, with tomorrow's first safe reefer slot");
await sleep(4500);
say(S4, "The coordinator offers tomorrow's slot; nothing is booked until the driver agrees");
await click(".demo-desk button", "Offer tomorrow");
await think(() => idle());
await sleep(2500);
say(S4, "The driver says yes");
await typeAndSend("Yes, tomorrow is fine.");
await think(() => idle());
say(S4, "Booked for tomorrow morning on D5");
await sleep(3500);
say(S4, "Tomorrow's Dock planner already shows it");
await open("/schedule?date=2026-08-05", boardReady);
await scrollBy(420);
await sleep(4500);

// ---- Scenario 5 ---------------------------------------------------------------------------------------------
card("5 · Dock breaks before approval", ["A slot is held, then the dock breaks down.", "Watch: approval is refused; the driver keeps the old booking."]);
const S5 = "5 · Breakdown before approval";
await open("/simulator?scenario=outage", "document.querySelector('#driver-message')");
say(S5, "Driver asks for a replacement slot");
await typeAndSend("I will reach at 11:10. I need a replacement slot.");
await think(() => waitFor(slotsReady));
await click(".demo-slot");
await think(() => waitFor(`__q('.demo-desk button', 'Approve').length > 0`));
say(S5, "What if: the held dock breaks down before the planner decides");
await click(".demo-whatif-btn", "A dock breaks down");
await think(() => idle());
await sleep(1500);
say(S5, "Approval re-checks every rule: refused, old booking kept, driver told");
if (await evaluate(`(()=>{${HELPERS}; return __q('.demo-desk button','Approve').length>0})()`)) {
  await click(".demo-desk button", "Approve");
  await think(() => idle());
}
await sleep(4500);

card("Results", [
  "143 automated tests pass · 10 drivers × 50 rounds → 1 booking each round, 0 double bookings",
  "AI understands · rules decide · people approve · the database referees",
  "Live: setuhaul-ops.vercel.app",
]);
await sleep(300);
recording = false;
await send("Page.stopScreencast");
timeline.end = now();
fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify(timeline, null, 1));
console.log(`frames=${timeline.frames.length} duration=${timeline.end.toFixed(0)}s`);
chrome.kill();
process.exit(0);
