// Smoke test: drives the Editor in headless Chrome over CDP with real pen/touch input and saves screenshots.
// Usage: npm run dev (port 1420), then: node tests/editor-smoke.mjs docs/screenshots
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = process.argv[2];
const URL = "http://localhost:1420/";
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "cdp-"))}`,
  "--no-first-run", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

let ws, seq = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
const results = [];
const check = (name, ok, detail = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(250);
    try { target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${URL}`, { method: "PUT" })).json(); } catch {}
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      d.error ? p.rej(new Error(JSON.stringify(d.error))) : p.res(d.result);
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  const size = async (width, height) => {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
    await sleep(400);
  };
  const reload = async () => { await send("Page.navigate", { url: URL }); await sleep(1500); };
  const strokes = async () => (await sleep(120), evaluate)("Number(document.querySelector('canvas').dataset.strokes)");
  const click = (label) => evaluate(`document.querySelector('[aria-label="${label}"]').click()`);
  // paper → screen mapping (mirrors fitView in App.tsx)
  const geo = () => evaluate(`(() => { const r = document.querySelector('canvas').getBoundingClientRect();
    const land = r.width >= 900, top = land ? 82 : 16;
    const fit = land ? Math.min(r.width * 0.88 / 794, (r.height - top - 16) / 1123) : (r.width - 32) / 794;
    return { left: r.left + (r.width - 794 * fit) / 2, top: r.top + top, fit }; })()`);
  const pen = async (pts, g) => {
    const at = ([x, y]) => ({ x: g.left + x * g.fit, y: g.top + y * g.fit });
    const base = { button: "left", pointerType: "pen", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(pts[0]), ...base, buttons: 1, force: pts[0][2] ?? 0.5 });
    for (const p of pts.slice(1)) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(p), ...base, buttons: 1, force: p[2] ?? 0.5 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(pts.at(-1)), ...base, buttons: 0, force: 0 });
  };
  const range = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
  const cursive = (x0, y0, w) => range(400, (t) => [x0 + t * w + 9 * Math.sin(t * 40), y0 - 10 * Math.cos(t * 40) - 4, 0.35 + 0.55 * Math.abs(Math.sin(t * 13))]);

  async function drawDemo() {
    const g = await geo();
    // title + handwriting lines (black)
    await pen(cursive(110, 150, 380), g);
    await pen(cursive(110, 230, 520), g);
    await pen(cursive(110, 290, 450), g);
    // pressure comparison: light vs heavy
    await pen(range(30, (t) => [110 + t * 240, 360, 0.2]), g);
    await pen(range(30, (t) => [110 + t * 240, 400, 0.9]), g);
    // axes + blue sine (signal)
    await pen([[120, 720, 0.6], [680, 720, 0.6]], g);
    await pen([[150, 560, 0.6], [150, 880, 0.6]], g);
    await click("สีน้ำเงิน");
    await pen(range(80, (t) => [150 + t * 520, 720 - 110 * Math.sin(t * Math.PI * 4) * Math.exp(-t * 1.2), 0.5 + 0.4 * t]), g);
    // red box around a line
    await click("สีแดง");
    const corners = [[95, 200], [650, 200], [650, 250], [95, 250], [95, 200]];
    await pen(corners.slice(1).flatMap(([x, y], i) => range(40, (t) => [corners[i][0] + (x - corners[i][0]) * t, corners[i][1] + (y - corners[i][1]) * t, 0.7])), g);
    // highlighter over first line
    await click("ไฮไลต์");
    await pen(range(20, (t) => [105 + t * 390, 147, 0.5]), g);
    await click("ปากกา");
    await click("สีดำ");
  }

  // ---- landscape 1180×820 ----
  await size(1180, 820);
  await reload();
  check("starts empty", (await strokes()) === 0);
  await drawDemo();
  const drawn = await strokes();
  check("pen strokes drawn", drawn === 10, `(strokes=${drawn})`);

  // AC-GES-01/02: one-finger touch drag pans, adds no stroke
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const tp = (x, y) => [{ x, y, radiusX: 5, radiusY: 5, id: 1 }];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(300, 500) });
  for (let i = 1; i <= 10; i++) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(300 + i * 5, 500 + i * 8) });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  check("touch adds no stroke (palm rejection)", (await strokes()) === drawn);
  // AC-GES-03: two-finger pinch out zooms in, clamped to 400%
  const two = (d) => [{ x: 600 - d, y: 450, radiusX: 5, radiusY: 5, id: 1 }, { x: 600 + d, y: 450, radiusX: 5, radiusY: 5, id: 2 }];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: two(50) });
  for (let d = 60; d <= 400; d += 20) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: two(d) });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const zoomTxt = await evaluate("document.querySelector('[aria-label=\"รีเซ็ตซูม\"]').textContent");
  check("pinch zoom clamps at 400%", zoomTxt === "400%", `(${zoomTxt})`);
  check("pinch adds no stroke", (await strokes()) === drawn);
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await click("รีเซ็ตซูม");

  // AC-EDT-04: undo ×2, redo ×1
  await click("ย้อนกลับ (Undo)"); await click("ย้อนกลับ (Undo)");
  check("undo x2", (await strokes()) === drawn - 2);
  await click("ทำซ้ำ (Redo)"); await click("ทำซ้ำ (Redo)");
  check("redo back", (await strokes()) === drawn);

  // AC-EDT-03: eraser removes only touched stroke, undo restores
  await click("ยางลบ");
  const g = await geo();
  await pen([[230, 400, 0.5], [232, 402, 0.5]], g); // heavy pressure line at y=400
  check("eraser removes 1 stroke", (await strokes()) === drawn - 1);
  await click("ย้อนกลับ (Undo)");
  check("undo restores erased", (await strokes()) === drawn);
  await click("ปากกา");

  // AC-SAV-01: saved within 1.5s and survives reload
  await sleep(1200);
  check("save pill = saved", (await evaluate("document.querySelector('.save-pill').textContent")) === "บันทึกแล้ว");
  await reload();
  check("strokes persist after reload", (await strokes()) === drawn);
  await sleep(300);
  const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await shot("editor-landscape.png");

  // AC-EDT-06 + AC-SAV-02: add page, draw, back immediately, reload
  await click("เพิ่มหน้าใหม่");
  check("page 2 empty", (await strokes()) === 0);
  await pen(cursive(110, 200, 300), await geo());
  await evaluate("[...document.querySelectorAll('.ghost-btn')].find(b => b.textContent.includes('ไลบรารี')).click()");
  await reload();
  check("flush on back keeps page-2 stroke", (await strokes()) === 1);
  await click("หน้าก่อนหน้า");
  check("page 1 intact", (await strokes()) === drawn);
  // drawer + confirm dialog: delete page 2, then delete button disabled at 1 page
  await click("หน้าถัดไป");
  await click("รายการหน้า 2/2");
  await click("ลบหน้า 2");
  await sleep(150);
  check("confirm dialog open", await evaluate("document.querySelector('dialog').open"));
  await evaluate("document.querySelector('.destructive-btn').click()");
  await sleep(150);
  check("page deleted → 1 page", (await evaluate("document.querySelectorAll('.page-list li').length")) === 1);
  check("delete disabled at 1 page", await evaluate("document.querySelector('[aria-label=\"ลบหน้า 1\"]').disabled"));
  await click("ปิด");
  // restore page 2 for the portrait shot
  await click("เพิ่มหน้าใหม่");
  await click("หน้าก่อนหน้า");

  // ---- portrait 820×1180 (light + dark) ----
  await size(820, 1180);
  await shot("editor-portrait.png");
  await click("เมนูเพิ่มเติม");
  await sleep(200);
  await shot("editor-portrait-menu.png");
  await evaluate("[...document.querySelectorAll('.menu-item')].find(b => b.textContent.includes('ธีมมืด')).click()");
  await click("เมนูเพิ่มเติม");
  await sleep(300);
  await shot("editor-portrait-dark.png");
  await evaluate("localStorage.removeItem('cedt-notes:theme')");
} catch (e) {
  results.push("ERROR " + e.message);
} finally {
  console.log(results.join("\n"));
  chrome.kill();
  process.exit(0);
}
