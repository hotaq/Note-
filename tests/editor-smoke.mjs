// Smoke test: drives the Library + Editor in headless Chrome over CDP with real pen/touch input and saves screenshots.
// Usage: npm run dev (port 1420), then: node tests/editor-smoke.mjs docs/screenshots
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, existsSync, readFileSync } from "node:fs";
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
  await clickText(".lib-top .cta-btn", "สมุดใหม่");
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
  // iOS fingertips are ~40px wide: with finger drawing on they draw; a palm-sized (100px) contact never does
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
  await swipe(50, 560);
  check("finger draw: 100px palm ignored", (await strokes()) === drawn + 1);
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
  await size(900, 700);
  check("BUG-24 900px: card subject names fully visible", await subjFits());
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
  await click("หน้าก่อนหน้า").catch(() => {});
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
  const waitPdf = async (name) => {
    for (let i = 0; i < 50; i++) {
      if (existsSync(join(dl, name))) return readFileSync(join(dl, name));
      await sleep(200);
    }
    throw new Error(`no download ${name}`);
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
  writeFileSync(join(dl, "whole.pdf"), whole);
  // first page → PNG with macOS sips (AC-PDF-02: white paper, dark ink)
  spawnSync("sips", ["-s", "format", "png", "-Z", "1400", join(dl, "whole.pdf"), "--out", join(OUT, "pdf-page1.png")]);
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
  for (let i = 0; i < 50 && !(await evaluate("document.querySelector('dialog .done')?.textContent ?? ''")).includes("สำเร็จ"); i++) await sleep(200);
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

  // BUG-25: the title clamp sits on an inner span (WebKit ignores -webkit-line-clamp on <button>)
  await openNb("Week 05");
  check("BUG-25 title ellipsis on inner span", await evaluate(`(() => { const sp = document.querySelector("button.nb-title > span");
    return !!sp && getComputedStyle(sp).webkitLineClamp === "1" && getComputedStyle(sp.parentElement).webkitLineClamp !== "1"; })()`));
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
  await evaluate("localStorage.removeItem('cedt-notes:theme')");
} catch (e) {
  results.push("ERROR " + e.message);
  try { writeFileSync(join(OUT, "smoke-failure.png"), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")); } catch {}
} finally {
  console.log(results.join("\n"));
  chrome.kill();
  process.exit(0);
}
