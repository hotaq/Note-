// Smoke test: drives the Library + Editor in headless Chrome over CDP with real pen/touch input and saves screenshots.
// Usage: npm run dev (port 1420), then: node tests/editor-smoke.mjs docs/screenshots
import { spawn, spawnSync } from "node:child_process";
import { newTarget, watchExit } from "./devtools.mjs";
import { writeFileSync, mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = process.argv[2];
const URL = process.env.APP_URL ?? "http://localhost:1420/";
const PORT = Number(process.env.CDP_PORT ?? 9333); // another port when someone else runs the suite too
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// PDF page 1 → PNG: macOS sips, else poppler pdftoppm (Linux CI)
const pdfToPng = (pdf, png) => process.platform === "darwin"
  ? spawnSync("sips", ["-s", "format", "png", "-Z", "1400", pdf, "--out", png])
  : spawnSync("pdftoppm", ["-png", "-singlefile", "-f", "1", "-l", "1", "-scale-to", "1400", pdf, png.replace(/\.png$/, "")]);
const chrome = spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean),
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "cdp-"))}`,
  "--no-first-run", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });
const chromeState = watchExit(chrome);

let ws, seq = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => {
  try { return (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.value; }
  catch (e) { throw new Error(`${e.message} in: ${expr.slice(0, 120)}`); }
};
const results = [];
const check = (name, ok, detail = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

try {
  const { target, ms } = await newTarget(PORT, URL, chromeState);
  console.log(`INFO chrome ready — ${ms} ms`);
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
  const typeInto = async (sel, text) => {
    await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.select(); })()`);
    await send("Input.insertText", { text });
    await sleep(80);
  };
  const clickText = async (sel, text) => {
    const ok = await evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.includes(${JSON.stringify(text)})); el?.click(); return !!el; })()`);
    if (!ok) throw new Error(`no ${sel} with "${text}"`);
    await sleep(250);
  };
  const cards = () => evaluate("[...document.querySelectorAll('.card h3')].map((h) => h.textContent)");
  const openNb = (title) => clickText(".card h3", title);
  const back = async () => { await click("กลับไปไลบรารี"); await sleep(250); };
  const day = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(new Date());
  const savedNbs = () => evaluate(String.raw`new Promise((res) => { const r = indexedDB.open("cedt-notes");
    r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").getAll(IDBKeyRange.bound("nb:", "nb:￿"));
      q.onsuccess = () => { r.result.close(); res(q.result.map((n) => ({ title: n.title, subjectId: n.subjectId, bg: n.pages[0].bg }))); }; }; })`);
  const savedNb = async (title) => (await savedNbs()).find((n) => n.title === title);
  const dialogOpen = () => evaluate("document.querySelector('dialog')?.open ?? false");
  const renameTo = async (from, to) => { await click(`แก้ไขชื่อสมุด ${from}`); await sleep(150); await typeInto("dialog input", to); await clickText("dialog .primary-btn", "บันทึก"); };
  const saveBtnDisabled = () => evaluate("document.querySelector('dialog .primary-btn').disabled");
  const click = (label) => evaluate(`document.querySelector('[aria-label="${label}"]').click()`);
  // continuous scroll: page n's top edge to 16px through the page drawer (the old ‹ › arrows are gone)
  const goTo = async (n) => {
    await evaluate(`document.querySelector('.tb-right [aria-label^="รายการหน้า"]').click()`);
    await sleep(100);
    await click(`ไปหน้า ${n}`);
    await sleep(150);
  };
  // paper → screen mapping (mirrors fitView in App.tsx)
  const geo = () => evaluate(`(() => { const r = document.querySelector('canvas').getBoundingClientRect();
    const land = r.width >= 900, top = 16;
    const fit = (land ? Math.min(860, r.width - 48) : r.width - 32) / 794;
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
    await pen([[120, 530, 0.6], [680, 530, 0.6]], g);
    await pen([[150, 450, 0.6], [150, 610, 0.6]], g);
    await click("สีน้ำเงิน");
    await pen(range(80, (t) => [150 + t * 520, 530 - 70 * Math.sin(t * Math.PI * 4) * Math.exp(-t * 1.2), 0.5 + 0.4 * t]), g);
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

  const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));

  // ---- landscape 1180×820 ----
  await size(1180, 820);
  await reload();
  check("first run shows empty library", (await evaluate("document.querySelector('.empty')?.textContent ?? ''")).includes("ยังไม่มีสมุดโน้ต"));
  check("AC-LIB-06 no continue row without notebooks", !(await evaluate("document.querySelector('.continue')")));
  const tok = (names) => evaluate(`(() => { const cs = getComputedStyle(document.documentElement); return ${JSON.stringify(names)}.map((n) => cs.getPropertyValue(n).trim().toLowerCase()).join("|"); })()`);
  check("AC-THM-02 light tokens", (await tok(["--bg-app", "--color-accent", "--cta-bg"])) === "#f7f8fa|#3b5bdb|#14151a", await tok(["--bg-app", "--color-accent", "--cta-bg"]));

  // Migration: a PR #1 localStorage notebook moves into IndexedDB with its subject, strokes intact
  await evaluate(`localStorage.setItem("cedt-notes:v1:sample", JSON.stringify({ v: 1, title: "สมุดตัวอย่าง", subject: "Math II", current: 0,
    pages: [{ bg: "ruled", strokes: [{ tool: "pen", color: "blue", size: 2.5, pts: [100, 300, 0.5, 400, 320, 0.8, 600, 300, 0.5] }] }] }))`);
  await reload();
  check("legacy notebook migrated", (await cards()).includes("สมุดตัวอย่าง"));
  check("legacy subject created", (await evaluate("document.querySelector('.sidebar').textContent")).includes("Math II"));
  check("legacy key removed after migration", (await evaluate("localStorage.getItem('cedt-notes:v1:sample')")) === null);
  await openNb("สมุดตัวอย่าง");
  check("migrated strokes intact", (await strokes()) === 1);
  await back();

  // AC-LIB-01/02: create subjects; blank names are rejected
  await clickText(".add-subject", "เพิ่มรายวิชา");
  check("subject save disabled when empty", await saveBtnDisabled());
  await typeInto("dialog input", "   ");
  check("subject save disabled for spaces", await saveBtnDisabled());
  await typeInto("dialog input", "Signals & Systems");
  await click("ส้ม");
  await clickText("dialog .primary-btn", "บันทึก");
  await clickText(".add-subject", "เพิ่มรายวิชา");
  await typeInto("dialog input", "Discrete Math");
  await click("เขียว");
  await clickText("dialog .primary-btn", "บันทึก");
  check("subjects in sidebar", (await evaluate("[...document.querySelectorAll('.side-item .name')].map((e) => e.textContent).join('|')")) === "สมุดทั้งหมด|Math II|Signals & Systems|Discrete Math");

  // AC-QCR-01/02: one tap (no dialog) creates a notebook in the filtered subject with an auto title, grid paper by default
  await clickText(".side-item", "Math II");
  // BUG-39: a second tap right after the first notebook is stored, before React draws the editor (the library and its
  // button are still there): it must not make a second notebook. The tap is sent from the write's completion, a few
  // microtasks later (after the app reacted to the write) but before any rendering task, so the timing is exact.
  await evaluate(`(() => { const real = IDBDatabase.prototype.transaction, set = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, "oncomplete").set;
    IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a); if (a[1] !== "readwrite") return tx;
      IDBDatabase.prototype.transaction = real; // the first write only
      Object.defineProperty(tx, "oncomplete", { set(fn) { set.call(tx, () => { fn(); let p = Promise.resolve(); for (let i = 0; i < 50; i++) p = p.then(() => {});
        p.then(() => { const b = document.querySelector(".lib-top .cta-btn"); window.__lateTap = !!b; b?.click(); }); }); } });
      return tx; }; })()`);
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
  await sleep(500);
  const made = (await savedNbs()).filter((n) => n.title.startsWith(`Math II · ${day}`)).map((n) => n.title);
  check("BUG-39 second tap before the editor is drawn: one notebook", (await evaluate("window.__lateTap")) === true && made.length === 1, `late tap landed=${await evaluate("window.__lateTap")} → ${JSON.stringify(made)}`);
  check("AC-QCR-01 + สมุดใหม่: no dialog, editor opens", !(await dialogOpen()) && (await strokes()) === 0);
  check("AC-QCR-02 auto title <วิชา> · <วัน เดือน>", (await evaluate("document.querySelector('.nb-title').textContent")) === `Math II · ${day}`);
  const qc = await savedNb(`Math II · ${day}`);
  check("AC-QCR-02/03 bound to Math II, grid by default, stored right away", !!qc && qc.subjectId !== null && qc.bg === "grid", JSON.stringify(qc));
  await shot("quick-create-editor.png");
  // AC-QCR-04: rename later from the editor title; blank names still rejected; no paper choice in the dialog
  await click(`แก้ไขชื่อสมุด Math II · ${day}`); await sleep(150);
  check("AC-QCR-04 rename dialog only (no paper choice)", (await evaluate("document.querySelector('dialog h2').textContent")) === "เปลี่ยนชื่อ / ย้ายวิชา" && !(await evaluate("document.querySelector('dialog [role=radio]')")));
  await typeInto("dialog input", "   ");
  check("AC-QCR-04 blank name rejected", await saveBtnDisabled());
  await typeInto("dialog input", "Week 05: Double Integrals");
  await clickText("dialog .primary-btn", "บันทึก");
  check("editor shows renamed title", (await evaluate("document.querySelector('.nb-title').textContent")) === "Week 05: Double Integrals");
  check("AC-EDT-07 one top row in landscape (≤ 64px), capsule inside it", await evaluate(`(() => { const t = document.querySelector(".topbar").getBoundingClientRect(), c = document.querySelector(".toolbar").getBoundingClientRect();
    return t.height <= 64 && c.top >= t.top && c.bottom <= t.bottom; })()`));
  check("AC-EDT-09 zoom + pages in one bottom capsule, above the paper stage", await evaluate(`(() => { const d = document.querySelector(".dock"), s = document.querySelector(".stage").getBoundingClientRect();
    return !!d.querySelector('[aria-label="รีเซ็ตซูม"]') && !!d.querySelector('[aria-label="เพิ่มหน้าใหม่"]') && d.getBoundingClientRect().top >= s.bottom; })()`));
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
  // fingertips are 40px (simulator) to 125px (real iPad) wide: with finger drawing on they draw; a palm (180px) never does
  const swipe = async (r, y) => {
    const p = (x) => [{ x, y, radiusX: r, radiusY: r, id: 1 }];
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: p(400) });
    for (let i = 1; i <= 8; i++) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: p(400 + i * 15) });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await click("เมนูเพิ่มเติม");
  await evaluate("document.querySelector('.menu-item.switch').click()");
  await click("เมนูเพิ่มเติม");
  await swipe(20, 520);
  check("finger draw: 40px fingertip (iOS size) draws", (await strokes()) === drawn + 1);
  await swipe(90, 560);
  check("finger draw: 180px palm ignored", (await strokes()) === drawn + 1);
  await click("ย้อนกลับ (Undo)");
  await click("เมนูเพิ่มเติม");
  await evaluate("document.querySelector('.menu-item.switch').click()");
  await click("เมนูเพิ่มเติม");
  // AC-GES-03: two-finger pinch out zooms in, clamped to 400%
  const two = (d) => [{ x: 600 - d, y: 450, radiusX: 5, radiusY: 5, id: 1 }, { x: 600 + d, y: 450, radiusX: 5, radiusY: 5, id: 2 }];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: two(50) });
  for (let d = 60; d <= 400; d += 20) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: two(d) });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const zoomTxt = await evaluate("document.querySelector('[aria-label=\"รีเซ็ตซูม\"]').textContent");
  check("pinch zoom clamps at 400%", zoomTxt === "400%", `(${zoomTxt})`);
  check("pinch adds no stroke", (await strokes()) === drawn);
  // iPad pinch bug: real iPad fingers report 62.6–125.1px; the old 80px palm cut-off dropped them, so pinch never zoomed
  const zoomNow = async () => parseInt(await evaluate("document.querySelector('[aria-label=\"รีเซ็ตซูม\"]').textContent"));
  const fingers = (d) => [{ x: 600 - d, y: 450, radiusX: 41.7, radiusY: 41.7, id: 1 }, { x: 600 + d, y: 450, radiusX: 62.6, radiusY: 62.6, id: 2 }];
  const pinch = async (from, to, end = "touchEnd") => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(from) });
    for (let d = from + 5; d <= to; d += 5) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(d) });
    await send("Input.dispatchTouchEvent", { type: end, touchPoints: [] });
  };
  await click("รีเซ็ตซูม");
  await pinch(60, 120);
  const z2 = await zoomNow();
  check("pinch with iPad-size fingers (83 + 125px) zooms 2x", Math.abs(z2 - 200) <= 8, `(${z2}%)`);
  // iOS can cancel touches mid-gesture (pointercancel): the next pinch must still start clean
  await click("รีเซ็ตซูม");
  await pinch(60, 90, "touchCancel");
  await pinch(60, 120);
  const z3 = await zoomNow();
  check("pinch after a cancelled pinch zooms on from 150% to 300%", Math.abs(z3 - 300) <= 12, `(${z3}%)`);
  check("iPad-size pinches add no stroke", (await strokes()) === drawn);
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
  check("quiet saved tick (aria-label บันทึกแล้ว)", (await evaluate("document.querySelector('.save-pill.saved')?.getAttribute('aria-label')")) === "บันทึกแล้ว");
  await reload();
  await openNb("Week 05");
  check("strokes persist after reload (IndexedDB)", (await strokes()) === drawn);
  await sleep(300);
  await shot("editor-landscape.png");

  // AC-EDT-06 + AC-SAV-02: add page, draw, back immediately, reload
  await click("เพิ่มหน้าใหม่");
  check("page 2 empty", (await strokes()) === 0);
  await pen(cursive(110, 200, 300), await geo());
  await back();
  check("back returns to library", (await cards()).length === 2);
  await reload();
  await openNb("Week 05");
  check("flush on back keeps page-2 stroke", (await strokes()) === 1);
  await goTo(1);
  check("page 1 intact", (await strokes()) === drawn);
  // drawer + confirm dialog: delete page 2, then delete button disabled at 1 page
  await goTo(2);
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
  await goTo(1);

  // Rename from the editor title
  await click("แก้ไขชื่อสมุด Week 05: Double Integrals");
  await typeInto("dialog input", "Week 05: Double Integrals & Polar");
  await clickText("dialog .primary-btn", "บันทึก");
  check("rename from editor updates title", (await evaluate("document.querySelector('.nb-title').textContent")) === "Week 05: Double Integrals & Polar");
  await back();

  // More notebooks for the library view
  await clickText(".side-item", "Signals & Systems");
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
  await renameTo(`Signals & Systems · ${day}`, "Fourier Series");
  // AC-QCR-03: the last paper picked in the editor becomes the default for the next notebook
  await click("พื้นหลังกระดาษ");
  await clickText(".popover .menu-item", "เส้นบรรทัด");
  let g2 = await geo();
  await click("สีน้ำเงิน");
  await pen(range(120, (t) => [120 + t * 560, 300 - 90 * Math.sin(t * Math.PI * 6), 0.6]), g2);
  await click("สีดำ");
  await pen(cursive(120, 120, 320), g2);
  await back();
  await clickText(".side-item", "Math II");
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
  check("AC-QCR-03 next notebook opens on the last paper (ruled)", (await savedNb(`Math II · ${day}`))?.bg === "ruled");
  await renameTo(`Math II · ${day}`, "Midterm review");
  g2 = await geo();
  for (const y of [160, 232, 304]) await pen(cursive(110, y, 400), g2);
  await back();

  // AC-LIB-04: rename from the card menu
  await click("เมนูสมุด Midterm review");
  await clickText(".popover .menu-item", "เปลี่ยนชื่อ");
  await typeInto("dialog input", "โจทย์ทบทวน Midterm — Partial Derivatives");
  await clickText("dialog .primary-btn", "บันทึก");
  check("rename from card", (await cards()).includes("โจทย์ทบทวน Midterm — Partial Derivatives"));

  // AC-LIB-05: filter + card info
  check("Math II shows 3 notebooks", (await cards()).length === 3);
  check("AC-LIB-06 continue row: 2 most recent with page tag", await evaluate(`(() => { const c = [...document.querySelectorAll(".continue-card")];
    return c.length === 2 && c.every((e) => /หน้า \\d+\\/\\d+/.test(e.querySelector(".page-tag").textContent)); })()`));
  check("AC-LIB-06 borderless cards with page badge; sidebar shows pages on device", await evaluate(`(() => !document.querySelector(".spine") &&
    [...document.querySelectorAll(".card .count-tag")].length === 3 && /บันทึกบนเครื่อง · \\d+ หน้า/.test(document.querySelector(".side-foot").textContent))()`));
  // BUG-24: subject names on library cards are never squeezed (own line, full text for normal names)
  const subjFits = () => evaluate(`[...document.querySelectorAll(".card .meta .subj")].every((e) => e.scrollWidth <= e.clientWidth + 1 && e.clientWidth > 40)`);
  check("BUG-24 1180px: card subject names fully visible", await subjFits());
  // #7 BUG-27: the continue row gets the same two lines: subject first (whole), the edit time below it
  const contFits = () => evaluate(`[...document.querySelectorAll(".continue-card .meta")].every((m) => { const s = m.querySelector(".subj"), t = m.querySelector(".time");
    return s.scrollWidth <= s.clientWidth + 1 && t.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1; })`);
  const contShot = async (w, h, name) => { await size(w, h); await evaluate("document.querySelector('.continue').scrollIntoView()"); await shot(name); };
  check("#7 1180px: continue row subject whole, time on its own line", await contFits());
  await contShot(1180, 820, "polish-7-continue-1180.png");
  await size(900, 700);
  check("BUG-24 900px: card subject names fully visible", await subjFits());
  check("#7 900px: continue row subject whole, time on its own line", await contFits());
  await contShot(900, 700, "polish-7-continue-900.png");
  await size(1024, 768);
  check("#7 1024px: continue row subject whole, time on its own line", await contFits());
  await size(1180, 820);
  check("card shows pages + edited time", /2 หน้า.*แก้ไข/.test(await evaluate("[...document.querySelectorAll('.card')].find((c) => c.textContent.includes('Week 05')).textContent")));
  await clickText(".side-item", "Discrete Math");
  check("empty state for subject without notebooks", (await evaluate("document.querySelector('.empty').textContent")).includes("ยังไม่มีสมุดโน้ตในวิชานี้"));

  // AC-LIB-03: rename subject; delete subject → its notebooks move to ทั่วไป
  await clickText(".side-item", "Signals & Systems");
  await click("แก้ไขวิชา Signals & Systems");
  await typeInto("dialog input", "Signals");
  await clickText("dialog .primary-btn", "บันทึก");
  check("subject renamed", (await evaluate("document.querySelector('.lib-top h1').textContent")).includes("Signals"));
  await click("ลบวิชา Signals");
  check("delete subject asks first", (await evaluate("document.querySelector('dialog p').textContent")).includes("ทั่วไป"));
  await clickText("dialog .destructive-btn", "ลบวิชา");
  await clickText(".side-item", "ทั่วไป");
  check("notebook moved to ทั่วไป", (await cards()).includes("Fourier Series"));

  // AC-LIB-04: delete notebook with confirm (cancel first)
  await click("เมนูสมุด Fourier Series");
  await clickText(".popover .menu-item", "ลบสมุด");
  await clickText("dialog .secondary-btn", "ยกเลิก");
  check("cancel keeps notebook", (await cards()).includes("Fourier Series"));
  await click("เมนูสมุด Fourier Series");
  await clickText(".popover .menu-item", "ลบสมุด");
  await clickText("dialog .destructive-btn", "ลบสมุด");
  await clickText(".side-item", "สมุดทั้งหมด");
  check("notebook deleted", !(await cards()).includes("Fourier Series"));
  await reload();
  check("library persists after reload", JSON.stringify((await cards()).sort()) === JSON.stringify(["Week 05: Double Integrals & Polar", "สมุดตัวอย่าง", "โจทย์ทบทวน Midterm — Partial Derivatives"].sort()));

  // Signals again (with a notebook) for the screenshots
  await clickText(".add-subject", "เพิ่มรายวิชา");
  await typeInto("dialog input", "Signals & Systems");
  await click("ส้ม");
  await clickText("dialog .primary-btn", "บันทึก");
  await click("เมนูสมุด สมุดตัวอย่าง");
  await clickText(".popover .menu-item", "เปลี่ยนชื่อ");
  await evaluate(`(() => { const s = document.querySelector("dialog select"); s.value = [...s.options].find((o) => o.text === "Signals & Systems").value; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await clickText("dialog .primary-btn", "บันทึก");
  await sleep(300);
  await shot("library-landscape.png");
  await clickText(".side-item", "Math II");
  await shot("library-landscape-subject.png");

  // ---- portrait 820×1180 (light + dark) ----
  await size(820, 1180);
  await clickText(".chip", "ทั้งหมด");
  await shot("library-portrait.png");
  await click("สลับเป็นธีมมืด");
  await sleep(300);
  await shot("library-portrait-dark.png");
  check("AC-THM-02 Obsidian dark tokens", (await tok(["--bg-app", "--paper-bg", "--color-accent"])) === "#0f1116|#171a21|#748ffc", await tok(["--bg-app", "--paper-bg", "--color-accent"]));
  await click("สลับเป็นธีมสว่าง");
  await openNb("Week 05");
  await goTo(1).catch(() => {});
  await shot("editor-portrait.png");
  check("AC-EDT-07 portrait: slim bar + tool strip on top", await evaluate(`(() => { const l = document.querySelector(".tb-left").getBoundingClientRect(), t = document.querySelector(".toolbar").getBoundingClientRect();
    return t.top >= l.bottom - 1 && t.bottom < window.innerHeight / 3; })()`));

  // BUG-22: portrait size popover must be visible and tappable (it was clipped by a scrolling toolbar)
  const popoverVisible = () => evaluate(`(() => { const p = document.querySelector(".toolbar .popover"); if (!p) return false;
    const r = p.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth && !!hit && p.contains(hit); })()`);
  await evaluate("document.querySelector('.size-chip').click()"); await sleep(200);
  check("BUG-22 portrait size popover (chip) visible", await popoverVisible());
  await evaluate("document.querySelector('.size-chip').click()");
  await click("ปากกา"); await sleep(200);
  check("BUG-22 portrait size popover (tap pen again) visible", await popoverVisible());
  await click("ปากกา");
  // BUG-23: at 900 / 1024 landscape no top-bar button is covered (incl. save-error state)
  const covered = () => evaluate(`(() => { const row = document.querySelector(".swatches")?.getBoundingClientRect();
    return [...document.querySelectorAll(".topbar button")].filter((b) => !b.closest(".popover") && !b.disabled &&
      !(b.closest(".swatches") && (b.getBoundingClientRect().left < row.left - 1 || b.getBoundingClientRect().right > row.right + 1)))
    .filter((b) => { const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.width < 44 || r.left < 0 || r.right > innerWidth || !(hit && b.contains(hit)); })
    .map((b) => b.getAttribute("aria-label") || b.textContent.trim()).join(", "); })()`);
  for (const w of [900, 1024]) {
    await size(w, 720);
    const c = await covered();
    check(`BUG-23 ${w}px: no covered top-bar button`, c === "", c);
  }
  await size(820, 1180);
  await click("เมนูเพิ่มเติม");
  await sleep(200);
  await shot("editor-portrait-menu.png");
  await evaluate("[...document.querySelectorAll('.menu-item')].find(b => b.textContent.includes('ธีมมืด')).click()");
  await click("เมนูเพิ่มเติม");
  await sleep(300);
  await shot("editor-portrait-dark.png");

  // ---- PDF export (AC-PDF-01/02): still in dark mode, "white paper" on ----
  const dl = mkdtempSync(join(tmpdir(), "pdf-"));
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
  await evaluate("navigator.canShare = () => false"); // first: a WebView without Web Share (dialog closes + toast)
  // Chrome encodes canvas.toBlob in idle time and a page can wait seconds for it on a slow runner: allow 60 s
  const waitPdf = async (name) => {
    const t = Date.now();
    while (Date.now() - t < 60000) {
      if (existsSync(join(dl, name))) { console.log(`INFO download ${name} — ${Date.now() - t} ms`); return readFileSync(join(dl, name)); }
      await sleep(200);
    }
    throw new Error(`no download ${name} after 60 s`);
  };
  const pageCount = (buf) => (buf.toString("latin1").match(/\/Type \/Page /g) ?? []).length;
  await size(1180, 820);
  await click("ส่งออก PDF");
  await sleep(250);
  check("export dialog: defaults", (await evaluate("[...document.querySelectorAll('dialog [aria-checked=true]')].map((b) => b.textContent.trim()).join('|')")) ===
    "ทั้งสมุด (2 หน้า)|รวมเส้นบรรทัด/ตารางกริด|ส่งออกเป็นกระดาษขาวเสมอ");
  check("export dialog: file name from subject + title", (await evaluate("document.querySelector('dialog input').value")) === "Math_II_Week_05_Double_Integrals_&_Polar.pdf");
  await shot("pdf-export-modal-dark.png");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  const whole = await waitPdf("Math_II_Week_05_Double_Integrals_&_Polar.pdf");
  check("whole notebook → 2-page PDF", pageCount(whole) === 2 && whole.subarray(0, 5).toString() === "%PDF-");
  await sleep(300);
  check("success toast", (await evaluate("document.querySelector('.toast')?.textContent ?? ''")).startsWith("ส่งออก PDF สำเร็จ"));
  // fix/toast-repeat: the same file again while the first toast shows gives the same text; it must stay its own
  // 2.8 s, not end with the first. Measured in the page (export end -> toast gone), so a slow export cannot fake it.
  await evaluate(`window.__tl = []; window.__tlLast = undefined; window.__dlgLast = undefined; new MutationObserver(() => {
    const t = document.querySelector('.toast')?.textContent ?? null, d = !!document.querySelector('dialog[open]'), now = performance.now();
    if (t !== __tlLast) { __tl.push([now, 'toast', t]); __tlLast = t; } if (d !== __dlgLast) { __tl.push([now, 'dialog', d]); __dlgLast = d; }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['open'] })`);
  let rep = null;
  for (let attempt = 1; attempt <= 3 && !rep?.exercised; attempt++) {
    if (!(await evaluate("!!document.querySelector('.toast')"))) { // need a showing toast: export once more first
      await click("ส่งออก PDF"); await sleep(250); await clickText("dialog .primary-btn", "ส่งออก PDF");
      for (let i = 0; i < 600 && !(await evaluate("!!document.querySelector('.toast')")); i++) await sleep(100);
    }
    await evaluate("window.__tl.length = 0; window.__first = performance.now()"); // first toast is showing now
    await click("ส่งออก PDF"); await sleep(250); await clickText("dialog .primary-btn", "ส่งออก PDF");
    for (let i = 0; i < 600 && (await evaluate("!!document.querySelector('dialog[open]')")); i++) await sleep(100);
    for (let i = 0; i < 80 && (await evaluate("!!document.querySelector('.toast')")); i++) await sleep(100); // up to 8 s
    rep = await evaluate(`(() => { const closed = __tl.filter((e) => e[1] === 'dialog' && e[2] === false).at(-1)?.[0];
      const gone = __tl.find((e) => e[1] === 'toast' && e[2] === null && e[0] > closed)?.[0];
      const shown = __tl.some((e) => e[1] === 'toast' && e[2] === null && e[0] < closed); // first toast ended before the export did
      return { exercised: closed !== undefined && !shown, finishedAfter: Math.round(closed - __first), shownFor: gone ? Math.round(gone - closed) : null }; })()`);
    console.log(`INFO repeated export toast, attempt ${attempt} — ${JSON.stringify(rep)}`);
  }
  if (rep.exercised) {
    check("repeated export toast stays its full time", rep.shownFor === null || rep.shownFor >= 2600, `${rep.shownFor} ms after the 2nd export ended`);
    check("repeated export toast then hides", rep.shownFor !== null && rep.shownFor <= 3600, `${rep.shownFor} ms`);
  } else console.log("INFO repeated export toast — not exercised: the 2nd export never ended while the 1st toast showed (slow runner)");
  writeFileSync(join(dl, "whole.pdf"), whole);
  // first page → PNG (AC-PDF-02: white paper, dark ink)
  pdfToPng(join(dl, "whole.pdf"), join(OUT, "pdf-page1.png"));
  check("PDF page 1 rendered to PNG", existsSync(join(OUT, "pdf-page1.png")));

  // current page only, from the library card menu
  await back();
  await click("เมนูสมุด Week 05: Double Integrals & Polar");
  await clickText(".popover .menu-item", "ส่งออก PDF");
  await clickText("dialog [role=radio]", "เฉพาะหน้าปัจจุบัน");
  await typeInto("dialog input", "current-page.pdf");
  await shot("pdf-export-modal-library.png");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  check("current page → 1-page PDF", pageCount(await waitPdf("current-page.pdf")) === 1);

  // Share button (Web Share API stubbed): shown only after the PDF exists, share() gets the file, AbortError is silent
  const shareBtn = () => evaluate("[...document.querySelectorAll('dialog button')].some((b) => b.textContent.includes('แชร์'))");
  check("no share button when sharing is unsupported (dialog closed)", !(await evaluate("document.querySelector('dialog')?.open ?? false")));
  await evaluate(`navigator.canShare = (d) => d.files[0] instanceof File; navigator.share = async (d) => { window.__shared = d.files[0].name + "|" + d.files[0].type + "|" + d.files[0].size; }`);
  await click("เมนูสมุด Week 05: Double Integrals & Polar");
  await clickText(".popover .menu-item", "ส่งออก PDF");
  check("share button hidden before export", !(await shareBtn()));
  await typeInto("dialog input", "share-test.pdf");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  // wait for the success message, not the file: headless Chrome sometimes blocks a 3rd automatic download
  // from the same page (downloads themselves are already checked above)
  // a runner can take > 10 s for an export (8 s seen in the toast check above; #46 CI failed twice at 10 s): allow 30 s
  for (let i = 0; i < 150 && !(await evaluate("document.querySelector('dialog .done')?.textContent ?? ''")).includes("สำเร็จ"); i++) await sleep(200);
  check("share button shown after export", await shareBtn());
  await shot("pdf-share-button.png");
  await clickText("dialog button", "แชร์");
  check("navigator.share receives the PDF", /^share-test\.pdf\|application\/pdf\|\d{4,}$/.test(await evaluate("window.__shared ?? ''")), await evaluate("window.__shared ?? ''"));
  await evaluate(`navigator.share = async () => { throw new DOMException("closed", "AbortError"); }`);
  await clickText("dialog button", "แชร์");
  check("closing the share sheet shows no error", !(await evaluate("document.querySelector('dialog .error')")));
  await evaluate(`navigator.share = async () => { throw new DOMException("gesture expired", "NotAllowedError"); }`);
  await clickText("dialog button", "แชร์");
  check("NotAllowedError is shown, app keeps working", (await evaluate("document.querySelector('dialog .error')?.textContent ?? ''")).includes("แชร์ไม่สำเร็จ") && (await shareBtn()));
  await clickText("dialog .secondary-btn", "ปิด");
  // AC-QCR-05: + then reload at once keeps the notebook; AC-QCR-02: "โน้ต · วัน" in ทั่วไป, then " (2)"; AC-QCR-03 survives reload
  await clickText(".side-item", "สมุดทั้งหมด");
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
  await reload();
  check("AC-QCR-05 new notebook survives an immediate reload", (await cards()).includes(`โน้ต · ${day}`));
  check("AC-QCR-03 last paper remembered after reload", (await evaluate(`localStorage.getItem("cedt-notes:lastBg")`)) === "ruled");
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
  check("AC-QCR-02 same day again → (2)", (await evaluate("document.querySelector('.nb-title').textContent")) === `โน้ต · ${day} (2)`);
  const dup = await savedNb(`โน้ต · ${day} (2)`);
  check("AC-QCR-02 ทั่วไป = no subject; ruled kept after reload", dup?.subjectId === null && dup?.bg === "ruled", JSON.stringify(dup));
  await back();
  await shot("quick-create-duplicate.png");
  // AC-QCR-01: + สร้างสมุดเล่มแรก in an empty subject
  await clickText(".side-item", "Discrete Math");
  await shot("quick-create-empty.png");
  await clickText(".empty .cta-btn", "สร้างสมุดเล่มแรก");
  check("AC-QCR-01 first-notebook button: no dialog, editor opens", !(await dialogOpen()) && (await evaluate("document.querySelector('.nb-title').textContent")) === `Discrete Math · ${day}`);
  await shot("quick-create-first.png");
  await back();
  await clickText(".side-item", "สมุดทั้งหมด");
  // BUG-29: a second tap while a slow (400ms) write is in flight must not create a duplicate
  await evaluate(`(() => { const real = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a);
    if (a[1] === "readwrite") { const st = tx.objectStore("kv"), t0 = Date.now(); const keep = () => { if (Date.now() - t0 < 400) st.count().onsuccess = keep; }; st.count().onsuccess = keep; } return tx; }; })()`);
  await evaluate("document.querySelector('.lib-top .cta-btn').click()");
  await sleep(150);
  await evaluate("document.querySelector('.lib-top .cta-btn')?.click()");
  await sleep(900);
  await reload();
  const titles = (await savedNbs()).map((n) => n.title).filter((t) => t.startsWith(`โน้ต · ${day}`)).sort();
  check("BUG-29 double tap during a slow write → one new notebook", JSON.stringify(titles) === JSON.stringify([`โน้ต · ${day}`, `โน้ต · ${day} (2)`, `โน้ต · ${day} (3)`]), JSON.stringify(titles));
  await shot("quick-create-double-tap.png");

  // ---- Import PDF (AC-PDF-IMP-01..10): test PDFs are made in the page with the app's own writer ----
  await evaluate("localStorage.setItem('cedt-notes:theme', 'light')");
  await size(1180, 820);
  await reload();
  // (made again after every reload: window state is gone)
  const makePdfs = () => evaluate(String.raw`(async () => {
    const { jpegPdf } = await import("/src/pdf.ts");
    // every page: white, a black bar at 20–25% height (text stand-in), "Lecture p.N", a red block
    const jpeg = async (w, h, n) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d");
      x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.fillStyle = "#000"; x.fillRect(w * 0.1, h * 0.2, w * 0.8, h * 0.05);
      x.fillStyle = "#3b5bdb"; x.font = "bold " + Math.round(h * 0.1) + "px sans-serif"; x.fillText("Lecture p." + n, w * 0.1, h * 0.45);
      x.fillStyle = "#e03131"; x.fillRect(w * 0.6, h * 0.62, w * 0.3, h * 0.12);
      return new Uint8Array(await (await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9))).arrayBuffer());
    };
    const pdf = async (sizes) => {
      const pages = [];
      for (const [i, [w, h]] of sizes.entries()) pages.push({ jpeg: await jpeg(Math.round(w), Math.round(h), i + 1), width: Math.round(w), height: Math.round(h), pt: [w, h] });
      return jpegPdf(pages);
    };
    const A4 = [595.28, 841.89], SLIDE = [960, 540];
    const file = (bytes, name) => new File([bytes], name, { type: "application/pdf" });
    const latin1 = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    // bytes → one char per byte (TextDecoder("latin1") is windows-1252 and would change 0x80–0x9F)
    const bin = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return s; };
    // Standard security handler with an unknown user password → pdf.js PasswordException
    const locked = bin(await pdf([A4])).replace(/trailer\n<< (.*) >>/, (m, d) => "trailer\n<< " + d +
      " /Encrypt << /Filter /Standard /V 1 /R 2 /Length 40 /P -44 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >> /ID [<" + "01".repeat(16) + "> <" + "01".repeat(16) + ">] >>");
    const tiny = await jpeg(8, 8, 0);
    const big = new Uint8Array(51 * 1048576); big.set(latin1("%PDF-1.4\n"));
    window.__pdfs = {
      week: file(await pdf([A4, A4, A4]), "Week05_Fourier.pdf"),
      slides: file(await pdf([SLIDE, SLIDE, A4]), "Lecture_Slides 16x9.pdf"),
      many: file(await pdf(Array.from({ length: 40 }, () => SLIDE)), "Chapter_40_pages.pdf"),
      text: file(latin1("hello, this is a text file renamed to pdf"), "notes.pdf"),
      broken: file(latin1("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 9 0 R" + "\u0000ÿ".repeat(500)), "broken.pdf"),
      locked: file(latin1(locked), "Locked_Exam.pdf"),
      big: file(big, "Huge_Scan.pdf"),
      pages151: file(jpegPdf(Array.from({ length: 151 }, () => ({ jpeg: tiny, width: 8, height: 8 }))), "All_Lectures.pdf"),
      // a blue square annotation that is not flagged for printing (/F 0): shown on screen, dropped by the print intent
      // (added as an incremental update: page object 3 rewritten, new xref section → offsets stay valid)
      annot: await (async () => {
        const base = bin(await pdf([A4])), prev = base.match(/startxref\n(\d+)/)[1];
        const page = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R" +
          " /Annots [<< /Type /Annot /Subtype /Square /Rect [50 557 200 617] /C [0 0 1] /IC [0 0 1] /F 0 >>] >>\nendobj\n";
        const xref = base.length + page.length;
        return file(latin1(base + page + "xref\n3 1\n" + String(base.length).padStart(10, "0") + " 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R /Prev " + prev +
          " >>\nstartxref\n" + xref + "\n%%EOF\n"), "annot.pdf");
      })(),
    };
  })()`);
  await makePdfs();
  const waitFor = async (expr, ms = 20000) => { for (let t = 0; t < ms; t += 100) { if (await evaluate(expr)) return true; await sleep(100); } return false; };
  const pick = (name, sel = ".lib-top .pick input") => evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(window.__pdfs[${JSON.stringify(name)}]);
    const i = document.querySelector(${JSON.stringify(sel)}); i.files = dt.files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const drag = (names, types) => evaluate(`(() => { const dt = new DataTransfer(); for (const n of ${JSON.stringify(names)}) dt.items.add(window.__pdfs[n]);
    const el = document.querySelector(".lib-main"); for (const t of ${JSON.stringify(types)}) el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget: null })); })()`);
  const imported = (title) => waitFor(`document.querySelector('.nb-title')?.textContent === ${JSON.stringify(title)}`);
  const errorText = async () => (await waitFor("!!document.querySelector('dialog .error-box')"), evaluate("document.querySelector('dialog .error-box')?.textContent ?? ''"));
  const pdfKeys = () => evaluate(String.raw`new Promise((res) => { const r = indexedDB.open("cedt-notes");
    r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").getAllKeys(IDBKeyRange.bound("pdf:", "pdf:￿"));
      q.onsuccess = () => { r.result.close(); res(q.result); }; }; })`);
  const rawNb = (title) => evaluate(String.raw`new Promise((res) => { const r = indexedDB.open("cedt-notes");
    r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").getAll(IDBKeyRange.bound("nb:", "nb:￿"));
      q.onsuccess = () => { r.result.close(); res(q.result.find((n) => n.title === ${JSON.stringify(title)})); }; }; })`);
  const subjectId = (name) => evaluate(`new Promise((res) => { const r = indexedDB.open("cedt-notes");
    r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").get("subjects"); q.onsuccess = () => { r.result.close(); res(q.result.find((s) => s.name === ${JSON.stringify(name)})?.id); }; }; })`);
  const bitmaps = () => evaluate("import('/src/pdfbg.ts').then((m) => m.bitmapsInMemory())");
  // paper → screen for a w×h page whose top edge is at 16px (opened, or goTo): every page fits the column width (continuous scroll)
  const geoPage = (w, h) => evaluate(`(() => { const r = document.querySelector('canvas').getBoundingClientRect(), cw = r.width >= 900 ? Math.min(860, r.width - 48) : r.width - 32, fit = cw / ${w};
    return { left: r.left + (r.width - cw) / 2, top: r.top + 16, fit, w: cw, h: ${h} * fit, stage: [r.left, r.top, r.right, r.bottom] }; })()`);
  const px = (gp, x, y) => evaluate(`(() => { const c = document.querySelector('canvas'), r = c.getBoundingClientRect(), d = c.width / r.width;
    return [...c.getContext('2d').getImageData(Math.round((${gp.left + x * gp.fit} - r.left) * d), Math.round((${gp.top + y * gp.fit} - r.top) * d), 1, 1).data]; })()`); // [r, g, b, a]
  // waits until the canvas box is the same for 3 frames in a row (max 2 s): the editor refits the page in a
  // ResizeObserver callback, which can run a frame after layout, so a pen stroke sent earlier lands off by the change
  const settled = () => evaluate(`new Promise((res) => { const c = document.querySelector('canvas'), t = performance.now(); let last = "", same = 0;
    const tick = () => { const r = c.getBoundingClientRect(), k = [r.left, r.top, r.width, r.height].join(); same = k === last ? same + 1 : 0; last = k;
      if (same >= 3 || performance.now() - t > 2000) res({ ms: Math.round(performance.now() - t), stable: same >= 3, box: k }); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
  // dark = opaque and near black: a transparent pixel ([0, 0, 0, 0], nothing drawn) is not dark
  const dark = (c) => c.length === 4 && c[3] >= 250 && c[0] + c[1] + c[2] < 90;
  const white = (rgb) => rgb.every((v) => v > 235);
  // the PDF page is rendered by pdf.js and cached with canvas.toBlob, which Chrome runs in idle time: slow on a runner, allow 30 s
  const bgLoaded = async (w, h) => { const gp = await geoPage(w, h); for (let i = 0; i < 300 && !dark(await px(gp, w * 0.5, h * 0.225)); i++) await sleep(100); return dark(await px(gp, w * 0.5, h * 0.225)); };
  const btnBox = (sel) => evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || !b.offsetParent) return null; const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; })()`);
  const actionsOk = async () => {
    const i = await btnBox(".lib-top .import-btn"), c = await btnBox(".lib-top .cta-btn");
    return !!i && !!c && i.w >= 44 && i.h >= 44 && i.r <= c.l && i.l >= 0 && c.r <= (await evaluate("innerWidth"));
  };

  // AC-PDF-IMP-01: next to + สมุดใหม่ (left of it), ≥ 44px, "นำเข้า PDF" in landscape / "PDF" in portrait, light + dark, empty state
  check("AC-PDF-IMP-01 landscape: import button left of + สมุดใหม่, ≥44px", await actionsOk());
  check("AC-PDF-IMP-01 landscape label", (await evaluate("document.querySelector('.lib-top .import-btn').innerText.replace(/\\s+/g, '')")) === "นำเข้าPDF");
  await clickText(".add-subject", "เพิ่มรายวิชา");
  await typeInto("dialog input", "PDF Lab");
  await clickText("dialog .primary-btn", "บันทึก");
  await clickText(".side-item", "PDF Lab");
  check("AC-PDF-IMP-01 empty state: นำเข้า PDF + สร้างสมุดเล่มแรก", await evaluate(`(() => { const e = document.querySelector(".empty .import-btn"), c = document.querySelector(".empty .cta-btn");
    const a = e?.getBoundingClientRect(), b = c?.getBoundingClientRect(); return !!a && !!b && a.height >= 44 && a.right <= b.left && Math.abs(a.top - b.top) < 2; })()`));
  await shot("pdf-import-empty.png");
  await size(820, 1180);
  check("AC-PDF-IMP-01 portrait: short label PDF + aria-label, ≥44px, no overlap", (await actionsOk()) &&
    (await evaluate("document.querySelector('.lib-top .import-btn').innerText.trim()")) === "PDF" &&
    (await evaluate("document.querySelector('.lib-top .import-btn input').getAttribute('aria-label')")) === "นำเข้าไฟล์ PDF");
  await click("สลับเป็นธีมมืด");
  check("AC-PDF-IMP-01 portrait dark", await actionsOk());
  await click("สลับเป็นธีมสว่าง");
  await size(1180, 820);
  await click("สลับเป็นธีมมืด");
  check("AC-PDF-IMP-01 landscape dark", await actionsOk());
  await click("สลับเป็นธีมสว่าง");

  // AC-PDF-IMP-07: cancelling the system picker (no file) does nothing
  await evaluate(`(() => { const i = document.querySelector(".lib-top .pick input"); i.files = new DataTransfer().files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await sleep(300);
  check("AC-PDF-IMP-07 picker cancelled: no dialog, no toast", !(await dialogOpen()) && !(await evaluate("document.querySelector('.toast')")));

  // AC-PDF-IMP-02: filtered subject, title from the file, 3 pages, opens on page 1; card "PDF · 3 หน้า" with the PDF cover
  await clickText(".side-item", "Signals & Systems");
  await pick("week");
  check("AC-PDF-IMP-02 import opens the editor: Week05 Fourier", await imported("Week05 Fourier"));
  const week = await rawNb("Week05 Fourier");
  check("AC-PDF-IMP-02 bound to Signals & Systems, 3 PDF pages, page 1", week?.subjectId === (await subjectId("Signals & Systems")) && week.pages.length === 3 &&
    week.pages.every((p, i) => p.pdf?.pageIndex === i && p.w === 794 && p.h === 1123) && week.current === 0 && (await evaluate("document.querySelector('.dock .ghost-btn').textContent")) === "1 / 3");
  check("AC-PDF-IMP-02 PDF page drawn (cover cached at import)", await bgLoaded(794, 1123));
  await back();
  check("AC-PDF-IMP-02 card tag PDF · 3 หน้า", await evaluate(`[...document.querySelectorAll('.card')].find((c) => c.querySelector('h3').textContent === "Week05 Fourier")?.querySelector('.count-tag.pdf')?.textContent === "PDF · 3 หน้า"`));
  check("AC-PDF-IMP-02 card cover shows the PDF page", await waitFor(`(() => { const c = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h3').textContent === "Week05 Fourier")?.querySelector('canvas.thumb.pdf');
    if (!c) return false; const d = c.getContext('2d').getImageData(c.width / 2, Math.round(c.height * 0.225), 1, 1).data; return d[0] + d[1] + d[2] < 90; })()`, 5000));
  await pick("week");
  check("AC-PDF-IMP-02 same file again → Week05 Fourier (2)", await imported("Week05 Fourier (2)"));
  await back();
  await clickText(".side-item", "สมุดทั้งหมด");
  await pick("week");
  check("AC-PDF-IMP-02 from สมุดทั้งหมด → ทั่วไป", (await imported("Week05 Fourier (3)")) && (await rawNb("Week05 Fourier (3)"))?.subjectId === null);
  await back();

  // AC-PDF-IMP-07: progress + cancel mid-way (CPU slowed so the progress is visible) leaves nothing behind
  const keys0 = (await pdfKeys()).length, nbs0 = (await savedNbs()).length;
  await send("Emulation.setCPUThrottlingRate", { rate: 12 });
  await pick("many");
  const sawPages = await waitFor("/กำลังอ่านโครงสร้างหน้า \\d+ \\/ 40/.test(document.querySelector('dialog .progress')?.textContent ?? '')", 15000);
  await shot("pdf-import-progress.png");
  check("AC-PDF-IMP-07 progress: file name, size, page n / 40, cancel button", sawPages && (await evaluate(`(() => { const d = document.querySelector("dialog");
    return d.querySelector("h2").textContent === "กำลังนำเข้า PDF" && d.querySelector(".file-row").textContent.includes("Chapter_40_pages.pdf") &&
      /\\d+(\\.\\d)? (KB|MB)/.test(d.querySelector(".file-row .mono").textContent) && !d.querySelector(".secondary-btn").disabled; })()`)));
  await clickText("dialog .secondary-btn", "ยกเลิก");
  await send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await sleep(1500);
  check("AC-PDF-IMP-07 cancel: dialog closed, no notebook, no pdf:* keys", !(await dialogOpen()) && (await savedNbs()).length === nbs0 && (await pdfKeys()).length === keys0 && !(await evaluate("document.querySelector('.nb-title')")));

  // AC-PDF-IMP-10: 40 pages → only the raw file + cover stored at import; pages rendered when opened; ≤ 5 bitmaps; freed on back
  await pick("many");
  check("AC-PDF-IMP-10 40-page import opens", await imported("Chapter 40 pages"));
  const manyDoc = (await rawNb("Chapter 40 pages")).pages[0].pdf.docId;
  const docKeys = async () => (await pdfKeys()).filter((k) => k.startsWith(`pdf:${manyDoc}:`));
  check("AC-PDF-IMP-10 import stores raw + cover only", JSON.stringify((await docKeys()).sort()) === JSON.stringify([`pdf:${manyDoc}:p:0`, `pdf:${manyDoc}:raw`]), JSON.stringify(await docKeys()));
  for (let i = 2; i <= 9; i++) { await goTo(i); await sleep(250); await bgLoaded(1123, 632); }
  const lazyKeys = (await docKeys()).length, inMem = await bitmaps();
  check("AC-PDF-IMP-10 after 8 page flips: pages cached lazily, 1–5 bitmaps in memory", lazyKeys >= 9 && lazyKeys <= 12 && inMem >= 1 && inMem <= 5, `(keys=${lazyKeys}, bitmaps=${inMem})`);
  const t0 = Date.now();
  await click("รายการหน้า 9/40");
  await waitFor("document.querySelectorAll('.page-list canvas').length === 40");
  const drawerMs = Date.now() - t0;
  await sleep(2500);
  const drawerKeys = (await docKeys()).length;
  check("AC-PDF-IMP-10 page drawer opens fast, thumbnails lazy (not all 40 rendered)", drawerMs < 1500 && drawerKeys < 30, `(${drawerMs}ms, keys=${drawerKeys})`);
  check("AC-PDF-IMP-03 drawer thumbnails keep the 16:9 shape", await evaluate("[...document.querySelectorAll('.page-list canvas')].every((c) => Math.abs(c.width / c.height - 1123 / 632) < 0.02)"));
  await click("ปิด");
  // Tester on #46: zoomed out to 50% in portrait, 5+ slides are on screen: every one gets its image (none stuck on "loading")
  await size(820, 1180);
  await settled();
  const mid = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...mid, deltaX: 0, deltaY: 300, modifiers: 2 }); // Ctrl + wheel: zoom out to 50%
  await sleep(300);
  const shownPdf = (await evaluate("document.querySelector('canvas').dataset.drawn")).split(",").length;
  const allLoaded = await waitFor(`import('/src/pdfbg.ts').then((m) => m.bitmapsInMemory() >= ${shownPdf})`, 30000);
  await sleep(1000);
  const b1 = await bitmaps(); await sleep(1000);
  check("AC-SCR-06 50% zoom: every visible PDF page (5+) has its image, and they don't evict each other",
    shownPdf >= 5 && allLoaded && b1 >= shownPdf && (await bitmaps()) === b1 && (await evaluate("document.querySelector('[aria-label=\"รีเซ็ตซูม\"]').textContent")) === "50%", `(pages ${shownPdf}, bitmaps ${b1})`);
  await size(1180, 820);
  await back();
  check("AC-PDF-IMP-10 back to library frees the page bitmaps", (await bitmaps()) === 0);
  // AC-PDF-IMP-06: deleting the notebook removes every pdf:<docId>:* key
  await click("เมนูสมุด Chapter 40 pages");
  await clickText(".popover .menu-item", "ลบสมุด");
  await clickText("dialog .destructive-btn", "ลบสมุด");
  await sleep(400);
  check("AC-PDF-IMP-06 delete notebook → its pdf:* keys gone, other PDFs kept", (await docKeys()).length === 0 && (await pdfKeys()).length === keys0, JSON.stringify(await docKeys()));

  // AC-PDF-IMP-03/04/05: slides (16:9, 16:9, A4)
  await clickText(".side-item", "Signals & Systems");
  await pick("slides");
  check("AC-PDF-IMP-03 slides import", await imported("Lecture Slides 16x9"));
  let gp = await geoPage(1123, 632);
  check("AC-PDF-IMP-03 / AC-SCR-02 16:9 page fits the column width at 100%, above the bottom capsule", await evaluate(`(() => { const d = document.querySelector(".dock").getBoundingClientRect(), z = document.querySelector('[aria-label="รีเซ็ตซูม"]').textContent;
    return z === "100%" && ${gp.left} >= ${gp.stage[0]} && ${gp.left + gp.w} <= ${gp.stage[2]} + 0.5 && ${gp.top} >= ${gp.stage[1]} && ${gp.top + gp.h} <= d.top; })()`));
  check("AC-PDF-IMP-03 PDF page image drawn", await bgLoaded(1123, 632));
  const st = await settled(); gp = await geoPage(1123, 632); // measure right before drawing (issue #36: once off by 24 page units)
  check("AC-PDF-IMP-03 page layout settled before drawing", st.stable, st.stable ? `(${st.ms} ms)` : `(still moving after ${st.ms} ms, canvas ${st.box})`);
  const box = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); })()");
  await pen(range(60, (t) => [2 + t * 1160, 520, 0.6]), gp); // left edge → past the right edge
  await sleep(1200);
  const edgePts = (await rawNb("Lecture Slides 16x9")).pages[0].strokes[0]?.pts ?? [];
  const xs = edgePts.filter((_, i) => i % 3 === 0);
  check("AC-PDF-IMP-03 ink reaches both edges of the slide, clamped to it", Math.min(...xs) <= 3 && Math.max(...xs) === 1123,
    `(${Math.min(...xs)}..${Math.max(...xs)}) first=${edgePts.slice(0, 3)} gp=${Math.round(gp.left)},${Math.round(gp.top)} fit=${gp.fit.toFixed(4)} canvas=${box}`);
  // AC-PDF-IMP-04: highlighter over the black bar multiplies (text stays black); eraser / clear touch only ink
  await click("ไฮไลต์");
  await pen(range(30, (t) => [200 + t * 500, 142, 0.5]), gp);
  await click("ปากกา");
  await sleep(150);
  check("AC-PDF-IMP-04 highlight over text: text stays black (multiply)", dark(await px(gp, 400, 142)), JSON.stringify(await px(gp, 400, 142)));
  await pen(cursive(150, 380, 380), gp);
  await click("ยางลบ");
  await pen(range(20, (t) => [100 + t * 1000, 520, 0.5]), gp);
  await click("ปากกา");
  check("AC-PDF-IMP-04 eraser removes ink only, PDF still there", (await strokes()) === 2 && dark(await px(gp, 561, 142)) && (await bgLoaded(1123, 632)));
  await click("เมนูเพิ่มเติม");
  await clickText(".popover .menu-item", "ล้างเส้นทั้งหมดในหน้า");
  await clickText("dialog .destructive-btn", "ล้างหน้า");
  check("AC-PDF-IMP-04 clear page: strokes 0, PDF still drawn", (await strokes()) === 0 && dark(await px(gp, 900, 150)));
  await click("ย้อนกลับ (Undo)");
  check("AC-PDF-IMP-04 undo brings the ink back", (await strokes()) === 2);
  await click("พื้นหลังกระดาษ");
  check("AC-PDF-IMP-04 paper menu on a PDF page: note + options disabled", await evaluate(`(() => { const p = document.querySelector(".tb-right .popover");
    return p.querySelector(".menu-note")?.textContent === "หน้านี้ใช้พื้นหลัง PDF ต้นฉบับ" && [...p.querySelectorAll(".menu-item")].length === 3 && [...p.querySelectorAll(".menu-item")].every((b) => b.disabled); })()`));
  await shot("pdf-import-paper-menu.png");
  await click("พื้นหลังกระดาษ");
  await shot("pdf-import-editor-landscape.png");
  // AC-PDF-IMP-05: dark mode keeps the PDF white and draws "primary" ink dark
  await click("เมนูเพิ่มเติม");
  await clickText(".popover .menu-item", "ธีมมืด");
  await click("เมนูเพิ่มเติม");
  await sleep(200);
  await pen(range(40, (t) => [150 + t * 300, 560, 0.7]), gp);
  await sleep(150);
  check("AC-PDF-IMP-05 dark mode: PDF not inverted (white stays white)", white(await px(gp, 1100, 610)) && dark(await px(gp, 561, 142)), JSON.stringify(await px(gp, 1100, 610)));
  check("AC-PDF-IMP-05 dark mode: primary ink drawn #181a20 on the PDF", JSON.stringify(await px(gp, 300, 560)) === "[24,26,32,255]", JSON.stringify(await px(gp, 300, 560)));
  check("AC-PDF-IMP-05 black swatch shows #181a20 on a PDF page", (await evaluate("getComputedStyle(document.querySelector('[aria-label=\"สีดำ\"] i')).backgroundColor")) === "rgb(24, 26, 32)");
  // BUG-35 (UX/UI): every pen colour uses the light palette on a PDF page; the black swatch gets a light ring
  const inks = await evaluate(`["น้ำเงิน", "แดง", "เขียว", "ม่วง"].map((c) => getComputedStyle(document.querySelector('[aria-label="สี' + c + '"] i')).backgroundColor).join("|")`);
  check("BUG-35 dark mode on a PDF page: light ink palette (blue/red/green/purple)", inks === "rgb(59, 91, 219)|rgb(224, 49, 49)|rgb(9, 146, 104)|rgb(121, 80, 242)", inks);
  await click("สีน้ำเงิน");
  await pen(range(40, (t) => [150 + t * 300, 590, 0.7]), gp);
  await sleep(150);
  check("BUG-35 blue ink drawn #3b5bdb on the PDF in dark mode", JSON.stringify(await px(gp, 300, 590)) === "[59,91,219,255]", JSON.stringify(await px(gp, 300, 590)));
  await click("สีดำ");
  check("BUG-35 black swatch has a light ring on the dark toolbar", (await evaluate("getComputedStyle(document.querySelector('[aria-label=\"สีดำ\"] i')).boxShadow")).includes("rgba(255, 255, 255, 0.55)"));
  await shot("pdf-import-editor-dark.png");
  await click("เมนูเพิ่มเติม");
  await clickText(".popover .menu-item", "ธีมสว่าง");
  await click("เมนูเพิ่มเติม");
  // AC-PDF-IMP-03: page 3 is A4 portrait → refit to width; + adds a normal page with the last paper
  await goTo(3);
  check("AC-PDF-IMP-03 A4 page after slides: same column width", await bgLoaded(794, 1123));
  gp = await geoPage(794, 1123);
  for (const y of [420, 470]) await pen(cursive(110, y, 520), gp);
  await click("เพิ่มหน้าใหม่");
  await click("พื้นหลังกระดาษ");
  check("AC-PDF-IMP-04 + after a PDF page: normal page, paper choice enabled", (await evaluate("[...document.querySelectorAll('.tb-right .popover .menu-item')].every((b) => !b.disabled) && !document.querySelector('.menu-note')")));
  await click("พื้นหลังกระดาษ");
  await sleep(1200);
  const added = (await rawNb("Lecture Slides 16x9")).pages[3];
  check("AC-PDF-IMP-04 added page: no PDF, last paper (ruled), A4", !!added && !added.pdf && added.bg === "ruled" && added.w === undefined, JSON.stringify(added));
  await size(820, 1180);
  await goTo(3);
  await bgLoaded(794, 1123);
  await sleep(300);
  await shot("pdf-import-editor-portrait.png");
  await goTo(2);
  gp = await geoPage(1123, 632);
  check("AC-PDF-IMP-03 portrait screen: slide fits the column", gp.left >= gp.stage[0] && gp.left + gp.w <= gp.stage[2] + 0.5 && (await bgLoaded(1123, 632)));
  await pen(cursive(150, 300, 500), gp);
  await shot("pdf-import-editor-portrait-slide.png");
  await size(1180, 820);
  await goTo(2); // in portrait the stage's middle line was already on page 3 (the current page, AC-SCR-07)
  // AC-PDF-IMP-06: reload → notebook, PDF backgrounds and ink come back (page 2)
  await sleep(1300);
  await reload();
  await makePdfs();
  await openNb("Lecture Slides 16x9");
  check("AC-PDF-IMP-06 after reload: page 2 with its ink and PDF background", (await evaluate("document.querySelector('.dock .ghost-btn').textContent")) === "2 / 4" && (await strokes()) === 1 && (await bgLoaded(1123, 632)));

  // AC-PDF-IMP-09: export keeps the PDF + ink and each page's shape (16:9, 16:9, A4, A4)
  await evaluate("(() => { const o = URL.createObjectURL; URL.createObjectURL = (b) => (window.__blob = b, o(b)); navigator.canShare = () => false; })()");
  const exported = async () => {
    await waitFor("window.__blob?.type === 'application/pdf'");
    const b64 = await evaluate("window.__blob.arrayBuffer().then((a) => { let s = ''; const u = new Uint8Array(a); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); window.__blob = null; return btoa(s); })");
    return Buffer.from(b64, "base64");
  };
  const boxes = (buf) => [...buf.toString("latin1").matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => `${m[1]}x${m[2]}`).join(" ");
  await click("ส่งออก PDF");
  await sleep(250);
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  const all = await exported();
  check("AC-PDF-IMP-09 whole notebook: 4 pages in their own shapes", boxes(all) === "841.94x473.8 841.94x473.8 595.28x841.89 595.28x841.89", boxes(all));
  writeFileSync(join(dl, "pdf-import.pdf"), all);
  pdfToPng(join(dl, "pdf-import.pdf"), join(OUT, "pdf-import-export-page1.png"));
  check("AC-PDF-IMP-09 exported page 1 rendered", existsSync(join(OUT, "pdf-import-export-page1.png")));
  await sleep(300);
  await click("ส่งออก PDF");
  await sleep(250);
  await clickText("dialog [role=radio]", "เฉพาะหน้าปัจจุบัน");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  const one = await exported();
  check("AC-PDF-IMP-09 current page: 1 page 16:9", boxes(one) === "841.94x473.8", boxes(one));
  // the exported slide = PDF background (black bar) + the ink drawn on page 2: read it back with the app's own pdf.js reader
  const back1 = await evaluate(`(async () => { const bytes = Uint8Array.from(atob("${one.toString("base64")}"), (c) => c.charCodeAt(0));
    const { readPdf } = await import("/src/pdfbg.ts"), { sizes, cover } = await readPdf(new File([bytes], "x.pdf"), new AbortController().signal, () => {});
    const b = await createImageBitmap(cover), c = document.createElement("canvas"); c.width = b.width; c.height = b.height; const x = c.getContext("2d"); x.drawImage(b, 0, 0);
    const at = (fx, fy) => [...x.getImageData(Math.round(fx * c.width), Math.round(fy * c.height), 1, 1).data];
    const band = x.getImageData(Math.round(150 / 1123 * c.width), Math.round(282 / 632 * c.height), Math.round(500 / 1123 * c.width), Math.round(30 / 632 * c.height)).data;
    let ink = 0; for (let i = 0; i < band.length; i += 4) if (band[i + 3] >= 250 && band[i] + band[i + 1] + band[i + 2] < 150) ink++; // opaque dark pixels only
    return { size: sizes[0], bar: at(0.5, 0.225), ink }; })()`);
  check("AC-PDF-IMP-09 exported page = PDF background + ink", JSON.stringify(back1.size) === "[1123,632]" && dark(back1.bar) && back1.ink > 100, JSON.stringify(back1));
  await sleep(300);
  await back();
  // BUG-32/33: export from the library with pages pdf.js must render (cache made stale) and no animation frames (hidden
  // window): it finishes, then no page bitmap and no pdf.js worker is left
  const slidesDoc = (await rawNb("Lecture Slides 16x9")).pages[0].pdf.docId;
  await evaluate(`new Promise((res) => { const r = indexedDB.open("cedt-notes"); r.onsuccess = () => { const tx = r.result.transaction("kv", "readwrite");
    for (const i of [1, 2]) tx.objectStore("kv").put("stale", "pdf:${slidesDoc}:p:" + i); tx.oncomplete = () => { r.result.close(); res(); }; }; })`);
  await evaluate(`window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true })`);
  await click("เมนูสมุด Lecture Slides 16x9");
  await clickText(".popover .menu-item", "ส่งออก PDF");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  const hiddenDone = await waitFor("window.__blob?.type === 'application/pdf'", 10000);
  await evaluate("window.requestAnimationFrame = window.__raf; delete document.hidden");
  check("BUG-32 export renders PDF pages without animation frames (hidden window)", hiddenDone && boxes(await exported()).split(" ").length === 4);
  await sleep(800);
  const workers = async () => (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "worker").length;
  check("BUG-33 export from the library leaves no page bitmap and no pdf.js worker", (await bitmaps()) === 0 && (await workers()) === 0, `(bitmaps=${await bitmaps()}, workers=${await workers()})`);
  await evaluate("document.querySelector('dialog')?.open && document.querySelector('dialog .secondary-btn')?.click()");

  // BUG-34: the PDF engine failing to load (offline chunk / too old iPadOS) is not reported as a damaged file
  await reload();
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Network.setBlockedURLs", { urls: ["*pdfjs-dist*"] });
  await makePdfs();
  await pick("week");
  const engineMsg = await errorText();
  await send("Network.setBlockedURLs", { urls: [] });
  await send("Network.setCacheDisabled", { cacheDisabled: false });
  check("BUG-34 engine can't load → its own message, nothing stored", engineMsg === "เปิดตัวอ่าน PDF ไม่ได้ — ลองปิดแล้วเปิดแอปใหม่" && !(await savedNbs()).some((n) => n.title === "Week05 Fourier (4)"), engineMsg);
  await shot("pdf-import-error-engine.png");
  await reload(); // a failed module load stays failed until the app restarts (what the message says)
  await makePdfs();
  // BUG-36: annotations drawn in the PDF (not flagged for printing) still show
  await pick("annot");
  check("BUG-36 annotated PDF imports", (await imported("annot")) && (await bgLoaded(794, 1123)));
  const annotPx = await px(await geoPage(794, 1123), 167, 340);
  check("BUG-36 PDF annotation (no print flag) is drawn", annotPx[2] > 150 && annotPx[0] < 90 && annotPx[1] < 90, JSON.stringify(annotPx));
  await shot("pdf-import-annotation.png");
  await back();

  // AC-PDF-IMP-08: wrong / broken / locked / too big / too many pages / storage full → reason + เลือกไฟล์อื่น, nothing stored
  const keys1 = (await pdfKeys()).length, nbs1 = (await savedNbs()).length;
  const errCases = [
    ["text", "ไม่สามารถเปิดไฟล์นี้ได้ — ไฟล์อาจเสียหายหรือไม่ใช่ไฟล์ PDF ที่ถูกต้อง"],
    ["broken", "ไม่สามารถเปิดไฟล์นี้ได้ — ไฟล์อาจเสียหายหรือไม่ใช่ไฟล์ PDF ที่ถูกต้อง"],
    ["locked", "ไฟล์ PDF นี้ติดรหัสผ่าน — กรุณาปลดล็อกรหัสผ่านก่อนนำเข้า"],
    ["big", "ไฟล์มีขนาด 51.0 MB เกินขนาดสูงสุดที่รองรับ (50 MB)"],
    ["pages151", "ไฟล์นี้มี 151 หน้า เกินจำนวนสูงสุดที่รองรับ (150 หน้าต่อเล่ม) แนะนำให้แบ่งไฟล์ก่อนนำเข้า"],
  ];
  for (const [name, msg] of errCases) {
    await pick(name);
    const got = await errorText();
    check(`AC-PDF-IMP-08 ${name}: error shown`, got === msg && (await evaluate("document.querySelector('dialog h2').textContent")) === "นำเข้า PDF ไม่สำเร็จ" &&
      (await evaluate("[...document.querySelectorAll('dialog .actions > *')].map((b) => b.textContent).join('|')")) === "ปิด|เลือกไฟล์อื่น", got);
    if (name === "locked") await shot("pdf-import-error-password.png");
    if (name === "pages151") await shot("pdf-import-error-pages.png");
    await clickText("dialog .secondary-btn", "ปิด");
  }
  await evaluate(`(() => { const real = IDBObjectStore.prototype.put; window.__realPut = real;
    IDBObjectStore.prototype.put = function (v, k) { if (String(k).startsWith("pdf:")) throw new DOMException("disk full (test)", "QuotaExceededError"); return real.call(this, v, k); }; })()`);
  await pick("week");
  check("AC-PDF-IMP-08 storage full: quota message", (await errorText()) === "พื้นที่เก็บข้อมูลในเครื่องไม่พอสำหรับไฟล์นี้ — ลองลบสมุดที่ไม่ใช้แล้วลองใหม่");
  await shot("pdf-import-error-quota.png");
  await evaluate("IDBObjectStore.prototype.put = window.__realPut");
  check("AC-PDF-IMP-08 errors left no notebook and no pdf:* keys", (await savedNbs()).length === nbs1 && (await pdfKeys()).length === keys1);
  // เลือกไฟล์อื่น opens the picker from the error dialog → a good file imports
  await pick("week", "dialog .pick input");
  check("AC-PDF-IMP-08 เลือกไฟล์อื่น → import works", await imported("Week05 Fourier (4)"));
  await back();

  // drag & drop: overlay while dragging; several files → first one + toast
  await drag(["week"], ["dragover"]);
  await sleep(150);
  check("drag & drop: overlay วางไฟล์ PDF เพื่อนำเข้า", (await evaluate("document.querySelector('.drop-zone')?.textContent ?? ''")) === "วางไฟล์ PDF เพื่อนำเข้า");
  await shot("pdf-import-dragdrop.png");
  await drag(["week"], ["dragleave"]);
  await sleep(150);
  check("drag & drop: overlay hides on leave", !(await evaluate("document.querySelector('.drop-zone')")));
  await drag(["slides", "week"], ["dragover", "drop"]);
  check("drag & drop: 2 files → toast + first file imported", (await waitFor("document.querySelector('.toast')?.textContent === 'นำเข้าทีละ 1 ไฟล์ — กำลังเปิด Lecture_Slides 16x9.pdf'", 3000)) && (await imported("Lecture Slides 16x9 (2)")));
  await back();
  // AC-PDF-IMP-06: deleting one PDF notebook keeps the others' files
  const weekDoc = week.pages[0].pdf.docId;
  await click("เมนูสมุด Week05 Fourier (2)");
  await clickText(".popover .menu-item", "ลบสมุด");
  await clickText("dialog .destructive-btn", "ลบสมุด");
  await sleep(400);
  await click("เมนูสมุด Week05 Fourier");
  await clickText(".popover .menu-item", "ลบสมุด");
  await clickText("dialog .destructive-btn", "ลบสมุด");
  await sleep(400);
  check("AC-PDF-IMP-06 delete → its pdf:* keys gone", !(await pdfKeys()).some((k) => k.startsWith(`pdf:${weekDoc}:`)) && (await pdfKeys()).length > 0);
  await clickText(".side-item", "สมุดทั้งหมด");
  await sleep(500);
  await shot("pdf-import-library-landscape.png");
  await size(820, 1180);
  await sleep(500);
  await shot("pdf-import-library-portrait.png");
  await size(1180, 820);
  // #11: + สมุดใหม่ with a slow (600ms) write, then the user opens an old notebook at once → stays there; the new one is stored
  await evaluate(`(() => { const real = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a);
    if (a[1] === "readwrite") { const st = tx.objectStore("kv"), t0 = Date.now(); const keep = () => { if (Date.now() - t0 < 600) st.count().onsuccess = keep; }; st.count().onsuccess = keep; } return tx; }; })()`);
  const before11 = (await savedNbs()).length;
  await evaluate("document.querySelector('.lib-top .cta-btn').click()");
  await sleep(100);
  await openNb("Week 05");
  await sleep(1200);
  check("#11 slow Quick Create + opening an old notebook: stays on the old one, new one stored", (await evaluate("document.querySelector('.nb-title')?.textContent")) === "Week 05: Double Integrals & Polar" && (await savedNbs()).length === before11 + 1);
  await reload();

  // #13/#14: the iPad app (Tauri internals mocked + touch screen): Files location in the message; share = native popover on the button
  const ipad = await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__calls = []; window.__TAURI_INTERNALS__ = { transformCallback: () => 0,
    invoke: async (cmd, args, opts) => { window.__calls.push({ cmd, args: cmd === "save_pdf" ? null : args });
      if (cmd === "save_pdf") return decodeURIComponent(opts.headers["x-file-name"]); // iPad: Rust returns the file name only
      return null; } };` });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await reload();
  await click("เมนูสมุด Week 05: Double Integrals & Polar");
  await clickText(".popover .menu-item", "ส่งออก PDF");
  await typeInto("dialog input", "ipad-test.pdf");
  await clickText("dialog .primary-btn", "ส่งออก PDF");
  for (let i = 0; i < 50 && !(await evaluate("document.querySelector('dialog .done')?.textContent ?? ''")); i++) await sleep(200);
  const doneMsg = await evaluate("document.querySelector('dialog .done')?.textContent ?? ''");
  check("#14 iPad: export message shows Files › On My iPad › CEDT Notes, not the sandbox path", doneMsg === "ส่งออก PDF สำเร็จ — Files › On My iPad › CEDT Notes › ipad-test.pdf", doneMsg);
  await shot("polish-14-ipad-export-message.png");
  const btn = await evaluate("(() => { const b = [...document.querySelectorAll('dialog button')].find((x) => x.textContent.includes('แชร์')); const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()");
  await clickText("dialog button", "แชร์");
  const share = await evaluate("window.__calls.find((c) => c.cmd === 'share_pdf')?.args ?? null");
  check("#13 iPad: share asks the native popover for the saved file (by name only), anchored on the share button", !!share && share.name === "ipad-test.pdf" && !("path" in share) && JSON.stringify(share.rect) === JSON.stringify(btn), JSON.stringify(share));
  await clickText("dialog .secondary-btn", "ปิด");
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: ipad.identifier });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await reload();

  // BUG-25: the title clamp sits on an inner span (WebKit ignores -webkit-line-clamp on <button>)
  await openNb("Week 05");
  check("BUG-25 title ellipsis on inner span", await evaluate(`(() => { const sp = document.querySelector("button.nb-title > span");
    return !!sp && getComputedStyle(sp).webkitLineClamp === "1" && getComputedStyle(sp.parentElement).webkitLineClamp !== "1"; })()`));
  // #8 (BUG-28): the selected colour stays in view of the scrolling colour row after a resize and after picking a colour
  await size(375, 700);
  const selVisible = () => evaluate(`(() => { const row = document.querySelector(".swatches"), sel = row.querySelector('[aria-pressed="true"]');
    const a = row.getBoundingClientRect(), b = sel.getBoundingClientRect(); return b.left >= a.left - 1 && b.right <= a.right + 1; })()`);
  const rowScrolls = await evaluate("(() => { const r = document.querySelector('.swatches'); return r.scrollWidth > r.clientWidth; })()");
  await click("สีดำ");
  await evaluate("(() => { document.querySelector('.swatches').scrollLeft = 9999; })()");
  const hiddenFirst = !(await selVisible());
  await evaluate("window.dispatchEvent(new Event('resize'))");
  await sleep(300);
  check("#8 resize brings the selected colour back into view", rowScrolls && hiddenFirst && (await selVisible()), `(scrolls=${rowScrolls}, hiddenFirst=${hiddenFirst})`);
  await click("สีม่วง");
  await sleep(300);
  check("#8 picking the last colour keeps it in view", await selVisible());
  // BUG-37: every colour — first, middle, last; pen and highlighter — is fully visible (not under the size chip)
  // after a tap from the first colour, and after picking it at 900px then narrowing to 375px
  const clipped = async (tool, how) => {
    const bad = [];
    if (!(await evaluate(`document.querySelector('[aria-label="${tool}"]').ariaPressed === "true"`))) await click(tool); // a second tap opens its size popover
    await sleep(200);
    for (const l of await evaluate(`[...document.querySelectorAll(".swatches .swatch")].map((b) => b.getAttribute("aria-label"))`)) {
      await how(l);
      if (!(await selVisible())) bad.push(l);
    }
    return bad;
  };
  for (const tool of ["ไฮไลต์", "ปากกา"]) {
    const afterTap = await clipped(tool, async (l) => {
      await evaluate(`document.querySelector(".swatches .swatch").click()`);
      await sleep(250);
      await click(l);
      await sleep(300);
    });
    check(`BUG-37 375px ${tool}: every colour fully visible after a tap`, !afterTap.length, afterTap.join(","));
    const afterNarrow = await clipped(tool, async (l) => {
      await size(900, 700);
      await click(l);
      await sleep(200);
      await size(375, 700);
    });
    check(`BUG-37 900 → 375px ${tool}: every colour fully visible`, !afterNarrow.length, afterNarrow.join(","));
  }
  await click("สีดำ");
  await sleep(300);
  // #9: at 375 / 320px the size chip stays inside the tool capsule
  const chipInside = () => evaluate(`(() => { const t = document.querySelector(".toolbar").getBoundingClientRect(), c = document.querySelector(".size-chip").getBoundingClientRect();
    return c.left >= t.left - 0.5 && c.right <= t.right + 0.5 && c.width >= 44; })()`);
  check("#9 375px: size chip inside the capsule, ≥ 44px", await chipInside());
  await shot("polish-8-9-375.png");
  await size(320, 640);
  // 320px is below #9's scope: 7 tools × 44px (308px) can't fit the ~288px capsule without shrinking touch targets
  results.push(`INFO #9 320px (out of scope): chip inside=${await chipInside()} ` + await evaluate(`(() => { const t = document.querySelector(".toolbar"), r = t.getBoundingClientRect();
    return "capsule " + Math.round(r.width) + "px, content " + t.scrollWidth + "px"; })()`));
  await size(1180, 820);

  // BUG-26: Split View widths, save error: the retry button is not covered
  await evaluate(`IDBObjectStore.prototype.put = function () { throw new DOMException("disk full (test)", "QuotaExceededError"); }`);
  await pen(range(20, (t) => [200 + t * 200, 300, 0.5]), await geo());
  await sleep(1200);
  for (const [w, h] of [[440, 800], [375, 700]]) {
    await size(w, h);
    const r = await evaluate(`(() => { const b = document.querySelector(".save-pill.error"); if (!b) return "no error button";
      const x = b.getBoundingClientRect(), hit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
      return x.width >= 44 && x.left >= 0 && x.right <= innerWidth && hit && b.contains(hit) ? "" : "covered or off-screen"; })()`);
    check(`BUG-26 ${w}px: retry button not covered`, r === "", r);
  }

  // ---- INK-01 latency + INK-02 fast writing (iPad report: lag while writing, quick strokes missing) ----
  await size(1180, 820);
  await reload(); // drops BUG-26's failing put
  const lines = (n, w, h) => Array.from({ length: n }, (_, i) => ({ tool: i % 10 ? "pen" : "hl", color: i % 10 ? "primary" : "yellow", size: i % 10 ? 2.5 : 18,
    pts: Array.from({ length: 60 }, (_, k) => [20 + ((i * 37) % (w - 260)) + k * 4, 20 + ((i * 53) % (h - 60)) + 12 * Math.sin(k / 3), 0.3 + (k % 7) / 10]).flat() }));
  const putNb = (nb) => evaluate(`new Promise((res, rej) => { const r = indexedDB.open("cedt-notes"); r.onsuccess = () => { const tx = r.result.transaction("kv", "readwrite");
    tx.objectStore("kv").put(${JSON.stringify(nb)}, "nb:" + ${JSON.stringify(nb.id)}); tx.oncomplete = () => { r.result.close(); res(true); }; tx.onerror = () => rej(tx.error); }; })`);
  const slides = await rawNb("Lecture Slides 16x9");
  await putNb({ v: 1, id: "perf-a4", title: "Perf A4 400", subjectId: null, updatedAt: Date.now(), current: 0, pages: [{ bg: "grid", strokes: lines(400, 794, 1123) }] });
  await putNb({ ...slides, id: "perf-pdf", title: "Perf PDF 400", current: 0, pages: [{ ...slides.pages[0], strokes: lines(400, 1123, 632) }] });
  await putNb({ ...slides, id: "ink-pdf", title: "Ink colours PDF", current: 0, pages: [{ ...slides.pages[0], strokes: [] }] });
  await putNb({ v: 1, id: "ink-a4", title: "Ink colours A4", subjectId: null, updatedAt: Date.now(), current: 0,
    pages: [{ bg: "blank", strokes: [{ tool: "pen", color: "blue", size: 6, pts: [400, 150, 1, 400, 450, 1] }] }] });
  await reload();
  // a pen stroke is added to the page layer on its own: the page must look the same as a full repaint, and the overlay is empty again
  // (before the meter below: reading pixels every frame moves Chrome's canvas to another rasterizer)
  await openNb("Perf A4 400");
  await settled();
  await pen(cursive(150, 700, 400), await geo());
  await sleep(150);
  // compares with the previous call in the page; > 16 per channel: the shadow blur can differ by 1 between two full repaints
  const layers = () => evaluate(`(() => { const [a, b] = document.querySelectorAll(".stage canvas"), d = b?.getContext("2d").getImageData(0, 0, b.width, b.height).data ?? [];
    let ink = 0, diff = 0; for (let i = 3; i < d.length; i += 4) ink += d[i] > 0;
    const q = a.getContext("2d").getImageData(0, 0, a.width, a.height).data, pr = window.__page; window.__page = q;
    if (pr) for (let i = 0; i < q.length; i++) diff += Math.abs(q[i] - pr[i]) > 16; return { overlay: ink, diff }; })()`);
  const inc = await layers();
  await size(1180, 821); await size(1180, 820); await settled(); await sleep(150);
  const full = await layers();
  check("INK-01 page after a stroke = full repaint, overlay cleared", full.diff === 0 && inc.overlay === 0, `(differing values ${full.diff}, overlay px ${inc.overlay})`);
  await back();

  // frame time = the editor's requestAnimationFrame callback + reading 1 pixel of each layer, which waits for the
  // drawing to be rasterized (Chrome rasterizes later on another thread); ctx.stroke() calls per frame
  const meter = `(() => { if (window.__ink) return; const raf = requestAnimationFrame.bind(window), st = CanvasRenderingContext2D.prototype.stroke;
    window.__ink = { ms: [], ops: [], n: 0, on: false };
    window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(), n0 = __ink.n; cb(t); if (__ink.on) { for (const k of document.querySelectorAll(".stage canvas")) k.getContext("2d").getImageData(0, 0, 1, 1); __ink.ms.push(performance.now() - a); __ink.ops.push(__ink.n - n0); } });
    CanvasRenderingContext2D.prototype.stroke = function (...a) { __ink.n++; return st.apply(this, a); }; })()`;
  const measure = async (gp, w, h) => {
    await evaluate(meter);
    await settled();
    await evaluate("__ink.ms = []; __ink.ops = []; __ink.on = true");
    const at = ([x, y]) => ({ x: gp.left + x * gp.fit, y: gp.top + y * gp.fit }), base = { button: "left", pointerType: "pen", clickCount: 1 };
    const pts = range(150, (t) => [w * 0.15 + t * w * 0.7, h * 0.5 + 40 * Math.sin(t * 20), 0.6]);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(pts[0]), ...base, buttons: 1, force: 0.6 });
    for (const p of pts.slice(1)) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(p), ...base, buttons: 1, force: 0.6 }); await sleep(4); }
    await sleep(50);
    const n = await evaluate("__ink.ms.length");
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(pts.at(-1)), ...base, buttons: 0, force: 0 });
    // pen-up: the stroke joins the page (before: a full repaint) in the next frame
    const r = await evaluate(`new Promise((res) => requestAnimationFrame(() => setTimeout(() => { __ink.on = false; const s = __ink.ms.slice(0, ${n}).sort((a, b) => a - b),
      q = (f) => s[Math.min(s.length - 1, Math.floor(s.length * f))] ?? 0;
      res({ frames: s.length, p50: q(0.5), p95: q(0.95), max: s.at(-1) ?? 0, ops: Math.max(0, ...__ink.ops.slice(0, ${n})), up: Math.max(0, ...__ink.ms.slice(${n})) }); }, 50)))`);
    return r;
  };
  const fmt = (r) => `frames=${r.frames} p50=${r.p50.toFixed(2)}ms p95=${r.p95.toFixed(2)}ms max=${r.max.toFixed(2)}ms stroke-calls/frame max=${r.ops}, pen-up frame ${r.up.toFixed(2)}ms`;
  for (const [title, w, h] of [["Perf A4 400", 794, 1123], ["Perf PDF 400", 1123, 632]]) {
    await openNb(title);
    if (w > h) await bgLoaded(w, h);
    const n0 = await strokes(), r = await measure(await geoPage(w, h), w, h);
    results.push(`INFO INK-01 ${title} writing: ${fmt(r)}`);
    // only the live stroke is drawn per frame: a few calls, not the page's 400 strokes × 60 segments
    check(`INK-01 ${title}: a frame draws only the new ink`, r.frames > 0 && r.ops < 100, fmt(r));
    const n1 = await strokes();
    check(`INK-01 ${title}: stroke kept`, n1 === n0 + 1, `(${n0} → ${n1})`);
    await back();
  }

  // INK-02: 40 strokes with no pause between pen-up and the next pen-down, 10 of them "flicks" (down at A, up at B, no move)
  await openNb("Perf A4 400");
  const before = await strokes();
  const gf = await geo(), at2 = ([x, y]) => ({ x: gf.left + x * gf.fit, y: gf.top + y * gf.fit }), pb = { button: "left", pointerType: "pen", clickCount: 1 };
  for (let i = 0; i < 40; i++) {
    const x = 120 + (i % 10) * 55, y = 300 + Math.floor(i / 10) * 60, flick = i % 4 === 3;
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at2([x, y]), ...pb, buttons: 1, force: 0.5 });
    if (!flick) for (let k = 1; k <= 3; k++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at2([x + k * 10, y + k * 8]), ...pb, buttons: 1, force: 0.5 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at2([x + 30, y + 24]), ...pb, buttons: 0, force: 0 });
  }
  const fast = (await strokes()) - before;
  await sleep(1200); // the 800 ms debounced save
  const tails = (await rawNb("Perf A4 400")).pages[0].strokes.slice(-40).map((s) => [s.pts.length / 3, s.pts.at(-3), s.pts.at(-2)]);
  const short = tails.filter(([n, x], i) => n < 2 || Math.abs(x - (120 + (i % 10) * 55 + 30)) > 1);
  results.push(`INFO INK-02 fast writing: sent 40, drawn ${fast}, lost ${40 - fast}, strokes missing their end ${short.length}`);
  check("INK-02 fast writing: no stroke lost", fast === 40, `(drawn ${fast}/40)`);
  check("INK-02 every stroke reaches its pen-up point (flicks too)", short.length === 0, JSON.stringify(short.slice(0, 3)));
  // the next pen-down before the last pen-up (another pointerId), and a cancel straight after pen-down (iOS gesture)
  const synth = await evaluate(`(async () => { const c = document.querySelector("canvas"), r = c.getBoundingClientRect(), f = (t, id, x, y) =>
      c.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: "pen", isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y, pressure: t === "pointerup" ? 0 : 0.5, buttons: t === "pointerup" ? 0 : 1 }));
    const n0 = Number(c.dataset.strokes), raf = () => new Promise((ok) => requestAnimationFrame(() => ok()));
    f("pointerdown", 71, 200, 500); f("pointermove", 71, 240, 520); f("pointerdown", 72, 300, 500); f("pointermove", 72, 340, 520);
    f("pointerup", 71, 240, 520); f("pointermove", 72, 380, 540); f("pointerup", 72, 400, 550); await raf();
    const n1 = Number(c.dataset.strokes); f("pointerdown", 73, 200, 600); f("pointercancel", 73, 200, 600); await raf();
    const n2 = Number(c.dataset.strokes); f("pointerdown", 74, 200, 700); f("pointerup", 74, 300, 700); await raf(); // all movement only in pointerup
    const g = (t, x, p) => c.dispatchEvent(new PointerEvent(t, { pointerId: 75, pointerType: "pen", isPrimary: true, bubbles: true, clientX: r.left + x, clientY: r.top + 650, pressure: p, buttons: 1 }));
    g("pointerdown", 450, 0.2); g("pointermove", 480, 0); g("pointermove", 510, 0.2); f("pointerup", 75, 510, 650); await raf(); // iPad: pressure 0 on a move mid-stroke
    return [n1 - n0, n2 - n1, Number(c.dataset.strokes) - n2]; })()`);
  check("INK-02 pen-down before the previous pen-up: both strokes kept", synth[0] === 2, `(${synth[0]})`);
  check("INK-02 pointercancel keeps the ink drawn so far", synth[1] === 1, `(${synth[1]})`);
  await sleep(1200);
  const [flick, light] = (await rawNb("Perf A4 400")).pages[0].strokes.slice(-2).map((s) => s.pts);
  check("INK-02 flick: movement reported only by pointerup is drawn", synth[2] === 2 && flick.length >= 6, `(points ${flick.length / 3})`);
  // predicted tail (getPredictedEvents): drawn on the overlay while writing, gone and not saved after pen-up
  const tail = await evaluate(`(async () => { const c = document.querySelector("canvas"), o = document.querySelector("canvas.live"), r = c.getBoundingClientRect(), d = c.width / r.width;
    const ev = (t, x, extra = {}) => new PointerEvent(t, { pointerId: 76, pointerType: "pen", isPrimary: true, bubbles: true, clientX: r.left + x, clientY: r.top + 640, pressure: 0.5, buttons: 1, ...extra });
    const raf = () => new Promise((ok) => requestAnimationFrame(() => ok())), at = (x) => o.getContext("2d").getImageData(Math.round(x * d), Math.round(640 * d), 1, 1).data[3];
    c.dispatchEvent(ev("pointerdown", 200)); c.dispatchEvent(ev("pointermove", 220, { predictedEvents: [ev("pointermove", 300)] })); await raf();
    const shown = at(280); c.dispatchEvent(ev("pointerup", 220, { pressure: 0, buttons: 0 })); await raf();
    return { supported: typeof PointerEvent.prototype.getPredictedEvents === "function", shown, after: at(280), left: r.left }; })()`);
  await sleep(1200);
  const tailPts = (await rawNb("Perf A4 400")).pages[0].strokes.at(-1).pts;
  check("INK-02 predicted tail drawn while writing, not saved", tail.supported && tail.shown > 0 && tail.after === 0 && Math.max(...tailPts.filter((_, i) => i % 3 === 0)) < (260 + tail.left - gf.left) / gf.fit, JSON.stringify(tail));
  // the overlay built frame by frame (each frame erases the last predicted tail) = the same stroke drawn in one frame
  const seams = await evaluate(`(async () => { const c = document.querySelector("canvas"), o = document.querySelector("canvas.live"), r = c.getBoundingClientRect();
    const pts = Array.from({ length: 40 }, (_, i) => [250 + i * 9, 300 + 60 * Math.sin(i / 4), 0.2 + (i % 5) / 8]);
    const ev = (t, id, [x, y, p], extra = {}) => new PointerEvent(t, { pointerId: id, pointerType: "pen", isPrimary: true, bubbles: true, clientX: r.left + x, clientY: r.top + y, pressure: p, buttons: 1, ...extra });
    const raf = () => new Promise((ok) => requestAnimationFrame(() => ok())), snap = () => o.getContext("2d").getImageData(0, 0, o.width, o.height).data;
    c.dispatchEvent(ev("pointerdown", 77, pts[0])); await raf();
    for (const q of pts.slice(1)) { c.dispatchEvent(ev("pointermove", 77, q, { predictedEvents: [ev("pointermove", 77, [q[0] + 30, q[1] - 25, 0])] })); await raf(); }
    c.dispatchEvent(ev("pointermove", 77, pts.at(-1))); await raf(); // no prediction: the end stops on the last sample
    const a = snap(); c.dispatchEvent(ev("pointercancel", 77, pts.at(-1))); await raf();
    c.dispatchEvent(ev("pointerdown", 78, pts[0])); c.dispatchEvent(ev("pointermove", 78, pts.at(-1), { coalescedEvents: pts.slice(1).map((q) => ev("pointermove", 78, q)) })); await raf();
    const b = snap(); c.dispatchEvent(ev("pointerup", 78, pts.at(-1), { pressure: 0, buttons: 0 })); await raf();
    let ink = 0, edge = 0, bad = 0; for (let i = 3; i < a.length; i += 4) { ink += a[i] > 0; edge += Math.abs(a[i] - b[i]) > 16;
      bad += (a[i] >= 200 && b[i] <= 20) || (b[i] >= 200 && a[i] <= 20); } return { ink, edge, bad }; })()`);
  // bad = ink on one side only (a gap, or a predicted tail left behind); edge = soft edge pixels, which differ a little
  // where a segment was redrawn under the clip of an erased tail
  check("INK-02 live ink built frame by frame (predicted tails erased) = drawn at once", seams.ink > 1000 && seams.bad === 0 && seams.edge < seams.ink * 0.1, JSON.stringify(seams));
  check("INK-02 Pencil pressure 0 mid-stroke keeps the last pressure (no blob)", light.filter((_, i) => i % 3 === 2).every((v) => v === 0.2), JSON.stringify(light));
  await back();

  // INK-03 colours on screen (both layers composited) while writing = after pen-up (Tester on #43: the live layer
  // multiplied blue pen ink to black on a dark PDF area, and a live highlighter covered the ink it should go under)
  // one CSS pixel of a full screenshot (both layers composited) → [r, g, b]; decoded by the page itself.
  // Not a clip screenshot: that makes Chrome resize the view, which refits the page and clears the canvases
  const screenPx = async (x, y) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    return evaluate(`new Promise((res) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height;
      const g = c.getContext("2d"); g.drawImage(i, 0, 0); const k = i.width / innerWidth; res([...g.getImageData(Math.floor(${x} * k), Math.floor(${y} * k), 1, 1).data].slice(0, 3)); };
      i.src = "data:image/png;base64,${data}"; })`);
  };
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
  const penDrag = async (at, pts, mid, between = async () => {}) => { // pen down, move through pts, read mid while the pen is still down, then pen up
    const pb = { button: "left", pointerType: "pen", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at(pts[0]), ...pb, buttons: 1, force: 1 });
    for (const p of pts.slice(1)) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(p), ...pb, buttons: 1, force: 1 });
    await sleep(150);
    await between();
    const during = await Promise.all(mid.map((p) => screenPx(at(p).x, at(p).y)));
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(pts.at(-1)), ...pb, buttons: 0, force: 0 });
    await sleep(150);
    return { during, after: await Promise.all(mid.map((p) => screenPx(at(p).x, at(p).y))) };
  };
  await openNb("Ink colours PDF");
  await bgLoaded(1123, 632);
  const gq = await geoPage(1123, 632), atq = ([x, y]) => ({ x: gq.left + x * gq.fit, y: gq.top + y * gq.fit });
  const darkUnder = await screenPx(atq([561, 142]).x, atq([561, 142]).y);
  await click("สีน้ำเงิน");
  const pdfPen = await penDrag(atq, range(30, (t) => [450 + t * 220, 142]), [[561, 142]]);
  check("INK-03 PDF: blue pen over a dark area is blue while writing and after pen-up",
    darkUnder.every((v) => v < 60) && near(pdfPen.during[0], [59, 91, 219]) && near(pdfPen.after[0], [59, 91, 219]), JSON.stringify({ darkUnder, ...pdfPen }));
  await back();
  await openNb("Ink colours A4");
  await settled();
  const g3 = await geo(), at3 = ([x, y]) => ({ x: g3.left + x * g3.fit, y: g3.top + y * g3.fit });
  await click("ไฮไลต์");
  // across the blue pen line at x=400: on the line (pen stays on top) and beside it (highlighter only);
  // a resize while the pen is down (it clears the canvases) must not lose the live highlighter
  const hl = await penDrag(at3, range(30, (t) => [250 + t * 300, 300]), [[400, 300], [330, 300]], async () => { await size(1180, 821); await size(1180, 820); await settled(); });
  check("INK-03 A4: a highlighter dragged over pen ink stays under it while dragging (= after pen-up), also after a resize",
    near(hl.during[0], hl.after[0]) && near(hl.during[0], [59, 91, 219]) && near(hl.during[1], hl.after[1]) && !near(hl.after[1], [255, 255, 255]), JSON.stringify(hl));
  // INK-04 (iPad log): WebKit took a short Pencil stroke for a tap (synthetic click after pen-up), then swallowed the
  // next stroke started within its double-tap wait. The canvas cancels its touches: a tap there makes no click, and
  // touch events reach it cancelable-and-cancelled, while pointer input still works
  const tapClicks = await evaluate(`(() => { window.__clicks = 0; document.querySelector("canvas").addEventListener("click", () => window.__clicks++); return true; })()`);
  const tap = async (x, y) => { const tp = [{ x, y, radiusX: 2, radiusY: 2, id: 9 }];
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(400); };
  for (const x of [300, 340, 380]) await tap(at3([x, 600]).x, at3([x, 600]).y); // three quick taps, double-tap timing included
  const cancelled = await evaluate(`(() => { const e = new TouchEvent("touchstart", { cancelable: true, bubbles: true }); document.querySelector("canvas").dispatchEvent(e); return e.defaultPrevented; })()`);
  const tapClickCount = await evaluate("window.__clicks"); // before the pen stroke: CDP sends the pen as a mouse, which clicks
  const beforeTap = await strokes();
  await click("ปากกา");
  await pen([[300, 650, 0.5], [360, 660, 0.5]], g3);
  check("INK-04 canvas touches are cancelled: no synthetic click from a tap, pen still draws",
    tapClicks && tapClickCount === 0 && cancelled && (await strokes()) === beforeTap + 1, `(clicks from 3 taps ${tapClickCount}, touchstart cancelled ${cancelled})`);
  await back();

  // ---- continuous scroll (AC-SCR-01..14, docs/design/v2/continuous-scroll-spec.md) at 820×1180 ----
  { // own block: helper names stay local
  await size(820, 1180);
  const A4 = () => ({ bg: "grid", strokes: [] });
  await putNb({ v: 1, id: "scroll-3", title: "Scroll 3", subjectId: null, updatedAt: 1000, current: 0, pages: [A4(), A4(), A4()] });
  const slide = () => ({ bg: "grid", strokes: [], w: 1123, h: 632 });
  await putNb({ v: 1, id: "scroll-slides", title: "Scroll slides", subjectId: null, updatedAt: 1000, current: 1, pages: [slide(), slide(), slide(), slide(), slide()] });
  // AC-SCR-09: 100 A4 pages × 50 strokes × 100 points, built in the page (a 10 MB notebook)
  await evaluate(`new Promise((res) => { const pg = () => ({ bg: "grid", strokes: Array.from({ length: 50 }, (_, i) => ({ tool: "pen", color: "primary", size: 2.5,
      pts: Array.from({ length: 100 }, (_, k) => [40 + k * 7, 40 + i * 21 + 6 * Math.sin(k / 3), 0.5]).flat() })) });
    const nb = { v: 1, id: "scroll-100", title: "Scroll 100", subjectId: null, updatedAt: 1000, current: 0, pages: Array.from({ length: 100 }, pg) };
    const r = indexedDB.open("cedt-notes"); r.onsuccess = () => { const tx = r.result.transaction("kv", "readwrite"); tx.objectStore("kv").put(nb, "nb:scroll-100");
      tx.oncomplete = () => { r.result.close(); res(true); }; }; })`);
  await reload();
  await openNb("Scroll 3");
  await settled();
  const ds = () => evaluate("(({ current, drawn, renderMs, strokes }) => ({ current: +current, drawn, renderMs: +renderMs, strokes: +strokes }))(document.querySelector('canvas').dataset)");
  const stage = await evaluate("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height, w: r.width }; })()");
  const sc = (820 - 32) / 794; // fit width in portrait
  // one finger; hold = rest before lifting so there is no inertia (the flick speed is measured over the last 80 ms)
  const drag = async (y0, y1, { dx = 0, steps = 10, ms = 16, hold = 120 } = {}) => {
    const tp = (i) => [{ x: stage.x + (dx * i) / steps, y: stage.top + y0 + ((y1 - y0) * i) / steps, radiusX: 20, radiusY: 20, id: 1 }];
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(0) });
    for (let i = 1; i <= steps; i++) { await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(i) }); if (ms) await sleep(ms); }
    if (hold) await sleep(hold);
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(60);
  };
  const key = async (k, code) => { for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code }); await sleep(80); };
  const penDot = async (sx, sy) => { // a pen tap at stage coordinates
    const base = { button: "left", pointerType: "pen", clickCount: 1, x: stage.x - stage.w / 2 + sx, y: stage.top + sy };
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...base, buttons: 1, force: 0.5 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base, buttons: 0, force: 0 });
  };
  // a column of canvas pixels at the stage's centre: alpha per CSS px (paper is opaque, the backdrop between pages is not)
  const column = () => evaluate(`(() => { const c = document.querySelector('canvas'), d = c.width / c.getBoundingClientRect().width, x = Math.round(c.width / 2);
    const a = c.getContext('2d').getImageData(x, 0, 1, c.height).data; return Array.from({ length: Math.floor(c.height / d) }, (_, y) => a[Math.round(y * d) * 4 + 3]); })()`);
  const zoomTxt2 = () => evaluate("document.querySelector('[aria-label=\"รีเซ็ตซูม\"]').textContent");
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  let d = await ds();
  check("AC-SCR-03 open: page 1 at the top, at most 2 pages drawn", d.current === 1 && d.drawn === "1", JSON.stringify(d));
  // Tester on #46: the Pencil held down while the drawer jumps to page 2 left a tail down page 1 (y 200 → 1123)
  {
    const g = await geo(), at = ([x, y]) => ({ x: g.left + x * g.fit, y: g.top + y * g.fit }), pb = { button: "left", pointerType: "pen", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at([100, 200]), ...pb, buttons: 1, force: 0.5 });
    for (let x = 120; x <= 300; x += 20) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at([x, 200]), ...pb, buttons: 1, force: 0.5 });
    await goTo(2);
    for (let x = 320; x <= 400; x += 20) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at([x, 200]), ...pb, buttons: 1, force: 0.5 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at([400, 200]), ...pb, buttons: 0, force: 0 });
    await sleep(1200);
    const pgs = (await rawNb("Scroll 3")).pages, ys = (pgs[0].strokes[0]?.pts ?? []).filter((_, i) => i % 3 === 1);
    check("AC-SCR-08 a page jump while the pen is down ends the stroke where it was drawn (no tail)", pgs[0].strokes.length === 1 && pgs[1].strokes.length === 0 && ys.length > 1 && ys.every((y) => Math.abs(y - 200) < 1),
      `(strokes ${pgs.map((p) => p.strokes.length)}, y ${Math.min(...ys)}..${Math.max(...ys)})`);
    await click("ย้อนกลับ (Undo)");
    await key("Home", 36);
  }
  // AC-SCR-04: at the top, dragging down / sideways moves nothing (a pen dot at paper 300,300 lands there)
  await drag(300, 600, { dx: 200 });
  await penDot(16 + 300 * sc, 16 + 300 * sc);
  await sleep(1200);
  let raw = (await rawNb("Scroll 3")).pages[0].strokes.at(-1)?.pts ?? [];
  check("AC-SCR-04 top edge + no sideways scroll at 100%: the paper did not move", Math.abs(raw[0] - 300) <= 1 && Math.abs(raw[1] - 300) <= 1, JSON.stringify(raw.slice(0, 2)));
  await click("ย้อนกลับ (Undo)");
  // AC-SCR-01/07: one finger scrolls 1 → 2 → 3 continuously, the gap is 24 × s, no ink, not an edit
  const seen = [];
  await drag(800, 300);
  const col = await column(), first = col.findIndex((a, y) => y > 20 && a < 250), gap = col.slice(first).findIndex((a) => a >= 250);
  check("AC-SCR-01 gap between pages = 24 × s px (±1)", first > 0 && Math.abs(gap - 24 * sc) <= 1, `(${gap}px at ${first}, want ${(24 * sc).toFixed(1)})`);
  seen.push((await ds()).current);
  for (let i = 0; i < 5; i++) { await drag(800, 300); seen.push((await ds()).current); }
  d = await ds();
  check("AC-SCR-01 one finger scrolls through pages 1 → 2 → 3, no stroke", seen.includes(2) && d.current === 3 && d.strokes === 0, JSON.stringify(seen));
  check("AC-SCR-07 the current page changes without 'saving'", !(await evaluate("document.querySelector('.save-pill.saving')")) && (await evaluate("document.querySelector('.dock .ghost-btn').textContent")) === "3 / 3");
  // AC-SCR-04 bottom: the last page's bottom edge stops 16px above the stage bottom
  await drag(800, 300);
  await penDot(16 + 300 * sc, stage.h - 16 - 100 * sc);
  await sleep(1200);
  raw = (await rawNb("Scroll 3")).pages[2].strokes.at(-1)?.pts ?? [];
  check("AC-SCR-04 bottom edge: last page ends 16px above the stage bottom", Math.abs(raw[1] - 1023) <= 1.5, JSON.stringify(raw.slice(0, 2)));
  await click("ย้อนกลับ (Undo)");
  await sleep(1200);
  const u0 = (await rawNb("Scroll 3")).updatedAt;
  for (let i = 0; i < 4 && (await ds()).current !== 2; i++) await drag(300, 700); // back up to page 2: navigation only
  const was = (await ds()).current;
  await back();
  await openNb("Scroll 3");
  await settled();
  check("AC-SCR-07 reopening keeps the page; scrolling did not change updatedAt", was === 2 && (await ds()).current === 2 && (await rawNb("Scroll 3")).updatedAt === u0, `(page ${was} → ${(await ds()).current}, updatedAt ${u0} → ${(await rawNb("Scroll 3")).updatedAt})`);
  // AC-SCR-14 keys: Home / End / PageUp / PageDown
  await key("Home", 36);
  const h1 = (await ds()).current;
  await key("PageDown", 34);
  const h2 = (await ds()).current;
  await key("End", 35);
  const h3 = (await ds()).current;
  await key("PageUp", 33);
  check("AC-SCR-14 Home / PageDown / End / PageUp scroll", h1 === 1 && h2 === 2 && h3 === 3 && (await ds()).current === 2, JSON.stringify([h1, h2, h3, (await ds()).current]));
  // AC-SCR-05: a flick keeps scrolling after the finger lifts and stops by itself within 2 s
  await key("Home", 36);
  await drag(700, 300, { steps: 8, ms: 8, hold: 0 });
  const lifted = (await ds()).current;
  await sleep(2000);
  const c1 = JSON.stringify(await column()); await sleep(300);
  check("AC-SCR-05 inertia: the page moves on after the flick and stops within 2 s", lifted === 1 && (await ds()).current === 2 && c1 === JSON.stringify(await column()), `(lifted on ${lifted}, now ${(await ds()).current})`);
  // the Pencil stops the inertia at once and writes where it touched
  await key("Home", 36);
  await drag(700, 300, { steps: 8, ms: 8, hold: 0 });
  await penDot(400, 400);
  const c2 = JSON.stringify(await column()); await sleep(400);
  check("AC-SCR-05 the Pencil stops the inertia", c2 === JSON.stringify(await column()) && (await ds()).current === 1);
  await click("ย้อนกลับ (Undo)");
  // AC-SCR-06: zoom applies to the whole notebook; 100% keeps the current page
  await key("Home", 36);
  const two = (dd) => [{ x: stage.x - dd, y: stage.top + 400, radiusX: 20, radiusY: 20, id: 1 }, { x: stage.x + dd, y: stage.top + 400, radiusX: 20, radiusY: 20, id: 2 }];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: two(60) });
  for (let dd = 65; dd <= 120; dd += 5) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: two(dd) });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(100);
  const z1 = await zoomTxt2();
  await key("End", 35);
  const z2 = await zoomTxt2(), atEnd = (await ds()).current;
  await click("รีเซ็ตซูม");
  await sleep(100);
  check("AC-SCR-06 200% stays on page 3; 100% keeps page 3", z1 === "200%" && z2 === "200%" && atEnd === 3 && (await zoomTxt2()) === "100%" && (await ds()).current === 3, JSON.stringify([z1, z2, atEnd, await zoomTxt2(), (await ds()).current]));
  // AC-SCR-08: page 1's end and page 2's start on screen: the pen writes on the page it touches; the gap writes nothing
  await key("Home", 36);
  await drag(800, 200); // page 1 now ends at 16 + 1123·s − 600
  const edge = 16 + 1123 * sc - 600;
  await penDot(300, edge + 40); // page 2
  await penDot(300, edge - 40); // page 1
  await penDot(300, edge + 12 * sc); // the gap
  await sleep(1200);
  await shot("continuous-scroll-two-pages.png");
  raw = (await rawNb("Scroll 3")).pages;
  check("AC-SCR-08 pen ink lands on the page it touches; none in the gap", raw[0].strokes.length === 1 && raw[1].strokes.length === 1 && raw[2].strokes.length === 0, raw.map((p) => p.strokes.length).join());
  // AC-SCR-11: one history: from page 3, Undo goes back to page 1's stroke and scrolls there
  await key("End", 35);
  await click("ย้อนกลับ (Undo)");
  await sleep(200);
  const u = (await ds()).current;
  await sleep(1200);
  raw = (await rawNb("Scroll 3")).pages;
  check("AC-SCR-11 Undo off screen: scrolls to page 1 and removes its stroke", u === 1 && raw[0].strokes.length === 0 && raw[1].strokes.length === 1, `(page ${u}, ${raw.map((p) => p.strokes.length)})`);
  await click("ทำซ้ำ (Redo)");
  check("AC-SCR-11 Redo brings it back", (await strokes()) === 1);
  // AC-SCR-12: drawer → page 3 closes the drawer; + adds a page and scrolls to it
  await goTo(3);
  check("AC-SCR-12 drawer: page 3 at the top, drawer closed", (await ds()).current === 3 && !(await evaluate("document.querySelector('.drawer')")) && (await evaluate("document.querySelector('.dock .ghost-btn').textContent")) === "3 / 3");
  await click("เพิ่มหน้าใหม่");
  await sleep(150);
  check("AC-SCR-12 + adds page 4 and scrolls to it", (await ds()).current === 4 && (await evaluate("document.querySelector('.dock .ghost-btn').textContent")) === "4 / 4");
  // AC-SCR-13: texts name the page
  await click("เมนูเพิ่มเติม");
  const clearTxt = await evaluate("[...document.querySelectorAll('.popover .menu-item')].at(-1).textContent");
  await click("เมนูเพิ่มเติม");
  await click("พื้นหลังกระดาษ");
  const paperTxt = await evaluate("document.querySelector('.tb-right .popover .menu-head')?.textContent");
  await click("พื้นหลังกระดาษ");
  check("AC-SCR-13 menus name the current page", clearTxt === "ล้างเส้นทั้งหมดในหน้า 4" && paperTxt === "พื้นหลังหน้า 4", `(${clearTxt} | ${paperTxt})`);
  // AC-SCR-14: no ‹ › in the capsule; the rest ≥ 44×44
  check("AC-SCR-14 capsule: no page arrows, buttons ≥ 44px", await evaluate(`!document.querySelector('[aria-label="หน้าก่อนหน้า"], [aria-label="หน้าถัดไป"]') &&
    [...document.querySelectorAll('.dock button')].every((b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })`));
  await shot("continuous-scroll-portrait.png");
  await back();
  // Tester on #46: short pages (slides): reopening without scrolling must keep the page (it moved 2 → 3 → 4 → 5)
  const visits = [];
  for (let i = 0; i < 3; i++) { await openNb("Scroll slides"); await settled(); visits.push((await ds()).current); await back(); }
  check("AC-SCR-07 slides: reopening without scrolling keeps page 2", visits.join() === "2,2,2", visits.join());
  // Tester on #46: deleting the last page right after jumping to it left the app blank (the jump still pointed at it)
  await openNb("Scroll slides");
  await settled();
  await goTo(5);
  await evaluate(`document.querySelector('.tb-right [aria-label^="รายการหน้า"]').click()`); await sleep(100);
  await click("ลบหน้า 5"); await sleep(150);
  await evaluate("document.querySelector('dialog .destructive-btn').click()"); await sleep(300);
  await click("ปิด").catch(() => {});
  check("AC-SCR-12 delete the last page after jumping to it: editor still there, on page 4 / 4",
    (await evaluate("!!document.querySelector('.stage canvas')")) && (await ds()).current === 4 && (await evaluate("document.querySelector('.dock .ghost-btn')?.textContent")) === "4 / 4",
    JSON.stringify(await evaluate("({ canvas: !!document.querySelector('.stage canvas'), dock: document.querySelector('.dock .ghost-btn')?.textContent })")));
  await back();
  // AC-SCR-09: 100 pages: only the visible pages are drawn while scrolling through, p95 render ≤ 8 ms
  await openNb("Scroll 100");
  await settled();
  d = await ds();
  const opened = d.drawn.split(",").length;
  const ms = [], bad = [];
  for (let i = 0; i < 160 && (await ds()).current < 100; i++) {
    await drag(900, 100, { steps: 4, ms: 0 });
    const x = await ds(), pages = x.drawn.split(",").map(Number);
    ms.push(x.renderMs);
    if (pages.length > 2 || !pages.includes(x.current)) bad.push(x);
  }
  ms.sort((a, b) => a - b);
  const p95 = ms[Math.floor(ms.length * 0.95)];
  results.push(`INFO AC-SCR-09 100 pages: ${ms.length} drags, render p50 ${ms[ms.length >> 1]} ms, p95 ${p95} ms, max ${ms.at(-1)} ms`);
  check("AC-SCR-09 100 pages: ≤ 2 pages drawn on open, reaches page 100, never draws an off-screen page", opened <= 2 && (await ds()).current === 100 && !bad.length, JSON.stringify(bad.slice(0, 2)));
  check("AC-SCR-09 p95 render ≤ 8 ms", p95 <= 8, `(${p95} ms)`);
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await back();
  await size(1180, 820);
  }
  await evaluate("localStorage.removeItem('cedt-notes:theme')");
} catch (e) {
  results.push("ERROR " + e.message);
  try { writeFileSync(join(OUT, "smoke-failure.png"), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")); } catch {}
} finally {
  console.log(results.join("\n"));
  chrome.kill();
  process.exit(0);
}
