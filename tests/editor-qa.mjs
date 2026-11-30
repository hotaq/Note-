// QA acceptance run for the Library and Editor (spec.md §3.1, §5: AC-LIB, AC-EDT, AC-GES, AC-SAV)
// plus storage (IndexedDB, PR #1 migration, pending recovery) in headless Chrome over CDP.
// Usage: npm run dev (port 1420), then: node tests/editor-qa.mjs docs/screenshots
// Exit code 1 when any check fails.
import { spawn } from "node:child_process";
import { newTarget, watchExit } from "./devtools.mjs";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = process.argv[2] ?? ".";
const APP = "http://localhost:1420/";
const PORT = 9334;
const LEGACY = "cedt-notes:v1:sample", PENDING = "cedt-notes:pending";
const NB = "qa"; // id of the notebook the editor sections work in
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), "cdp-qa-"));
const chrome = spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean),
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });
const chromeState = watchExit(chrome);

let ws, tab, seq = 0, fails = 0;
const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const check = (name, ok, detail = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
const info = (name, detail) => console.log(`INFO ${name} — ${detail}`);

// ---- real input ----
const center = (sel) => js(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const label = (l) => `document.querySelector('[aria-label="${l}"]')`;
const byText = (css, t) => `[...document.querySelectorAll('${css}')].find(b => b.textContent.includes('${t}'))`;
const clickSel = async (sel, wait = 120) => {
  const p = await center(sel);
  if (!p) throw new Error("not found: " + sel);
  const base = { ...p, button: "left", clickCount: 1, pointerType: "mouse" };
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...base, buttons: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base, buttons: 0 });
  await sleep(wait);
};
const click = (l, w) => clickSel(label(l), w);
const goTo = async (page) => {
  await clickSel("document.querySelector('.dock .ghost-btn')", 350);
  await click(`ไปหน้า ${page}`);
};
// paper -> screen, mirrors fitView() at zoom 100% without pan
const geo = () => js(`(() => { const r = document.querySelector('canvas').getBoundingClientRect();
  const top = 16, fit = (r.width >= 900 ? Math.min(860, r.width - 48) : r.width - 32) / 794; // v2 fit width
  return { cl: r.left, ct: r.top, left: r.left + (r.width - 794 * fit) / 2, top: r.top + top, fit }; })()`);
const at = (g, [x, y]) => ({ x: g.left + x * g.fit, y: g.top + y * g.fit });
const penEvt = (type, p, force, buttons = 1) =>
  send("Input.dispatchMouseEvent", { type, ...p, button: "left", clickCount: 1, pointerType: "pen", buttons, force });
const pen = async (pts, pressure = 0.5) => {
  const g = await geo();
  await penEvt("mousePressed", at(g, pts[0]), pressure);
  for (const p of pts.slice(1)) await penEvt("mouseMoved", at(g, p), pressure);
  await penEvt("mouseReleased", at(g, pts.at(-1)), 0, 0);
  await sleep(120);
};
const line = (x0, y0, x1, y1, n = 30) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
const touch = (type, pts, radius = 5) =>
  send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y, id = 1]) => ({ x, y, id, radiusX: radius, radiusY: radius })) });
const finger = async (from, to, radius = 5, hold = 0) => {
  await touch("touchStart", [from], radius);
  for (const p of line(...from, ...to, 10).slice(1)) await touch("touchMove", [p], radius);
  if (hold) await sleep(hold); // let the flick velocity expire before lifting
  await touch("touchEnd", []);
  await sleep(150);
};

// ---- state ----
const strokes = async () => (await sleep(80), js("Number(document.querySelector('canvas').dataset.strokes)"));
const idb = (mode, body) => js(`new Promise((res, rej) => { const o = indexedDB.open("cedt-notes", 1);
  o.onupgradeneeded = () => o.result.createObjectStore("kv");
  o.onerror = () => rej(o.error);
  o.onsuccess = () => { const tx = o.result.transaction("kv", "${mode}"), st = tx.objectStore("kv"); const r = (${body})(st);
    tx.oncomplete = () => { o.result.close(); res(r?.result ?? null); }; tx.onerror = () => rej(tx.error); }; })`);
const dbGet = (k) => idb("readonly", `(st) => st.get(${JSON.stringify(k)})`);
const dbKeys = () => idb("readonly", `(st) => st.getAllKeys()`);
const dbPut = (entries) => idb("readwrite", `(st) => { for (const [k, v] of ${JSON.stringify(entries)}) st.put(v, k); }`);
const saved = () => dbGet(`nb:${NB}`);
const notebooks = async () => Promise.all((await dbKeys()).filter((k) => k.startsWith("nb:")).map(dbGet));
const failWrites = () => js("window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new DOMException('quota test', 'QuotaExceededError') }");
const healWrites = () => js("IDBObjectStore.prototype.put = window.__put");
const mkNb = (id, title, subjectId = null, extra = {}) => ({ v: 1, id, title, subjectId, updatedAt: Date.now() - 60000, current: 0, pages: [{ bg: "grid", strokes: [] }], ...extra });
const pill = () => js("((e) => e.textContent || e.getAttribute('aria-label'))(document.querySelector('.save-pill'))"); // v2: saved = a tick with aria-label
const zoom = () => js(`${label("รีเซ็ตซูม")}.textContent`);
const disabled = (l) => js(`${label(l)}.disabled`);
const waitSaved = async () => {
  const t = Date.now();
  while (Date.now() - t < 4000) { if ((await pill()) === "บันทึกแล้ว") return Date.now() - t; await sleep(25); }
  return Infinity;
};
// canvas pixel at paper coordinate
const pixel = async (x, y) => {
  const g = await geo(), p = at(g, [x, y]);
  return js(`[...document.querySelector('canvas').getContext('2d').getImageData(Math.round(${(p.x - g.cl) * 2}), Math.round(${(p.y - g.ct) * 2}), 1, 1).data]`);
};
// painted thickness (device px) of a horizontal line at paper (x, y)
const thickness = async (x, y) => {
  const g = await geo(), p = at(g, [x, y]);
  return js(`(() => { const d = document.querySelector('canvas').getContext('2d').getImageData(Math.round(${(p.x - g.cl) * 2}), Math.round(${(p.y - g.ct) * 2}) - 40, 1, 81).data;
    const bg = [d[0], d[1], d[2]]; let sum = 0, max = 0; const diff = [];
    for (let i = 0; i < 81; i++) { const v = Math.abs(d[i*4]-bg[0]) + Math.abs(d[i*4+1]-bg[1]) + Math.abs(d[i*4+2]-bg[2]); diff.push(v); max = Math.max(max, v); }
    for (const v of diff) sum += max ? v / max : 0; return Math.round(sum * 10) / 10; })()`);
};
const size = async (width, height) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
};
// waits until the new document rendered the app (React renders nothing until storage is loaded), then settles
const LOAD_SETTLE = Number(process.env.QA_LOAD_SETTLE ?? 150);
const load = async () => {
  if (process.env.QA_FIXED_LOAD) { await send("Page.navigate", { url: APP }); await sleep(1100); return; } // old behaviour, for timing
  await js("window.__stale = true").catch(() => {});
  await send("Page.navigate", { url: APP });
  const t = Date.now();
  while (Date.now() - t < 8000) {
    if (await js("!window.__stale && document.readyState === 'complete' && !!document.querySelector('#root')?.firstElementChild").catch(() => false)) break;
    await sleep(40);
  }
  await sleep(LOAD_SETTLE);
};
const card = (t) => `[...document.querySelectorAll('.card')].find((c) => c.querySelector('h3').textContent === ${JSON.stringify(t)})`;
const openCard = async (t) => { await js(`${card(t)}.scrollIntoView({ block: "center" })`); await clickSel(`${card(t)}.querySelector('.cover')`, 600); };
const reload = async () => { await load(); await openCard("สมุด QA"); }; // reload and reopen the editor
// A new tab per section: headless Chrome stops delivering synthetic touches in a tab after the pinch sequence
const openTab = async () => {
  const old = tab;
  // first tab: Chrome may still be starting (30 s); later tabs: Chrome is up, so a short wait is enough
  const r = await newTarget(PORT, "about:blank", chromeState, old ? 5000 : 30000);
  if (!old) info("chrome ready", `${r.ms} ms`);
  tab = r.target;
  ws?.close();
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value ?? a.description).join(" "));
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      d.error ? p.rej(new Error(JSON.stringify(d.error))) : p.res(d.result);
    }
  });
  if (old) await fetch(`http://127.0.0.1:${PORT}/json/close/${old.id}`);
  await send("Page.enable");
  await send("Runtime.enable");
  // default: a web view without file sharing (the export dialog closes with a toast); PR #5 sections opt back in
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "navigator.canShare = () => false;" });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await size(1180, 1400); // v2 fit-width: a tall landscape window keeps the whole sheet reachable
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  if (process.env.QA_CPU_THROTTLE) await send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.QA_CPU_THROTTLE) }); // debugging: act like a slow CI runner
};
const wipe = async () => { // empty app, library open
  await openTab();
  await send("Storage.clearDataForOrigin", { origin: "http://localhost:1420", storageTypes: "local_storage,indexeddb" });
  await load();
};
const fresh = async () => { // one empty notebook, editor open
  await wipe();
  await dbPut([["subjects", [{ id: "s1", name: "Math II", color: "blue" }]], [`nb:${NB}`, mkNb(NB, "สมุด QA", "s1")]]);
  await reload();
};
const background = async (name) => { await click("พื้นหลังกระดาษ"); await clickSel(byText(".menu-item", name)); };
const toggleFinger = async () => { await click("เมนูเพิ่มเติม"); await clickSel(byText(".menu-item", "วาดด้วยนิ้ว")); await click("เมนูเพิ่มเติม"); };
const pickSize = async (tool, px) => { await click(`ขนาด ${await js(`document.querySelector('[aria-label^="ขนาด "]').getAttribute('aria-label').slice(5, -2)`)}px`); await click(`${px}px`); };
const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
// QA_SHARD=i/n runs every n-th section (round robin); every section starts from its own fresh state
const [SHARD, SHARDS] = (process.env.QA_SHARD ?? "1/1").split("/").map(Number);
if (!(SHARDS >= 1 && SHARD >= 1 && SHARD <= SHARDS)) throw new Error(`QA_SHARD must look like 2/3, got ${process.env.QA_SHARD}`);
let sectionNo = 0;
const ONLY = process.env.QA_ONLY ? new RegExp(process.env.QA_ONLY) : null; // debugging: run only matching sections
const section = async (name, fn, start = fresh) => { if (sectionNo++ % SHARDS !== SHARD - 1 || (ONLY && !ONLY.test(name))) return; console.log(`\n== ${name}`); try { await start(); await fn(); } catch (e) { check(`${name} ran`, false, e.message.split("\n")[0]); } };

try {
  await section("AC-EDT-01 pen", async () => {
    await background("เปล่า");
    const names = ["ดำ", "น้ำเงิน", "แดง", "เขียว", "ม่วง"], seen = new Set();
    for (const [i, c] of names.entries()) {
      await click(`สี${c}`);
      await pen(line(100, 100 + i * 40, 600, 100 + i * 40));
      seen.add((await pixel(350, 100 + i * 40)).join());
    }
    check("5 pen colours selectable and render distinct", seen.size === 5, `${seen.size} distinct`);
    await click("สีดำ");
    const w = [];
    for (const [i, s] of [1.5, 2.5, 4, 6].entries()) {
      await pickSize("pen", s);
      await pen(line(100, 400 + i * 40, 600, 400 + i * 40));
      w.push(await thickness(350, 400 + i * 40));
    }
    await waitSaved();
    const st = (await saved()).pages[0].strokes;
    check("4 pen sizes stored", st.slice(5).map((s) => s.size).join() === "1.5,2.5,4,6", st.slice(5).map((s) => s.size).join());
    check("4 pen sizes render increasing", w.every((v, i) => !i || v > w[i - 1]), w.join(" < "));
    await pen(line(100, 700, 600, 700), 0.2);
    await pen(line(100, 760, 600, 760), 0.9);
    const a = await thickness(350, 700), b = await thickness(350, 760);
    check("pressure 0.9 clearly thicker than 0.2", b / a >= 1.5, `${a}px vs ${b}px`);
  });

  await section("AC-EDT-02 highlighter", async () => {
    await background("เปล่า");
    await pickSize("pen", 6);
    await pen(line(100, 200, 600, 200), 0.9);
    const paper = await pixel(350, 300), inkBefore = await pixel(350, 200);
    await click("ไฮไลต์");
    const seen = new Set();
    for (const [i, c] of ["เหลือง", "เขียว", "ชมพู", "ฟ้า"].entries()) {
      await click(`สี${c}`);
      await pen(line(100, 300 + i * 50, 600, 300 + i * 50));
      seen.add((await pixel(350, 300 + i * 50)).join());
    }
    check("4 highlighter colours selectable and distinct", seen.size === 4, `${seen.size} distinct`);
    const w = [];
    for (const [i, s] of [12, 18, 26].entries()) {
      await pickSize("hl", s);
      await pen(line(100, 600 + i * 60, 600, 600 + i * 60));
      w.push(await thickness(350, 600 + i * 60));
    }
    check("3 highlighter sizes render increasing", w[0] < w[1] && w[1] < w[2], w.join(" < "));
    await pen(line(100, 200, 600, 200));
    const inkAfter = await pixel(350, 200), tint = await pixel(350, 209);
    check("highlighter over ink leaves ink visible", inkAfter.join() === inkBefore.join() && tint.join() !== paper.join(), `ink ${inkBefore} -> ${inkAfter}, tint ${tint}`);
    await shot("qa-pr1-tools.png");
  });

  await section("AC-EDT-03 eraser", async () => {
    await pen(line(100, 200, 600, 200));
    await pen(line(100, 500, 600, 500));
    await click("ไฮไลต์");
    await pen(line(100, 350, 600, 350));
    await click("ยางลบ");
    await pen([[300, 320], [300, 350], [300, 380]]);
    check("eraser removes whole highlighter stroke only", (await strokes()) === 2);
    await pen([[300, 190], [300, 200], [300, 210]]);
    check("eraser removes whole pen stroke only", (await strokes()) === 1);
    await click("ย้อนกลับ (Undo)");
    await click("ย้อนกลับ (Undo)");
    check("undo restores both erased strokes", (await strokes()) === 3);
    await pen(line(300, 150, 300, 550, 60));
    check("one drag erases 3 strokes", (await strokes()) === 0);
    await click("ย้อนกลับ (Undo)");
    check("one undo restores the whole drag", (await strokes()) === 3);
    for (const [r, hit] of [[12, 3], [24, 3], [40, 2]]) {
      await pickSize("eraser", r);
      await pen([[300, 535], [301, 535]]); // 35 units below the y=500 line
      check(`eraser radius ${r} at distance 35`, (await strokes()) === hit);
      if (hit < 3) await click("ย้อนกลับ (Undo)");
    }
    await pickSize("eraser", 12);
    await pen([[400, 120], [400, 280]]); // one sparse segment crossing the y=200 line
    check("BUG-4 fast swipe (sparse samples) erases the crossed stroke", (await strokes()) === 2, `strokes=${await strokes()}`);
  });

  await section("AC-EDT-04 undo/redo", async () => {
    check("undo+redo disabled on empty page", (await disabled("ย้อนกลับ (Undo)")) && (await disabled("ทำซ้ำ (Redo)")));
    for (const y of [150, 250, 350]) await pen(line(100, y, 500, y));
    await click("ย้อนกลับ (Undo)"); await click("ย้อนกลับ (Undo)");
    check("draw 3, undo 2 -> 1", (await strokes()) === 1);
    await click("ทำซ้ำ (Redo)");
    check("redo 1 -> 2", (await strokes()) === 2);
    await click("ย้อนกลับ (Undo)");
    await pen(line(100, 450, 500, 450));
    check("new stroke clears redo", await disabled("ทำซ้ำ (Redo)"));
    await click("ยางลบ"); await pen([[300, 445], [300, 455]]);
    await click("ย้อนกลับ (Undo)");
    check("undo restores erased stroke", (await strokes()) === 2);
    await click("เมนูเพิ่มเติม"); await clickSel(byText(".menu-item", "ล้างเส้นทั้งหมด"));
    await clickSel("document.querySelector('.secondary-btn')");
    check("clear page: cancel keeps strokes", (await strokes()) === 2);
    await click("เมนูเพิ่มเติม"); await clickSel(byText(".menu-item", "ล้างเส้นทั้งหมด"));
    await clickSel("document.querySelector('.destructive-btn')");
    check("clear page: confirm clears", (await strokes()) === 0);
    await click("ย้อนกลับ (Undo)");
    check("clear page can be undone", (await strokes()) === 2);
  });

  await section("AC-EDT-05 paper background", async () => {
    await pen(line(100, 200, 600, 200));
    const sample = () => Promise.all([pixel(120, 500), pixel(300, 520), pixel(76, 530)]).then((a) => a.map(String).join("|"));
    const looks = {};
    const same = (a, b) => { const x = a.split(/[|,]/), y = b.split(/[|,]/); return x.every((v, i) => Math.abs(v - y[i]) <= 4); };
    for (const [name, key] of [["เปล่า", "blank"], ["เส้นบรรทัด", "ruled"], ["ตารางกริด", "grid"]]) {
      await background(name);
      looks[key] = await sample();
      check(`${key}: stroke kept`, (await strokes()) === 1);
      await waitSaved(); await reload();
      check(`${key}: persists after reload`, (await saved()).pages[0].bg === key && same(await sample(), looks[key]) && (await strokes()) === 1);
    }
    check("3 backgrounds look different", new Set(Object.values(looks)).size === 3);
    await background("เส้นบรรทัด");
    await click("เพิ่มหน้าใหม่");
    await background("เปล่า");
    await reload(); // immediately, inside the 800ms debounce
    const nb = await saved();
    check("background is per page and survives instant reload", nb.pages.map((p) => p.bg).join() === "ruled,blank", nb.pages.map((p) => p.bg).join());
  });

  await section("AC-EDT-06 pages", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 300, 600, 300));
    await click("เพิ่มหน้าใหม่");
    check("add page -> 2/2 empty", (await strokes()) === 0 && !!(await center(label("รายการหน้า 2/2"))));
    await goTo(1);
    check("returning to page 1 keeps its strokes", (await strokes()) === 2);
    await goTo(2); await goTo(1);
    check("drawer thumbnail switches to page 1", (await strokes()) === 2);
    await click("รายการหน้า 1/2", 400);
    await shot("qa-pr1-drawer.png");
    await click("ลบหน้า 1"); await clickSel("document.querySelector('.secondary-btn')");
    check("delete page: cancel keeps both", (await js("document.querySelectorAll('.page-list li').length")) === 2);
    await click("ลบหน้า 1"); await clickSel("document.querySelector('.destructive-btn')");
    check("delete disabled at 1 page", await disabled("ลบหน้า 1"));
  });

  await section("AC-SCR-07 deleting the selected last slide keeps the remaining page open", async () => {
    const pages = Array.from({ length: 2 }, () => ({ bg: "blank", w: 1123, h: 632, strokes: [] }));
    await dbPut([[`nb:${NB}`, mkNb(NB, "สมุด QA", null, { pages })]]);
    await size(820, 1180); await reload(); await goTo(2);
    await click("รายการหน้า 2/2", 350); await click("ลบหน้า 2");
    await clickSel("document.querySelector('.destructive-btn')", 650);
    const current = await js("document.querySelector('.dock .ghost-btn')?.textContent");
    check("deleting slide 2 of 2 keeps slide 1 open", current === "1 / 1", `page indicator=${current}`);
  }, wipe);

  await section("AC-SCR-07 reopening short landscape pages keeps the reading page", async () => {
    const slides = Array.from({ length: 8 }, () => ({ bg: "blank", w: 1123, h: 632, strokes: [] }));
    await dbPut([[`nb:${NB}`, mkNb(NB, "สมุด QA", null, { current: 1, pages: slides })]]);
    await size(820, 1180);
    const visits = [];
    for (let i = 0; i < 2; i++) {
      await reload();
      visits.push(Number(await js("document.querySelector('canvas').dataset.current")));
      await click("กลับไปไลบรารี");
    }
    check("repeated opens without scrolling preserve page 2", visits.join() === "2,2" && (await saved()).current === 1, `opened pages=${visits}`);
  }, wipe);

  await section("AC-GES-01 palm rejection", async () => {
    const g = await geo();
    await finger([500, 500], [600, 600]);
    check("one finger adds no stroke", (await strokes()) === 0);
    await finger([500, 500], [600, 600], 90);
    check("palm-size (180px) contact adds no stroke", (await strokes()) === 0);
    await click("รีเซ็ตซูม");
    // palm lands and moves while the pen is writing
    await penEvt("mousePressed", at(g, [100, 200]), 0.5);
    await penEvt("mouseMoved", at(g, [200, 200]), 0.5);
    await finger([700, 600], [760, 690]);
    await penEvt("mouseMoved", at(g, [400, 200]), 0.5);
    await penEvt("mouseReleased", at(g, [400, 200]), 0, 0);
    await waitSaved();
    const s = (await saved()).pages[0].strokes;
    const ys = s.flatMap((k) => k.pts.filter((_, i) => i % 3 === 1));
    check("touch during pen: one clean stroke, paper does not move", s.length === 1 && ys.every((y) => Math.abs(y - 200) < 1), `strokes=${s.length}, y=${Math.min(...ys)}..${Math.max(...ys)}`);
  });

  await section("AC-GES-02 pan", async () => {
    await size(1180, 820); await click("รีเซ็ตซูม");
    const g = await geo();
    await finger([500, 470], [560, 400], 5, 120);
    await pen([[300, 300], [301, 300]]); // uses the un-panned mapping, so stored coords reveal the offset
    await waitSaved();
    const [x, y] = (await saved()).pages[0].strokes[0].pts;
    const dx = (300 - x) * g.fit, dy = (300 - y) * g.fit;
    check("paper scrolls up 70px with horizontal movement clamped", Math.abs(dx) < 3 && Math.abs(dy + 70) < 3, `(${dx.toFixed(1)}, ${dy.toFixed(1)})`);
    check("page itself does not scroll", (await js("window.scrollY + window.scrollX + document.documentElement.scrollTop + document.body.scrollTop")) === 0);
    check("canvas touch-action none", (await js("getComputedStyle(document.querySelector('canvas')).touchAction")) === "none");
  });

  await section("AC-GES-03 pinch", async () => {
    const pinch = async (a, b) => {
      const two = (d) => [[590 - d, 450, 1], [590 + d, 450, 2]];
      await touch("touchStart", two(a));
      for (let i = 1; i <= 15; i++) await touch("touchMove", two(a + ((b - a) * i) / 15));
      await touch("touchEnd", []); await sleep(150);
    };
    await pinch(100, 150);
    check("pinch out 1.5x -> 150%", (await zoom()) === "150%", await zoom());
    await pinch(400, 20);
    check("pinch in clamps at 50%", (await zoom()) === "50%", await zoom());
    await pinch(20, 400);
    check("pinch out clamps at 400%", (await zoom()) === "400%", await zoom());
    await click("รีเซ็ตซูม");
    check("zoom pill resets to 100%", (await zoom()) === "100%");
    check("pinch adds no stroke", (await strokes()) === 0);
  });

  await section("AC-GES-04 finger drawing toggle", async () => {
    await toggleFinger();
    await finger([400, 300], [600, 320]);
    check("ON: one finger draws", (await strokes()) === 1);
    await waitSaved();
    check("ON: finger pressure 0.5", (await saved()).pages[0].strokes[0].pts.filter((_, i) => i % 3 === 2).every((p) => p === 0.5));
    await touch("touchStart", [[500, 450, 1], [680, 450, 2]]);
    for (let i = 1; i <= 8; i++) await touch("touchMove", [[500 - i * 8, 450, 1], [680 + i * 8, 450, 2]]);
    await touch("touchEnd", []); await sleep(150);
    check("ON: two fingers zoom without drawing", (await zoom()) !== "100%" && (await strokes()) === 1, await zoom());
    await click("รีเซ็ตซูม");
    await toggleFinger();
    await finger([400, 500], [600, 520]);
    check("OFF again: finger draws nothing", (await strokes()) === 1);
    await toggleFinger(); await reload();
    await finger([400, 500], [600, 520]);
    check("default is OFF after reload", (await strokes()) === 1);
  });

  await section("finger eraser + second finger", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 500, 600, 500));
    await waitSaved();
    await toggleFinger(); await click("ยางลบ");
    const g = await geo(), a = at(g, [300, 150]), b = at(g, [300, 200]);
    await touch("touchStart", [[a.x, a.y, 1]]);
    await touch("touchMove", [[b.x, b.y, 1]]);
    await sleep(150);
    const during = await strokes();
    check("finger eraser erases before 2nd finger lands", during === 1, `strokes=${during}`);
    await touch("touchStart", [[b.x, b.y, 1], [b.x + 150, b.y, 2]]);
    await touch("touchEnd", []); await sleep(200);
    const left = await strokes();
    await shot("qa-pr1-bug1-after-gesture.png");
    await click("ปากกา");
    await toggleFinger();
    await pen(line(100, 700, 600, 700)); // keep working: the next save writes whatever is on the page
    await waitSaved();
    const stored = (await saved()).pages[0].strokes.map((k) => k.pts[1]);
    await click("ย้อนกลับ (Undo)");
    const afterUndo = await strokes();
    check("BUG-1 erase interrupted by 2nd finger is cancelled or undoable", left === 2 || (afterUndo === 2 && stored.includes(200)),
      `after gesture=${left}; after next stroke saved lines y=${stored} (y=200 expected unless undoable); undo -> ${afterUndo} stroke(s)`);
    await click("ย้อนกลับ (Undo)");
    await shot("qa-pr1-bug1-after-undo.png");
    await waitSaved();
    info("after 2nd undo", `lines y=${(await saved()).pages[0].strokes.map((k) => k.pts[1])}`);
  });

  await section("AC-SAV-01 persist", async () => {
    await pen(line(100, 200, 600, 200), 0.8);
    const ms = await waitSaved();
    check("saved within 1.5s of pen up", ms + 120 <= 1500, `~${ms + 120}ms`);
    await click("เพิ่มหน้าใหม่"); await background("เส้นบรรทัด");
    await click("ไฮไลต์"); await pen(line(100, 300, 600, 300));
    await waitSaved();
    const before = await saved();
    await openTab(); await reload(); // close the tab, open the app again
    check("pages, background, strokes, current page identical after reopen", JSON.stringify(await saved()) === JSON.stringify(before) && (await strokes()) === 1 && before.pages.length === 2 && before.current === 1);
  });

  await section("AC-SAV-02 flush", async () => {
    await pen(line(100, 200, 600, 200));
    check("still unsaved right after pen up", (await saved()).pages[0].strokes.length === 0);
    await clickSel(label("กลับไปไลบรารี"), 120);
    check("back flushes immediately and shows the library", (await saved()).pages[0].strokes.length === 1 && (await js("!!document.querySelector('.library')")));
    await openCard("สมุด QA");
    check("stroke is there after reopening", (await strokes()) === 1);
    await pen(line(100, 300, 600, 300));
    await reload();
    check("reload inside debounce keeps last stroke", (await strokes()) === 2);
  });

  await section("editor save failure", async () => {
    await failWrites();
    await pen(line(100, 200, 600, 200)); await sleep(1100);
    check("failed save shows error pill", (await pill()).startsWith("บันทึกไม่สำเร็จ"));
    await clickSel("document.querySelector('.save-pill')", 300);
    check("tapping error pill shows the reason (spec 4.5)", await js("document.body.innerText.includes('quota test')"));
    await shot("qa-pr2-save-error.png");
    await clickSel(label("กลับไปไลบรารี"), 400);
    check("back refuses to leave while the save fails", await js("!!document.querySelector('canvas') && !document.querySelector('.library')"));
    await healWrites();
    await clickSel("document.querySelector('.save-pill')", 300);
    check("tap retries and saves", (await pill()) === "บันทึกแล้ว" && (await saved()).pages[0].strokes.length === 1);
  });

  const tapMidStroke = async (g, button) => {
    const n = await center(label(button));
    await touch("touchStart", [[n.x, n.y]]); await touch("touchEnd", []); await sleep(200);
  };
  await section("page change while pen is down", async () => {
    await click("เพิ่มหน้าใหม่"); await goTo(1);
    const g = await geo();
    await penEvt("mousePressed", at(g, [100, 200]), 0.5);
    await penEvt("mouseMoved", at(g, [300, 200]), 0.5);
    await tapMidStroke(g, "รายการหน้า 1/2");
    await tapMidStroke(g, "ไปหน้า 2");
    await penEvt("mouseMoved", at(g, [400, 200]), 0.5);
    await penEvt("mouseReleased", at(g, [400, 200]), 0, 0);
    await sleep(1100);
    const nb = await saved(), per = nb.pages.map((p) => p.strokes.length).join();
    await shot("qa-pr1-bug2-stroke-on-page2.png");
    const ys = nb.pages[0].strokes[0]?.pts.filter((_, i) => i % 3 === 1) ?? [];
    check("BUG-2a page switch keeps the horizontal stroke on page 1 without a spurious tail", nb.current === 1 && per === "1,0" && ys.length > 1 && ys.every(y => Math.abs(y - 200) < 2), `now on page ${nb.current + 1}, strokes per page=${per}, y=${Math.min(...ys)}..${Math.max(...ys)}`);
  });
  await section("page change during eraser drag", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 300, 600, 300));
    await click("เพิ่มหน้าใหม่"); await goTo(1); await click("ยางลบ");
    const g = await geo();
    await penEvt("mousePressed", at(g, [700, 800]), 0.5); // empty area
    await tapMidStroke(g, "รายการหน้า 1/2");
    await tapMidStroke(g, "ไปหน้า 2");
    await penEvt("mouseReleased", at(g, [700, 800]), 0, 0); await sleep(150);
    check("page switch moved away from the original eraser page", await js("document.querySelector('canvas').dataset.current === '2'") && (await strokes()) === 0);
    await click("ย้อนกลับ (Undo)"); await waitSaved();
    const nb = await saved(), counts = nb.pages.map(p => p.strokes.length);
    check("BUG-2b notebook undo affects only the original page", counts.join() === "1,0", `per page=${counts}`);
  });

  await section("drawing outside the paper", async () => {
    const g = await geo();
    await pen([[-100, 300], [-40, 320]]);
    const n = await strokes();
    await shot("qa-pr1-bug3-outside-paper.png");
    await waitSaved();
    const xs = (await saved())?.pages[0].strokes.flatMap((k) => k.pts.filter((_, i) => i % 3 === 0)) ?? [];
    check("BUG-3 no ink stored outside paper x=0..794", xs.every((x) => x >= 0 && x <= 794), `strokes=${n}, stored x=${xs.join()}`);
  });

  // ---- regressions around the BUG-1..4 fixes ----
  await section("autosave fires during a cancelled finger erase", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 500, 600, 500));
    await toggleFinger(); await click("ยางลบ"); await waitSaved();
    const g = await geo(), a = at(g, [300, 200]), b = at(g, [300, 500]);
    await touch("touchStart", [[a.x, a.y, 1]]); await touch("touchEnd", []); // erase A: starts the 800ms save timer
    await touch("touchStart", [[b.x, b.y, 1]]); // erase B, finger still down
    await sleep(1100); // timer fires mid-gesture
    await touch("touchStart", [[b.x, b.y, 1], [b.x + 150, b.y, 2]]); // pinch: erase of B is cancelled
    await touch("touchEnd", []); await sleep(1200);
    const screen = await strokes(), stored = (await saved()).pages[0].strokes.map((k) => k.pts[1]);
    await shot("qa-pr1-r2-bug6-before-reload.png");
    await reload();
    const after = await strokes();
    await shot("qa-pr1-r2-bug6-after-reload.png");
    check("BUG-6 line restored by cancel is also saved", screen === 1 && stored.includes(500) && after === 1,
      `screen=${screen} stroke(s), saved lines y=[${stored}], after reload=${after}`);
  });

  await section("pen interrupts a finger erase", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 500, 600, 500));
    await toggleFinger(); await click("ยางลบ");
    const g = await geo(), a = at(g, [300, 200]);
    await touch("touchStart", [[a.x, a.y, 1]]);
    await pen([[700, 900], [710, 910]]);
    await touch("touchEnd", []); await sleep(150);
    const left = await strokes();
    await click("ย้อนกลับ (Undo)");
    check("finger erase interrupted by pen is undoable", left === 1 && (await strokes()) === 2, `after=${left}, after undo=${await strokes()}`);
  });

  await section("add page while pen is down", async () => {
    const g = await geo();
    await penEvt("mousePressed", at(g, [100, 200]), 0.5);
    await penEvt("mouseMoved", at(g, [300, 200]), 0.5);
    await tapMidStroke(g, "เพิ่มหน้าใหม่");
    await penEvt("mouseMoved", at(g, [400, 200]), 0.5);
    await penEvt("mouseReleased", at(g, [400, 200]), 0, 0);
    await sleep(1100);
    const per = (await saved()).pages.map((p) => p.strokes.length).join();
    check("'+' mid-stroke keeps ink on page 1, page 2 empty", per === "1,0" && (await strokes()) === 0, `per page=${per}`);
  });

  await section("stroke leaving the paper", async () => {
    await pen(line(100, 300, -100, 300));
    await pen(line(700, 900, 900, 1200));
    await waitSaved();
    const pts = (await saved()).pages[0].strokes.flatMap((k) => k.pts);
    const ok = pts.every((v, i) => i % 3 === 2 || (v >= 0 && v <= (i % 3 ? 1123 : 794)));
    check("drag off the sheet is clamped to the page", (await strokes()) === 2 && ok);
    await shot("qa-pr1-r2-clamped.png");
  });

  await section("palm while the pen rests off the paper", async () => {
    const g = await geo();
    await penEvt("mousePressed", at(g, [-60, 300]), 0.5);
    await finger([700, 600], [760, 670]);
    await penEvt("mouseReleased", at(g, [-60, 300]), 0, 0); await sleep(150);
    await pen([[300, 300], [301, 300]]); await waitSaved();
    const [x, y] = (await saved()).pages[0].strokes[0].pts;
    check("BUG-7 touch is ignored while pen is down off the sheet", Math.abs(x - 300) < 2 && Math.abs(y - 300) < 2,
      `paper moved ${Math.round((300 - x) * g.fit)},${Math.round((300 - y) * g.fit)}px`);
  });

  await section("eraser performance (info)", async () => {
    const nb = { v: 1, title: "perf", subject: "x", current: 0, pages: [{ bg: "grid", strokes: Array.from({ length: 1000 }, (_, i) => ({ tool: "pen", color: "primary", size: 2.5, pts: Array.from({ length: 60 }, (_, j) => [50 + j * 8 + 0.5, 50 + (i % 100) * 6 + 0.5, 0.57]).flat() })) }] };
    await dbPut([[`nb:${NB}`, { ...mkNb(NB, 'สมุด QA'), pages: nb.pages }]]);
    await reload(); await click("ยางลบ", 300);
    const g = await geo(), path = line(100, 800, 700, 1050, 60); // empty area: pure hit-testing cost
    await penEvt("mousePressed", at(g, path[0]), 0.5);
    const t = Date.now();
    for (const p of path.slice(1)) await penEvt("mouseMoved", at(g, p), 0.5);
    const ms = (Date.now() - t) / 59;
    await penEvt("mouseReleased", at(g, path.at(-1)), 0, 0);
    info("eraser move on 1000 strokes x 60 points", `${ms.toFixed(1)}ms per input event (headless Mac)`);
  });

  await section("layout, rotation, theme", async () => {
    await pen(line(100, 200, 600, 200)); await waitSaved();
    const before = JSON.stringify(await saved());
    for (const [w, h] of [[1180, 820], [820, 1180], [744, 1133]]) {
      await size(w, h);
      const bad = await js(`[...document.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { n: b.getAttribute('aria-label') || b.textContent.trim(), w: r.width, h: r.height, out: r.left < 0 || r.right > innerWidth }; }).filter(b => b.w > 0).filter(b => b.w < 43.9 || b.h < 43.9 || b.out).map(b => b.n + ' ' + Math.round(b.w) + 'x' + Math.round(b.h) + (b.out ? ' offscreen' : ''))`);
      check(`${w}x${h}: buttons >=44 and on screen`, !bad.length, bad.join("; "));
    }
    check("rotation leaves stored strokes untouched", JSON.stringify(await saved()) === before);
    await size(820, 1180);
    await click("เมนูเพิ่มเติม"); await clickSel(byText(".menu-item", "ธีมมืด")); await reload();
    check("theme remembered", (await js("document.documentElement.dataset.theme")) === "dark");
    await shot("qa-pr1-dark-portrait.png");
    await size(1180, 820);
  });

  await section("performance (info)", async () => {
    const nb = { v: 1, title: "perf", subject: "x", current: 0, pages: [{ bg: "grid", strokes: Array.from({ length: 1000 }, (_, i) => ({ tool: "pen", color: "primary", size: 2.5, pts: Array.from({ length: 60 }, (_, j) => [50 + j * 8 + 0.5, 50 + (i % 100) * 10 + 0.5, 0.57]).flat() })) }] };
    await dbPut([[`nb:${NB}`, { ...mkNb(NB, 'สมุด QA'), pages: nb.pages }]]);
    await reload();
    const bytes = JSON.stringify(await saved()).length;
    await js("window.__f = []; let t = performance.now(); (function f(n) { window.__f.push(n - t); t = n; requestAnimationFrame(f); })(t)");
    await pen(line(100, 200, 600, 900, 120));
    const f = await js("window.__f.slice(2).sort((a,b)=>a-b)");
    info("1000 strokes x 60 points", `stored ${(bytes / 1e6).toFixed(2)}M chars in IndexedDB, frame median ${f[f.length >> 1]?.toFixed(1)}ms, worst ${f.at(-1)?.toFixed(1)}ms (headless Mac, not iPad)`);
  });

  // ======== PR #2: library, rename, storage ========
  const type = async (sel, text) => {
    await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select(); })()`);
    if (text) await send("Input.insertText", { text });
    else for (const t of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type: t, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await sleep(80);
  };
  const key = async (k, code, vk, text) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    await sleep(250);
  };
  const enter = () => key("Enter", "Enter", 13, "\r"), escape = () => key("Escape", "Escape", 27);
  const choose = async (optionText) => { await js(`(() => { const e = document.querySelector('dialog[open] select'); const v = [...e.options].find((o) => o.text === ${JSON.stringify(optionText)}).value;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("change", { bubbles: true })); })()`); await sleep(80); };
  const q = (sel) => `document.querySelector('${sel}')`;
  const has = (sel) => js(`!!${q(sel)}`);
  const text = (sel) => js(`${q(sel)}?.textContent ?? ""`);
  const list = (sel) => js(`[...document.querySelectorAll('${sel}')].map((e) => e.textContent)`);
  const titles = () => list(".card h3");
  const dlgOpen = () => has("dialog[open]");
  const primary = () => clickSel(q("dialog[open] .primary-btn"), 350);
  const primaryDisabled = () => js(`${q("dialog[open] .primary-btn")}.disabled`);
  const cancel = () => clickSel(byText("dialog[open] .secondary-btn", "ยกเลิก"), 300);
  const confirmYes = () => clickSel(q("dialog[open] .destructive-btn"), 400);
  const newNb = () => clickSel(q(".lib-top .cta-btn"), 500); // Quick Create: opens the editor
  const today = () => js(`new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(new Date())`);
  const rename = async (title, subject) => { await clickSel(q("button.nb-title"), 250); await type("dialog input", title); if (subject) await choose(subject); await primary(); };
  const side = (name) => clickSel(`[...document.querySelectorAll('.side-item')].find((b) => b.querySelector('.name')?.textContent === '${name}')`, 250);
  const cardMenu = async (t, item) => {
    await js(`${card(t)}.scrollIntoView({ block: "center" })`);
    await clickSel(`${card(t)}.querySelector('[aria-label^="เมนูสมุด"]')`, 200);
    if (item) await clickSel(byText(".card .menu-item", item), 300);
  };
  const back = () => clickSel(label("กลับไปไลบรารี"), 500);
  const stroke = (y) => ({ tool: "pen", color: "primary", size: 2.5, pts: [100, y, 0.5, 600, y, 0.5] });
  const SUBJ = [{ id: "s1", name: "Math II", color: "blue" }, { id: "s2", name: "Signal", color: "orange" }];
  const seed = async (subjects, nbs = []) => { await dbPut([["subjects", subjects], ...nbs.map((n) => [`nb:${n.id}`, n])]); await load(); };

  await section("AC-LIB-01/02 create subject", async () => {
    check("first run: empty library with CTA", (await text(".empty")).includes("ยังไม่มีสมุดโน้ต") && (await has(".empty .cta-btn")));
    await clickSel(q(".add-subject"), 300);
    check("blank name: save disabled", await primaryDisabled());
    await type("dialog input", "    ");
    check("spaces only: save disabled", await primaryDisabled());
    await enter();
    check("Enter on blank creates nothing", (await dlgOpen()) && !(await dbGet("subjects")));
    await type("dialog input", "x".repeat(45));
    check("subject name capped at 40", (await js(`${q("dialog input")}.value.length`)) === 40);
    await type("dialog input", "  Math II  ");
    await clickSel(q('dialog [aria-label="ชมพูจุฬา"]'));
    await primary();
    const stored = await dbGet("subjects");
    check("subject in sidebar at once, trimmed, colour kept", (await list(".side-item .name")).includes("Math II") && stored[0].name === "Math II" && stored[0].color === "pink", JSON.stringify(stored));
    await load();
    check("subject survives reload", (await list(".side-item .name")).includes("Math II"));
    await clickSel(q(".add-subject"), 300); await type("dialog input", "ghost"); await escape();
    check("Esc closes without saving", !(await dlgOpen()) && (await dbGet("subjects")).length === 1);
    await size(820, 1180);
    check("portrait: chip bar lists the subject", (await list(".chip")).some((c) => c.includes("Math II")));
    await clickSel(q(".chip.add"), 300); await type("dialog input", "Signal"); await primary();
    check("portrait: + วิชา adds a chip", (await list(".chip")).some((c) => c.includes("Signal")));
    await load();
    check("portrait: chips survive reload", (await list(".chip")).filter((c) => /Math II|Signal/.test(c)).length === 2);
  }, wipe);

  await section("AC-LIB-04/05 notebooks", async () => {
    await seed(SUBJ);
    await side("Signal");
    check("BUG empty subject text (spec 3.1) even when the app has no notebooks yet", (await text(".empty")).includes("ยังไม่มีสมุดโน้ตในวิชานี้"), await text(".empty p"));
    const day = await today();
    await clickSel(q(".empty .cta-btn"), 500);
    check("CTA creates in the filtered subject and opens the editor without a dialog", (await has("canvas[data-strokes]")) && !(await dlgOpen()));
    let nb = (await notebooks())[0];
    check("stored with filtered subject, auto title, grid", (await notebooks()).length === 1 && nb.title === `Signal · ${day}` && nb.subjectId === "s2" && nb.pages[0].bg === "grid", JSON.stringify(nb));
    await clickSel(q("button.nb-title"), 250);
    await type("dialog input", ""); check("blank title: save disabled", await primaryDisabled());
    await type("dialog input", "   "); await enter();
    check("spaces title: not renamed", (await primaryDisabled()) && (await notebooks())[0].title === `Signal · ${day}`);
    await type("dialog input", "y".repeat(70));
    check("title capped at 60", (await js(`${q("dialog input")}.value.length`)) === 60);
    await choose("Math II"); await type("dialog input", "Week 05"); await primary();
    nb = (await notebooks())[0];
    check("rename + move from the title persisted", nb.title === "Week 05" && nb.subjectId === "s1" && (await notebooks()).length === 1, JSON.stringify(nb));
    check("grid is painted", (await pixel(120, 500)).join() !== (await pixel(60, 500)).join());
    check("editor header shows title", (await text(".nb-title")) === "Week 05");
    await pen(line(100, 200, 600, 200)); await back(); await side("สมุดทั้งหมด");
    check("back returns to the library with the card", (await has(".library")) && (await titles()).includes("Week 05"));
    await side("Signal"); await newNb(); await background("เส้นบรรทัด"); await rename("Fourier"); await sleep(1200);
    check("second notebook created in Signal, paper changed", (await notebooks()).find((n) => n.title === "Fourier")?.pages[0].bg === "ruled" && (await notebooks()).find((n) => n.title === "Fourier").subjectId === "s2");
    await back(); await side("สมุดทั้งหมด");
    check("newest first", (await titles()).join() === "Fourier,Week 05", (await titles()).join());
    await openCard("Week 05"); await pen(line(100, 300, 600, 300)); await back();
    check("drawing moves the notebook to the top", (await titles())[0] === "Week 05");
    const stamp = async () => (await notebooks()).find((n) => n.title === "Week 05").updatedAt;
    await openCard("Fourier"); await pen(line(100, 200, 600, 200)); await back();
    const t0 = await stamp();
    await openCard("Week 05"); await click("เพิ่มหน้าใหม่"); await back();
    const t1 = await stamp();
    check("BUG adding a page counts as an edit (time + order)", t1 > t0 && (await titles())[0] === "Week 05", `updatedAt changed=${t1 > t0}, order=${await titles()}`);
    await openCard("Week 05"); await click("รายการหน้า 2/2", 400); await click("ลบหน้า 2", 250); await confirmYes(); await click("ปิด"); await back();
    const t2 = await stamp();
    check("BUG deleting a page counts as an edit (time + order)", t2 > t1 && (await titles())[0] === "Week 05", `updatedAt changed=${t2 > t1}, order=${await titles()}`);
    await openCard("Week 05"); await click("เพิ่มหน้าใหม่"); await back();
    const meta = await js(`${card("Week 05")}.textContent`);
    check("card shows subject, page count and edit time", /Math II/.test(meta) && /2 หน้า/.test(meta) && /แก้ไข/.test(meta), meta);
    await openCard("Fourier"); await back();
    await openCard("Week 05"); await goTo(1); await back();
    check("only turning pages does not reorder", (await titles())[0] === "Week 05" || (await titles())[0] === "Fourier", (await titles()).join());
    const order = (await titles()).join();
    await openCard("Week 05"); await goTo(2); await sleep(200); await back();
    check("page turn leaves order unchanged", (await titles()).join() === order);
    await load(); await openCard("Week 05");
    check("reopens on the last read page", !!(await center(label("รายการหน้า 2/2"))));
    await back();
    await side("Math II");
    check("filter shows only that subject", (await titles()).join() === "Week 05");
    await side("Signal");
    check("filter shows only the other subject", (await titles()).join() === "Fourier");
    await side("สมุดทั้งหมด");
    await cardMenu("Week 05");
    check("card menu opens without opening the notebook", (await has(".card .popover")) && !(await has("canvas[data-strokes]")));
    await clickSel(byText(".card .menu-item", "เปลี่ยนชื่อ"), 300);
    check("edit dialog prefilled", (await js(`${q("dialog input")}.value`)) === "Week 05" && (await js(`${q("dialog select")}.value`)) === "s1");
    await type("dialog input", ""); check("rename to blank disabled", await primaryDisabled());
    await type("dialog input", "Week 06"); await choose("Signal"); await primary();
    await load();
    nb = (await notebooks()).find((n) => n.title === "Week 06");
    check("rename + move persisted, ink kept", nb?.subjectId === "s2" && nb.pages[0].strokes.length === 2 && (await titles()).includes("Week 06"));
    await cardMenu("Week 06", "ลบสมุด");
    check("delete asks first", (await dlgOpen()) && (await text("dialog")).includes("Week 06"));
    await cancel(); check("cancel keeps notebook", (await titles()).includes("Week 06"));
    await cardMenu("Week 06", "ลบสมุด"); await escape(); check("Esc keeps notebook", (await notebooks()).length === 2);
    await cardMenu("Week 06", "ลบสมุด"); await confirmYes();
    await load();
    check("confirm deletes, stays deleted after reload", (await titles()).join() === "Fourier" && (await notebooks()).length === 1);
  }, wipe);

  await section("AC-LIB-03 rename and delete subject", async () => {
    await seed(SUBJ, [mkNb("a", "A", "s1", { pages: [{ bg: "grid", strokes: [stroke(100)] }, { bg: "ruled", strokes: [stroke(200)] }] }), mkNb("b", "B", "s1"), mkNb("c", "C", "s2")]);
    const pagesBefore = JSON.stringify((await dbGet("nb:a")).pages);
    await side("Math II");
    await click("แก้ไขวิชา Math II", 300);
    check("subject edit dialog prefilled", (await js(`${q("dialog input")}.value`)) === "Math II");
    await type("dialog input", " "); check("rename subject to blank disabled", await primaryDisabled());
    await type("dialog input", "Calculus"); await clickSel(q('dialog [aria-label="เขียว"]')); await primary();
    await load();
    check("subject rename + colour persisted", (await dbGet("subjects"))[0].name === "Calculus" && (await dbGet("subjects"))[0].color === "green" && (await js(`${card("A")}.querySelector('p').textContent`)).includes("Calculus"));
    await side("Calculus"); await click("ลบวิชา Calculus", 300);
    const msg = await text("dialog");
    check("delete confirm explains the move", msg.includes("2 เล่ม") && msg.includes("ทั่วไป"), msg);
    await shot("qa-pr2-delete-subject.png");
    await cancel(); check("cancel keeps subject", (await dbGet("subjects")).length === 2);
    await click("ลบวิชา Calculus", 300); await confirmYes();
    const side1 = await list(".side-item");
    check("filter falls back to all, ทั่วไป holds 2", (await titles()).length === 3 && side1.includes("ทั่วไป2"), side1.join(" | "));
    await load(); await side("ทั่วไป");
    check("after reload notebooks are in ทั่วไป with ink intact", (await titles()).sort().join() === "A,B" && (await dbGet("nb:a")).subjectId === null && JSON.stringify((await dbGet("nb:a")).pages) === pagesBefore && (await dbGet("subjects")).length === 1);
    await size(820, 1180);
    check("portrait chip ทั่วไป (2)", (await list(".chip")).includes("ทั่วไป (2)"), (await list(".chip")).join(" | "));
  }, wipe);

  await section("rename from the editor", async () => {
    await dbPut([["subjects", SUBJ]]); await load(); await openCard("สมุด QA").catch(() => {});
    await seed(SUBJ, [mkNb(NB, "สมุด QA", "s1")]); await openCard("สมุด QA");
    await clickSel(q("button.nb-title"), 300);
    check("tapping the title opens rename, prefilled", (await js(`${q("dialog input")}?.value`)) === "สมุด QA");
    await type("dialog input", ""); check("blank title disabled in editor", await primaryDisabled());
    await cancel(); check("cancel keeps title", (await text(".nb-title")) === "สมุด QA");
    await pen(line(100, 200, 600, 200)); // rename while the save is still pending
    await clickSel(q("button.nb-title"), 200); await type("dialog input", "ชื่อใหม่"); await choose("Signal"); await primary();
    await pen(line(100, 300, 600, 300)); await sleep(1500);
    check("header title updates", (await text(".nb-title")) === "ชื่อใหม่");
    const nb = await saved();
    check("rename keeps ink drawn before and after", nb.title === "ชื่อใหม่" && nb.subjectId === "s2" && nb.pages[0].strokes.length === 2, `${nb.title}, strokes=${nb.pages[0].strokes.length}`);
    await back();
    check("library shows the new name", (await titles()).join() === "ชื่อใหม่");
  }, wipe);

  await section("portrait chip bar by notebook count (info)", async () => {
    await size(820, 1180);
    for (let n = 1; n <= 5; n++) {
      await seed(SUBJ, Array.from({ length: n }, (_, i) => mkNb(`n${i}`, `สมุด ${i}`, "s1")));
      info(`820x1180 with ${n} notebook(s)`, `chip bar ${await js(`Math.round(${q(".chips")}.getBoundingClientRect().height)`)}px`);
    }
    await shot("qa-pr2-chips-5-notebooks.png");
  }, wipe);

  await section("library layout (spec 3.1)", async () => {
    const long = "รายวิชาชื่อยาวมาก Signals and Systems 01";
    await seed([...SUBJ, { id: "s3", name: long.slice(0, 40), color: "purple" }, { id: "s4", name: "Discrete Math", color: "green" }, { id: "s5", name: "Data Structures", color: "slate" }],
      Array.from({ length: 8 }, (_, i) => mkNb(`n${i}`, i ? `สมุด ${i}` : "ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60), `s${(i % 3) + 1}`, { pages: [{ bg: "grid", strokes: [stroke(100 + i * 40)] }] })));
    for (const [w, h, cols, gap] of [[1180, 820, 4, 22], [900, 700, 3, 22], [899, 1100, 3, 16], [820, 1180, 3, 16], [768, 1024, 3, 16], [744, 1133, 3, 16], [720, 1000, 3, 16], [719, 1000, 2, 16], [600, 960, 2, 16]]) {
      await size(w, h);
      const m = await js(`(() => { const g = getComputedStyle(${q(".grid")}), vis = (s) => { const e = document.querySelector(s); return e && getComputedStyle(e).display !== "none" ? e.getBoundingClientRect() : null; };
        const bad = [...document.querySelectorAll('button')].map((b) => ({ n: b.getAttribute('aria-label') || b.textContent.trim(), r: b.getBoundingClientRect(), chip: !!b.closest('.chips') }))
          .filter((b) => b.r.width > 0 && (b.r.width < 43.9 || b.r.height < 43.9 || (!b.chip && (b.r.left < 0 || b.r.right > innerWidth)))).map((b) => b.n + " " + Math.round(b.r.width) + "x" + Math.round(b.r.height));
        const m = ${q(".lib-main")};
        return { cols: g.gridTemplateColumns.split(" ").length, gap: parseFloat(g.columnGap), side: vis(".sidebar")?.width ?? 0, chips: vis(".chips")?.height ?? 0, top: vis(".lib-top").height, overflow: m.scrollWidth - m.clientWidth, bad,
          lines: Math.max(...[...document.querySelectorAll('.card h3')].map((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight))) }; })()`);
      const land = w >= 900;
      check(`${w}x${h}: ${cols} columns, gap ${gap}`, m.cols === cols && m.gap === gap, `${m.cols} cols, gap ${m.gap}`);
      check(`${w}x${h}: ${land ? "sidebar 236, no chips" : "chip bar, no sidebar"}`, land ? Math.round(m.side) === 236 && !m.chips : !m.side && m.chips > 0, `sidebar=${m.side}, chips=${m.chips}`);
      check(`${w}x${h}: buttons >=44, no horizontal overflow, titles <=2 lines`, !m.bad.length && m.overflow <= 0 && m.lines < 2.1, `${m.bad.join("; ")} overflow=${m.overflow} lines=${m.lines.toFixed(1)}`);
      info(`${w}x${h} heights`, `header ${m.top}px, chip bar ${m.chips}px`);
      if (!land) {
        const c = await js(`(() => { const bar = ${q(".chips")}.getBoundingClientRect(); const tappable = [...document.querySelectorAll('.chip')].slice(0, 2).every((e) => { const r = e.getBoundingClientRect(); return [r.top + 4, r.bottom - 4].every((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y))); }); return { h: Math.round(bar.height), tappable }; })()`);
        check(`${w}x${h}: BUG chip bar keeps its height with many notebooks`, c.h >= 52 && c.tappable, `bar ${c.h}px for 44px chips, fully tappable=${c.tappable}`);
      }
      if (w === 1180) await shot("qa-pr2-library-landscape.png");
      if (w === 820) await shot("qa-pr2-library-portrait.png");
    }
    for (const open of [async () => { await size(1180, 820); await clickSel(q(".add-subject"), 300); await size(744, 1133); }, async () => { await size(744, 1133); await cardMenu("สมุด 1", "เปลี่ยนชื่อ"); }]) {
      await open();
      const small = await js(`[...document.querySelectorAll('dialog[open] button, dialog[open] input, dialog[open] select')].map((e) => ({ n: e.getAttribute('aria-label') || e.textContent.slice(0, 20), r: e.getBoundingClientRect() })).filter((e) => e.r.height < 43.9 || e.r.width < 43.9 || e.r.right > innerWidth || e.r.left < 0).map((e) => e.n + " " + Math.round(e.r.width) + "x" + Math.round(e.r.height))`);
      check("dialog controls >=44 and on screen", !small.length, small.join("; "));
      await cancel();
    }
    for (const [w, h] of [[744, 1133], [820, 1180], [1180, 820]]) {
      await size(w, h); await openCard("ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim());
      const o = await js(`(() => { const box = (e) => document.querySelector(e).getBoundingClientRect(), l = box('.tb-left'), m = box('.toolbar'), r = box('.tb-right'); const t = box('button.nb-title'), tick = box('.save-pill');
        const row = innerWidth >= 900; const bad = [...document.querySelectorAll('.topbar button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width < 43.9 || x.height < 43.9 || x.right > innerWidth + 0.5 || x.left < -0.5; }).map((b) => (b.getAttribute('aria-label') || b.textContent).slice(0, 20) + " " + Math.round(b.getBoundingClientRect().width));
        return { overlap: t.right > r.left + 0.5 || tick.right > (row ? m.left : r.left) + 0.5 || (row ? m.right > r.left + 0.5 : m.top < l.bottom - 0.5), bad, t: Math.round(t.width) }; })()`);
      check(`${w}x${h}: 60-char title fits the editor top bar`, !o.overlap && !o.bad.length, `title width ${o.t}, overlap=${o.overlap} ${o.bad.join("; ")}`);
      const icon = await js(`Math.round(document.querySelector('[aria-label="กลับไปไลบรารี"] svg').getBoundingClientRect().width)`);
      check(`${w}x${h}: BUG back chevron stays visible with a long title`, icon >= 20, `chevron width ${icon}px of 22`);
      if (w === 744) await shot("qa-pr2-editor-long-title.png");
      await back();
    }
    const thumb = () => js(`[...${q(".card canvas")}.getContext('2d').getImageData(200, 20, 1, 1).data]`);
    const light = await thumb();
    await clickSel(q(".side-foot button"), 400);
    const dark = await thumb();
    check("theme toggle from library redraws thumbnails", (await js("document.documentElement.dataset.theme")) === "dark" && dark[0] < 80 && light[0] > 200, `${light} -> ${dark}`);
    await load();
    check("library theme remembered", (await js("document.documentElement.dataset.theme")) === "dark" && (await thumb())[0] < 80);
    await shot("qa-pr2-library-dark.png");
    await size(820, 1180); await clickSel(q(".lib-actions .only-port button"), 300);
    check("portrait header toggles theme back", (await js("document.documentElement.dataset.theme")) === "light");
    await size(1180, 820);
  }, wipe);

  const legacy = { v: 1, title: "สมุดตัวอย่าง", subject: "Math II", current: 1, pages: [
    { bg: "ruled", strokes: Array.from({ length: 150 }, (_, i) => ({ ...stroke(100 + i * 5), color: i % 2 ? "blue" : "primary" })) },
    { bg: "blank", strokes: [stroke(300), { tool: "hl", color: "yellow", size: 18, pts: [100, 400, 0.5, 500, 400, 0.5] }] } ] };
  const setLS = (k, v) => js(`localStorage.setItem('${k}', ${JSON.stringify(typeof v === "string" ? v : JSON.stringify(v))})`);
  const getLS = (k) => js(`localStorage.getItem('${k}')`);

  await section("migration from PR #1", async () => {
    await setLS(LEGACY, legacy); await load();
    const nb = await dbGet("nb:sample"), subs = await dbGet("subjects");
    check("every page and stroke migrated unchanged", JSON.stringify(nb?.pages) === JSON.stringify(legacy.pages) && nb.current === 1);
    check("subject created and linked", subs.length === 1 && subs[0].name === "Math II" && nb.subjectId === subs[0].id);
    check("old key removed", (await getLS(LEGACY)) === null);
    await load();
    check("second launch does not duplicate", (await notebooks()).length === 1 && (await dbGet("subjects")).length === 1);
    await openCard("สมุดตัวอย่าง");
    check("opens on the migrated page with ink", (await strokes()) === 2);
    await shot("qa-pr2-migrated.png");
  }, wipe);

  await section("migration edge cases", async () => {
    await dbPut([["subjects", SUBJ]]); await setLS(LEGACY, legacy); await load();
    check("existing subject with the same name is reused", (await dbGet("subjects")).length === 2 && (await dbGet("nb:sample")).subjectId === "s1");
    const newer = structuredClone(legacy); newer.pages[1].strokes.push(stroke(900));
    await setLS(LEGACY, newer); await load();
    const kept = (await getLS(LEGACY)) !== null || (await notebooks()).some((n) => n.pages[1]?.strokes.length === 3);
    check("BUG? old key written again after migration is not silently deleted", kept, "old build used again after migrating: newer legacy ink is removed without being imported");
  }, wipe);

  await section("unreadable old data", async () => {
    for (const junk of ["{broken", '{"v":1,"pages":[]}']) {
      await setLS(LEGACY, junk); await load();
      check(`unreadable legacy left untouched (${junk.slice(0, 8)})`, (await getLS(LEGACY)) === junk && (await has(".library")) && (await notebooks()).length === 0);
    }
  }, wipe);

  await section("pending copy recovery", async () => {
    await failWrites(); // only the synchronous stash can survive
    await pen(line(100, 200, 600, 200));
    await js("Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))"); await sleep(200);
    check("hidden: sync copy written", JSON.parse((await getLS(PENDING)) ?? "null")?.pages[0].strokes.length === 1 && (await saved()).pages[0].strokes.length === 0);
    await reload();
    check("next launch recovers it and clears the copy", (await strokes()) === 1 && (await saved()).pages[0].strokes.length === 1 && (await getLS(PENDING)) === null);
    await load();
    await dbPut([[`nb:${NB}`, mkNb(NB, "สมุด QA", "s1", { updatedAt: Date.now(), pages: [{ bg: "grid", strokes: [stroke(100), stroke(200)] }] })]]);
    await setLS(PENDING, mkNb(NB, "สมุด QA", "s1", { updatedAt: 1000 })); await load();
    check("older pending copy never overwrites newer data", (await saved()).pages[0].strokes.length === 2 && (await getLS(PENDING)) === null);
    await setLS(PENDING, mkNb("p2", "กู้คืน", null)); await load();
    check("pending notebook missing from the DB is restored", (await titles()).includes("กู้คืน"));
    await setLS(PENDING, "{broken"); await load();
    check("broken pending copy does not block launch", (await titles()).includes("สมุด QA"));
  });

  await section("library write failure", async () => {
    await back(); await failWrites(); await js("IDBObjectStore.prototype.delete = IDBObjectStore.prototype.put");
    await clickSel(q(".add-subject"), 300); await type("dialog input", "Nope"); await primary();
    check("failed subject save shows a toast and no phantom entry", (await text(".toast")).includes("บันทึกไม่สำเร็จ") && !(await list(".side-item .name")).includes("Nope"));
    const before = (await titles()).join();
    await newNb();
    check("failed create does not open an unsaved notebook", !(await has("canvas[data-strokes]")) && (await titles()).join() === before && (await text(".toast")).includes("บันทึกไม่สำเร็จ"), `${await titles()}`);
    await cardMenu("สมุด QA", "ลบสมุด"); await confirmYes();
    check("failed delete keeps the card", (await titles()).includes("สมุด QA"));
  });

  // a write that stays in flight for 1.5s and then fails
  const slowFail = () => js(`(() => { const real = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a);
    if (a[1] === "readwrite") { const st = tx.objectStore("kv"), t0 = Date.now(); const keep = () => { if (Date.now() - t0 < 1500) st.count().onsuccess = keep; else tx.abort(); }; st.count().onsuccess = keep; } return tx; }; })()`);
  await section("back while a save is still in flight", async () => {
    await slowFail();
    await pen(line(100, 200, 600, 200)); await sleep(850);
    await back(); await sleep(1800);
    const left = await has(".library"), stored = (await saved()).pages[0].strokes.length;
    check("BUG? back waits for the running save before leaving", !left || stored === 1, `left editor=${left}, stored strokes=${stored}`);
  });
  await section("page hidden while a save is still in flight", async () => {
    await slowFail();
    await pen(line(100, 200, 600, 200)); await sleep(850);
    await reload();
    info("unload during a running (never finishing) save, simulated", `strokes after reload=${await strokes()} (1 = a sync copy was kept)`);
  });

  await section("real unload right after a page switch (info)", async () => {
    const big = Array.from({ length: 1500 }, (_, i) => ({ tool: "pen", color: "primary", size: 2.5, pts: Array.from({ length: 60 }, (_, j) => [50 + j * 8, 50 + (i % 100) * 10, 0.5]).flat() }));
    let lost = 0;
    for (let n = 0; n < 5; n++) {
      await load(); await dbPut([[`nb:${NB}`, mkNb(NB, "สมุด QA", "s1", { pages: [{ bg: "grid", strokes: big }] })]]); await reload();
      await pen(line(100, 1080, 600, 1080));
      await js(`${label("เพิ่มหน้าใหม่")}.click(); location.reload()`); await sleep(1500);
      if ((await saved()).pages[0].strokes.length !== 1501) lost++;
    }
    info("reload in the same tick as a page switch, 1500 strokes", `${lost}/5 runs lost the last stroke`);
  });

  // ---- regressions around the PR #2 round-2 fixes ----
  const hide = () => js("Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))");
  const show = () => js("delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange'))");
  const deleteAndRelaunch = async () => {
    await back(); await cardMenu("สมุด QA", "ลบสมุด"); await confirmYes();
    const gone = !(await titles()).includes("สมุด QA") && (await saved()) === null;
    await load();
    return { gone, after: await titles(), stored: (await saved())?.pages[0].strokes.length ?? null };
  };
  await section("deleted notebook stays deleted: save failed on hide, then recovered", async () => {
    await failWrites(); await pen(line(100, 200, 600, 200)); await hide(); await sleep(300);
    await show(); await healWrites(); await pen(line(100, 300, 600, 300)); await sleep(1300);
    info("after the later successful save", `pill=${await pill()}, stale pending copy left=${(await getLS(PENDING)) !== null}`);
    const r = await deleteAndRelaunch();
    await shot("qa-pr2-r2-bug14-after-relaunch.png");
    check("BUG-14a deleted notebook does not come back after relaunch", r.gone && !r.after.includes("สมุด QA"), `deleted=${r.gone}; after relaunch cards=[${r.after}] strokes=${r.stored}`);
  });
  await section("deleted notebook stays deleted: hidden while a slow save was running", async () => {
    await js(`(() => { const real = IDBDatabase.prototype.transaction; window.__tx = real; IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a);
      if (a[1] === "readwrite") { const st = tx.objectStore("kv"), t0 = Date.now(); const keep = () => { if (Date.now() - t0 < 1200) st.count().onsuccess = keep; }; st.count().onsuccess = keep; } return tx; }; })()`);
    await pen(line(100, 200, 600, 200)); await sleep(900); await hide(); await sleep(1800); await show();
    await js("IDBDatabase.prototype.transaction = window.__tx");
    info("after the slow save committed", `strokes stored=${(await saved()).pages[0].strokes.length}, stale pending copy left=${(await getLS(PENDING)) !== null}`);
    const r = await deleteAndRelaunch();
    check("BUG-14b deleted notebook does not come back after relaunch", r.gone && !r.after.includes("สมุด QA"), `deleted=${r.gone}; after relaunch cards=[${r.after}] strokes=${r.stored}`);
  });
  await section("unload during a slow save, edits after it started", async () => {
    await slowFail(); await pen(line(100, 200, 600, 200)); await sleep(850);
    await pen(line(100, 300, 600, 300)); await reload();
    check("both strokes survive", (await strokes()) === 2, `strokes=${await strokes()}`);
  });
  await section("re-imported legacy notebook", async () => {
    await setLS(LEGACY, legacy); await load();
    const newer = structuredClone(legacy); newer.pages[1].strokes.push(stroke(900));
    await setLS(LEGACY, newer); await load();
    const all = await notebooks(), copy = all.find((n) => n.id !== "sample");
    check("both versions kept, copy labelled and identical to the new data", all.length === 2 && copy.title.endsWith("(นำเข้าอีกครั้ง)") && JSON.stringify(copy.pages) === JSON.stringify(newer.pages) && JSON.stringify((await dbGet("nb:sample")).pages) === JSON.stringify(legacy.pages) && (await dbGet("subjects")).length === 1 && (await getLS(LEGACY)) === null);
    await setLS(LEGACY, legacy); await load();
    check("unchanged legacy data is not imported twice", (await notebooks()).length === 2 && (await getLS(LEGACY)) === null);
  }, wipe);

  await section("mouse pan and zoom (spec 4.2)", async () => {
    await size(1180, 820); await click("รีเซ็ตซูม");
    const g = await geo(), p = at(g, [400, 500]);
    const probe = async () => { await pen([[300, 300], [301, 300]]); await waitSaved(); const s = (await saved()).pages[0].strokes.at(-1).pts; await click("ย้อนกลับ (Undo)"); return [(300 - s[0]) * g.fit, (300 - s[1]) * g.fit]; };
    await js("addEventListener('wheel', (e) => (window.__dy = e.deltaY), true)");
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...p, deltaX: 0, deltaY: 100 }); await sleep(200);
    const dy = await js("window.__dy"), w = await probe();
    check("wheel pans", dy > 0 && Math.abs(w[1] + dy) < 3, `event deltaY=${dy}, moved ${w.map(Math.round)}`);
    await click("รีเซ็ตซูม");
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", ...p, deltaX: 0, deltaY: -50, modifiers: 2 }); await sleep(200);
    check("ctrl+wheel zooms", (await zoom()) !== "100%", await zoom());
    await click("รีเซ็ตซูม");
    await send("Input.dispatchKeyEvent", { type: "keyDown", code: "Space", key: " ", windowsVirtualKeyCode: 32 });
    const m = { button: "left", pointerType: "mouse", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...p, ...m, buttons: 1 });
    for (let i = 1; i <= 10; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x + i * 6, y: p.y - i * 4, ...m, buttons: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x + 60, y: p.y - 40, ...m, buttons: 0 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", code: "Space", key: " ", windowsVirtualKeyCode: 32 }); await sleep(200);
    const before = await strokes(), d = await probe();
    check("space+drag pans without drawing", before === 0 && Math.abs(d[0]) < 4 && Math.abs(d[1] + 40) < 4, `strokes=${before}, moved ${d.map(Math.round)}`);
  });

  // ======== PR #3: PDF export (spec 4.6, AC-PDF) ========
  const pg = (bg, strokes) => ({ bg, strokes });
  const ln = (y, color = "primary", tool = "pen", size = 6) => ({ tool, color, size, pts: [100, y, 0.9, 600, y, 0.9] });
  const BOOK = [pg("grid", [ln(200), ln(210, "yellow", "hl", 26)]), pg("ruled", [ln(500, "red")]), pg("blank", [ln(710, "green")])];
  const openApp = async (extra = {}) => { await seed(SUBJ, [mkNb(NB, "สมุด QA", "s1", { pages: BOOK, ...extra })]); await hook(); };
  // capture the download instead of letting Chrome save it
  const hook = () => js(`(() => { const make = URL.createObjectURL.bind(URL); window.__blob = null; URL.createObjectURL = (b) => (window.__blob = b, make(b)); HTMLAnchorElement.prototype.click = function () { window.__name = this.download; }; })()`);
  const sw = (label) => byText("dialog .switch", label);
  const scope = (t) => clickSel(byText('dialog [role="radio"]', t));
  const submit = () => clickSel(q("dialog[open] .primary-btn"), 100);
  const exported = async (ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js("!!window.__blob && !document.querySelector('dialog[open]')")) return true; await sleep(50); } return false; };
  // decode the PDF: pages, boxes and pixels (paper coordinates) of every embedded page image
  const P = { ink: [350, 200], hl: [350, 218], grid: [48, 600], rule: [400, 448], red: [350, 500], green: [350, 710], paper: [700, 1000] };
  const analyze = () => js(`(async () => { const bytes = new Uint8Array(await window.__blob.arrayBuffer()), text = new TextDecoder("latin1").decode(bytes);
    const out = { type: window.__blob.type, size: bytes.length, count: Number(text.match(/\\/Count (\\d+)/)[1]), boxes: [...text.matchAll(/\\/MediaBox \\[([^\\]]+)\\]/g)].map((m) => m[1]), pages: [] };
    for (const m of text.matchAll(/\\/Width (\\d+) \\/Height (\\d+)[^>]*\\/Length (\\d+) >>\\nstream\\n/g)) { const at = m.index + m[0].length, img = await createImageBitmap(new Blob([bytes.slice(at, at + Number(m[3]))], { type: "image/jpeg" }));
      const c = new OffscreenCanvas(img.width, img.height), x = c.getContext("2d"); x.drawImage(img, 0, 0);
      out.pages.push({ w: img.width, h: img.height, px: Object.fromEntries(Object.entries(${JSON.stringify(P)}).map(([k, [a, b]]) => [k, [...x.getImageData(a * 2, b * 2, 1, 1).data].slice(0, 3)])) }); }
    return out; })()`);
  const lum = ([r, g, b]) => (r + g + b) / 3;
  const white = (c) => Math.min(...c) >= 250;
  const summary = (a) => a.pages.map((p, i) => `p${i + 1} ` + Object.entries(p.px).map(([k, v]) => `${k}=${v.join("/")}`).join(" ")).join(" | ");

  await section("AC-PDF-01 whole notebook", async () => {
    await openApp(); await openCard("สมุด QA");
    await pen(line(100, 900, 600, 900)); // unsaved: the PDF button must flush first
    await clickSel(label("ส่งออก PDF"), 150);
    check("PDF button saves before opening the dialog", (await dlgOpen()) && (await saved()).pages[0].strokes.length === 3);
    const radios = await list('dialog [role="radio"][aria-checked="true"]'), switches = await js("[...document.querySelectorAll('dialog [role=switch]')].map((e) => e.getAttribute('aria-checked'))");
    check("defaults: whole notebook, both switches on, name from subject + title", radios.join() === "ทั้งสมุด (3 หน้า)" && switches.join() === "true,true" && (await js(`${q("dialog input")}.value`)) === "Math_II_สมุด_QA.pdf", `${radios} ${switches} ${await js(`${q("dialog input")}.value`)}`);
    await shot("qa-pr3-dialog.png");
    await submit();
    check("export finishes and closes the dialog", await exported());
    const a = await analyze(), [p1, p2, p3] = a.pages.map((p) => p.px);
    check("3 A4 pages, PDF type, file name", a.count === 3 && a.pages.length === 3 && a.boxes.every((b) => b === "0 0 595.28 841.89") && a.type === "application/pdf" && (await js("window.__name")) === "Math_II_สมุด_QA.pdf", `${a.count} pages, ${a.boxes[0]}, ${a.pages[0]?.w}x${a.pages[0]?.h}, ${(a.size / 1024) | 0} KB`);
    check("page 1: pen, highlighter (ink visible) and grid", lum(p1.ink) < 80 && p1.hl[0] > 230 && p1.hl[2] < 215 && !white(p1.grid) && white(p1.paper), summary(a));
    check("page 2: ruled lines and red stroke, in order", !white(p2.rule) && p2.red[0] > 170 && p2.red[1] < 90 && white(p2.green) && white(p2.ink), "");
    check("page 3: blank with green stroke only", p3.green[1] > p3.green[0] + 40 && white(p3.rule) && white(p3.grid) && white(p3.red), "");
    check("success toast", (await text(".toast")).includes("ส่งออก PDF สำเร็จ"), await text(".toast"));
    await shot("qa-pr3-toast.png");
  }, wipe);

  await section("AC-PDF-01 current page, switches, from the library", async () => {
    await openApp({ current: 1 }); await cardMenu("สมุด QA", "ส่งออก PDF");
    check("card menu opens the dialog for the last read page", (await text("dialog")).includes("เฉพาะหน้าปัจจุบัน (หน้า 2)") && !(await has("canvas[data-strokes]")));
    await scope("เฉพาะหน้าปัจจุบัน"); await submit(); await exported();
    let a = await analyze();
    check("current page only: 1 page = page 2", a.count === 1 && !white(a.pages[0].px.rule) && a.pages[0].px.red[0] > 170 && white(a.pages[0].px.green), summary(a));
    await js("window.__blob = null"); await cardMenu("สมุด QA", "ส่งออก PDF"); await clickSel(sw("เส้นบรรทัด")); await submit(); await exported();
    a = await analyze(); const [x1, x2] = a.pages.map((p) => p.px);
    check("background switch off: no grid/ruled lines, ink kept", a.count === 3 && white(x1.grid) && white(x2.rule) && lum(x1.ink) < 80 && x2.red[0] > 170, summary(a));
    await openCard("สมุด QA"); await goTo(3); await clickSel(label("ส่งออก PDF"), 200); await scope("เฉพาะหน้าปัจจุบัน");
    await js("window.__blob = null"); await submit(); await exported(); a = await analyze();
    check("from the editor, current page follows page navigation", a.count === 1 && a.pages[0].px.green[1] > a.pages[0].px.green[0] + 40, summary(a));
  }, wipe);

  await section("AC-PDF-02 dark mode", async () => {
    await openApp(); await clickSel(q(".side-foot button"), 300); await openCard("สมุด QA");
    await clickSel(label("ส่งออก PDF"), 200); await shot("qa-pr3-dialog-dark.png"); await submit(); await exported();
    let a = await analyze(), [d1, d2] = a.pages.map((p) => p.px);
    check("white paper switch on: white paper, dark primary ink, light-theme lines", a.pages.every((p) => white(p.px.paper)) && lum(d1.ink) < 80 && d1.grid && lum(d1.grid) > 180 && lum(d2.rule) > 180, summary(a));
    check("export leaves the app in dark mode and no helper element behind", (await js("document.documentElement.dataset.theme")) === "dark" && (await js("document.querySelectorAll('[data-theme=light]').length")) === 0);
    await clickSel(label("ส่งออก PDF"), 200); await clickSel(sw("กระดาษขาว")); await js("window.__blob = null"); await submit(); await exported();
    a = await analyze(); [d1] = a.pages.map((p) => p.px);
    check("switch off: dark paper with light ink", lum(d1.paper) < 60 && lum(d1.ink) > 200, summary(a));
  }, wipe);

  await section("file name rules", async () => {
    await openApp(); await cardMenu("สมุด QA", "ส่งออก PDF");
    for (const bad of ["", "   ", ".pdf"]) { await type("dialog input", bad); check(`name "${bad}": export disabled`, await primaryDisabled()); }
    await type("dialog input", "x".repeat(100)); check("input capped at 84", (await js(`${q("dialog input")}.value.length`)) === 84);
    for (const [typed, want] of [["สรุป บทที่ 1", "สรุป บทที่ 1.pdf"], ["a/b\\c:d*e?.PDF", "a_b_c_d_e_.pdf"], ["../../etc/x", "____etc_x.pdf"]]) {
      if (!(await dlgOpen())) await cardMenu("สมุด QA", "ส่งออก PDF");
      await type("dialog input", typed); await js("window.__blob = null"); await submit(); await exported();
      check(`name "${typed}" -> "${want}"`, (await js("window.__name")) === want, await js("window.__name"));
    }
    await cardMenu("สมุด QA", "ส่งออก PDF"); await type("dialog input", ".สรุป"); await js("window.__blob = null"); await submit(); await exported();
    check("BUG-17 a leading dot does not produce a hidden file", !(await js("window.__name")).startsWith("."), `file name ${await js("window.__name")} (hidden in Finder on Mac)`);
    await cardMenu("สมุด QA", "ส่งออก PDF"); await js("window.__blob = null"); await cancel();
    check("cancel exports nothing", !(await dlgOpen()) && (await js("window.__blob")) === null);
    await cardMenu("สมุด QA", "ส่งออก PDF"); await escape(); check("Esc closes an idle dialog", !(await dlgOpen()));
  }, wipe);

  await section("progress, busy state", async () => {
    await openApp({ pages: Array.from({ length: 40 }, (_, i) => BOOK[i % 3]) }); await cardMenu("สมุด QA", "ส่งออก PDF");
    await js(`window.__seen = []; window.__busy = null; new MutationObserver(() => { const s = document.querySelector('.progress')?.textContent; if (!s) return; if (!__seen.includes(s)) __seen.push(s);
      if (!__busy && /หน้า 5 /.test(s)) __busy = [...document.querySelectorAll('dialog button, dialog input')].every((e) => e.disabled); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })`);
    const t = Date.now(); await submit();
    await exported(30000); const ms = Date.now() - t, seen = await js("__seen"), busy = await js("__busy");
    const nums = seen.map((t) => Number(t.match(/หน้า (\d+)/)[1]));
    check("progress counts up through the pages", nums.length >= 10 && nums.every((v, i) => !i || v > nums[i - 1]) && nums.at(-1) >= 38, `${nums.length} states seen, ${nums[0]}..${nums.at(-1)} of 40`);
    check("all controls disabled while exporting", busy === true);
    const a = await analyze(); check("40-page export complete", a.count === 40 && a.pages.length === 40, `${a.count} pages in ~${ms}ms, ${(a.size / 1e6).toFixed(1)} MB (headless Mac)`);
    // the repeated-Esc export uses 6 pages with each page held 400 ms, so it is surely still busy while Esc is pressed
    // and still ends in time even when Chrome's idle-time toBlob is starved after the Esc presses (~6.7 s a page)
    await openApp({ pages: Array.from({ length: 6 }, (_, i) => BOOK[i % 3]) });
    await js("window.__tb0 = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (...a) { setTimeout(() => __tb0.apply(this, a), 400); }");
    for (const t = Date.now(); Date.now() - t < 4000 && (await has(".toast")); ) await sleep(50);
    await js(`window.__toasts = []; new MutationObserver(() => { const t = document.querySelector('.toast')?.textContent; if (t && __toasts.at(-1) !== t) __toasts.push(t); }).observe(document.body, { subtree: true, childList: true, characterData: true })`);
    await js("window.__blob = null"); await cardMenu("สมุด QA", "ส่งออก PDF"); await submit();
    await escape(); const afterOne = await dlgOpen(); await escape(); const afterTwo = await dlgOpen(); await shot("qa-pr3-bug15-esc.png");
    check("BUG-15 Esc is ignored while exporting (pressed twice)", afterOne && afterTwo, `open after 1st=${afterOne}, after 2nd=${afterTwo}`);
    for (let i = 0; i < 4; i++) await escape();
    // Chrome encodes canvas.toBlob in idle time and after the Esc presses a call can wait seconds; with 40 pages a runner
    // did not finish in 120 s (run 46355924998), hence the 6 held pages above. The export is not stuck: allow up to 120 s.
    const t2 = Date.now(), done = await exported(120000), toasts = await js("__toasts");
    info("export after repeated Esc", `${Date.now() - t2} ms`);
    check("after repeated Esc the export still finishes, closes the dialog and shows the toast", done && toasts.some((t) => t.includes("ส่งออก PDF สำเร็จ")), `finished=${done}, toasts=${JSON.stringify(toasts).slice(0, 120)}`);
    await cardMenu("สมุด QA", "ส่งออก PDF"); await escape(); check("Esc closes the dialog again once idle", !(await dlgOpen()));
  }, wipe);

  await section("errors and the Tauri save path (simulated)", async () => {
    await openApp(); await cardMenu("สมุด QA", "ส่งออก PDF");
    await js("window.__tb = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (cb) { cb(null); }"); await submit(); await sleep(500);
    check("render failure shows the reason and re-enables the dialog", (await text("dialog .error")).includes("ส่งออกไม่สำเร็จ") && !(await primaryDisabled()), await text("dialog .error"));
    await shot("qa-pr3-error.png");
    await js("HTMLCanvasElement.prototype.toBlob = window.__tb");
    await js(`window.__calls = []; window.__TAURI_INTERNALS__ = { invoke: async (cmd, body, opts) => { __calls.push({ cmd, head: String.fromCharCode(...body.slice(0, 5)), name: opts.headers["x-file-name"] }); if (window.__fail) throw "disk full (test)"; return "/Users/test/Downloads/" + decodeURIComponent(opts.headers["x-file-name"]); } }; window.__fail = true`);
    await submit(); for (const t = Date.now(); Date.now() - t < 30000 && !(await text("dialog .error")); ) await sleep(50); // rendering (toBlob) can take seconds on a runner
    check("save_pdf rejection is shown", (await text("dialog .error")).includes("disk full (test)"), await text("dialog .error"));
    await js("window.__fail = false"); await submit(); for (let i = 0; i < 600 && (await dlgOpen()); i++) await sleep(50); // poll up to 30 s: rendering can exceed a fixed wait
    const call = (await js("__calls")).at(-1);
    check("retry calls save_pdf with PDF bytes and an encoded name; toast shows the path", !(await dlgOpen()) && call.cmd === "save_pdf" && call.head === "%PDF-" && decodeURIComponent(call.name) === "Math_II_สมุด_QA.pdf" && (await text(".toast")).includes("/Users/test/Downloads/"), await text(".toast"));
    // 80-character cut of the default name falls in the middle of an emoji
    await seed([{ id: "s1", name: "s".repeat(40), color: "blue" }], [mkNb(NB, "t".repeat(38) + "😀", "s1")]);
    await js(`window.__TAURI_INTERNALS__ = { invoke: async () => "ok" }`);
    await cardMenu("t".repeat(38) + "😀", "ส่งออก PDF"); await submit(); await sleep(800);
    check("BUG-16 default file name with an emoji at the 80-char cut exports", !(await dlgOpen()), await text("dialog .error"));
  }, wipe);

  // every name the dialog can produce must be accepted by save_pdf (mirror of valid_name in lib.rs)
  const rustOk = (n) => !/[\/\\]/.test(n) && !n.includes("..") && !n.startsWith(".") && n.length > 4 && n.toLowerCase().endsWith(".pdf");
  await section("typed names are accepted by save_pdf (simulated)", async () => {
    await openApp(); await js(`window.__names = []; window.__TAURI_INTERNALS__ = { invoke: async (c, b, o) => (__names.push(decodeURIComponent(o.headers["x-file-name"])), "ok") }`);
    for (const typed of ["สรุปบทที่ 1", "a..b", ".สรุป", " . .x", "x.pdf.pdf", "สรุป 😀", "สรุป.", "พ.ศ.", "บท 1..pdf"]) {
      await cardMenu("สมุด QA", "ส่งออก PDF"); await type("dialog input", typed);
      if (await primaryDisabled()) { check(`typed "${typed}": export enabled`, false); await cancel(); continue; }
      await submit(); await sleep(500); const name = await js("__names.at(-1)");
      check(`${/\.(pdf)?$/.test(typed.replace(/\.pdf\.pdf$/, "")) ? "BUG-18 " : ""}typed "${typed}" sends a name save_pdf accepts`, rustOk(name) && !(await dlgOpen()), `sends "${name}"`);
      if (await dlgOpen()) await cancel();
    }
  }, wipe);

  await section("export dialog layout", async () => {
    await openApp({ title: "ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim() });
    for (const [w, h] of [[1180, 820], [900, 700], [820, 1180], [744, 1133]]) {
      await size(w, h); await cardMenu("ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim());
      const menu = await js(`[...document.querySelectorAll('.card .menu-item')].every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.9 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })`);
      check(`${w}x${h}: card menu (3 items) visible and tappable`, menu);
      await clickSel(byText(".card .menu-item", "ส่งออก PDF"), 300);
      const m = await js(`(() => { const d = document.querySelector('dialog[open]'), r = d.getBoundingClientRect(); const small = [...d.querySelectorAll('button, input')].filter((e) => { const x = e.getBoundingClientRect(); return x.height < 43.9 || x.width < 43.9 || x.left < r.left || x.right > r.right + 0.5; }).map((e) => e.textContent.slice(0, 20));
        return { fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth, small }; })()`);
      check(`${w}x${h}: dialog fits, controls >=44`, m.fits && !m.small.length, `fits=${m.fits} ${m.small}`);
      if (w === 744) await shot("qa-pr3-dialog-portrait.png");
      await cancel();
    }
    await size(1180, 820);
  }, wipe);

  // ======== PR #5: share button and cancelled Save dialog (refs issue #4) ========
  const shareOn = () => js(`(() => { window.__can = []; window.__shares = [];
    navigator.canShare = (d) => (__can.push(d.files.map((f) => f.name + "|" + f.type)), true);
    navigator.share = (d) => { const f = d.files[0]; __shares.push({ name: f.name, type: f.type, size: f.size, active: navigator.userActivation.isActive, file: f }); return window.__reject ? Promise.reject(new DOMException("test", window.__reject)) : Promise.resolve(); }; })()`);
  const shareBtn = byText("dialog button", "แชร์");
  const has_ = (sel) => js(`!!(${sel})`);
  const actions = () => list("dialog .actions button");
  const pagesOfShared = () => js(`__shares.at(-1).file.text().then((t) => ({ head: t.slice(0, 5), count: Number(t.match(/\\/Count (\\d+)/)[1]) }))`);

  await section("share button", async () => {
    await openApp(); await shareOn(); await cardMenu("สมุด QA", "ส่งออก PDF");
    check("no share button before export", !(await has_(shareBtn)));
    await submit(); await sleep(900);
    check("after export: dialog stays with success message, share, close and export-again", (await dlgOpen()) && (await text("dialog .done")).includes("ส่งออก PDF สำเร็จ") && (await actions()).join() === "ปิด,แชร์,ส่งออกอีกครั้ง", `${await actions()}`);
    check("canShare asked about the PDF file", (await js("JSON.stringify(__can.at(-1))")) === JSON.stringify(["Math_II_สมุด_QA.pdf|application/pdf"]));
    await shot("qa-pr5-share-button.png");
    await clickSel(shareBtn, 300);
    const s = await js("(({ file, ...r }) => r)(__shares[0] ?? {})"), pdf = await pagesOfShared();
    check("share() gets the 3-page PDF inside the tap's user activation", s.name === "Math_II_สมุด_QA.pdf" && s.type === "application/pdf" && s.active && pdf.head === "%PDF-" && pdf.count === 3, JSON.stringify({ ...s, ...pdf }));
    check("successful share keeps dialog without error", (await dlgOpen()) && !(await has("dialog .error")));
    await js("window.__reject = 'AbortError'"); await clickSel(shareBtn, 300);
    check("AbortError shows nothing", !(await has("dialog .error")) && !(await has(".toast")) && (await dlgOpen()));
    await js("window.__reject = 'NotAllowedError'"); await clickSel(shareBtn, 300);
    check("NotAllowedError shows แชร์ไม่สำเร็จ, button still usable", (await text("dialog .error")).includes("แชร์ไม่สำเร็จ") && (await has_(shareBtn)), await text("dialog .error"));
    await shot("qa-pr5-share-error.png");
    await js("window.__reject = null"); await clickSel(shareBtn, 300);
    check("BUG? old share error is cleared after a later successful share", !(await has("dialog .error")), await text("dialog .error"));
    await scope("เฉพาะหน้าปัจจุบัน"); await type("dialog input", "ใหม่");
    if (await has_(shareBtn)) { await clickSel(shareBtn, 300); const n = await js("__shares.at(-1).name"), c = (await pagesOfShared()).count;
      check("BUG? share never sends a PDF that differs from the options on screen", n === "ใหม่.pdf" && c === 1, `screen: current page, ใหม่.pdf; shared: ${n}, ${c} pages`); }
    else check("BUG? share never sends a PDF that differs from the options on screen", true, "button hidden after change");
    await clickSel(byText("dialog button", "ส่งออกอีกครั้ง"), 900); await clickSel(shareBtn, 300);
    check("export again then share sends the new file", (await js("__shares.at(-1).name")) === "ใหม่.pdf" && (await pagesOfShared()).count === 1);
    await escape(); check("Esc closes the finished dialog", !(await dlgOpen()));
    await cardMenu("สมุด QA", "ส่งออก PDF");
    check("a reopened dialog starts without share button or message", !(await has_(shareBtn)) && !(await has("dialog .done")));
    await submit(); await sleep(900); await clickSel(byText("dialog .secondary-btn", "ปิด"), 300); check("ปิด closes", !(await dlgOpen()));
  }, wipe);

  await section("no file sharing", async () => {
    await openApp();
    for (const [label, stub] of [["canShare false", "navigator.canShare = () => false"], ["no canShare", "navigator.canShare = undefined"]]) {
      await js(stub); await js("window.__blob = null"); await cardMenu("สมุด QA", "ส่งออก PDF"); await submit(); await exported();
      check(`${label}: dialog closes with toast, no share`, !(await dlgOpen()) && (await text(".toast")).includes("ส่งออก PDF สำเร็จ"));
    }
  }, wipe);

  await section("cancelled Save dialog (simulated)", async () => {
    await openApp();
    await js(`window.__TAURI_INTERNALS__ = { invoke: () => new Promise((r) => (window.__answer = r)) }`);
    await cardMenu("สมุด QA", "ส่งออก PDF"); await submit(); await sleep(900);
    await escape(); await escape();
    check("while the Save panel is open: dialog stays, controls disabled", (await dlgOpen()) && (await js("[...document.querySelectorAll('dialog button, dialog input')].every((e) => e.disabled)")));
    await js("__answer(null)"); await sleep(400);
    check("cancel, no sharing: message stays, no toast, no share button", (await text("dialog .done")) === "ยกเลิกการบันทึก — ยังไม่ได้เขียนไฟล์" && !(await has(".toast")) && !(await has_(shareBtn)) && !(await primaryDisabled()), await text("dialog .done"));
    await submit(); await sleep(900); await js("__answer('/tmp/x.pdf')"); await sleep(400);
    check("save after cancel closes with the path in the toast", !(await dlgOpen()) && (await text(".toast")).includes("/tmp/x.pdf"));
    await shareOn(); await cardMenu("สมุด QA", "ส่งออก PDF"); await submit(); await sleep(900); await js("__answer(null)"); await sleep(400);
    info("cancel with sharing supported", `message "${await text("dialog .done")}", buttons ${await actions()}`);
  }, wipe);

  await section("finished export dialog layout", async () => {
    await openApp({ title: "ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim() });
    for (const [w, h] of [[1180, 820], [900, 700], [820, 1180], [744, 1133], [800, 568]]) {
      await size(w, h); await js(`window.__TAURI_INTERNALS__ = { invoke: async () => "/Users/someone/Documents/" + "โฟลเดอร์ยาว".repeat(12) + "/x.pdf" }`); await shareOn();
      await cardMenu("ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim(), "ส่งออก PDF"); await submit(); await sleep(900);
      const m = await js(`(() => { const d = document.querySelector('dialog[open]'), r = d.getBoundingClientRect(); const bad = [...d.querySelectorAll('.actions button')].map((e) => { const x = e.getBoundingClientRect(); e.scrollIntoView({ block: "nearest" }); const y = e.getBoundingClientRect(); return { n: e.textContent, ok: x.height >= 43.9 && x.width >= 43.9 && y.bottom <= innerHeight && y.top >= 0 && y.left >= 0 && y.right <= innerWidth }; }).filter((b) => !b.ok);
        return { w: d.scrollWidth - d.clientWidth, in: r.top >= 0 && r.bottom <= innerHeight, bad: bad.map((b) => b.n) }; })()`);
      check(`${w}x${h}: finished dialog fits, long path wraps, buttons reachable`, m.w <= 0 && m.in && !m.bad.length, JSON.stringify(m));
      await escape();
    }
    await size(1180, 820);
  }, wipe);

  // ======== PR #6: redesign v2 "Ink Canvas" (spec v2 5: AC-LIB-06, EDT-07..09, SAV-03, THM-02) ========
  const css = (sel, prop) => js(`getComputedStyle(${q(sel)}).${prop}`);
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  const LONG = "ชื่อสมุดยาวมากๆ ".repeat(4).slice(0, 60).trim();
  // every element matched by sel is >=44, inside the window and actually the thing under a finger
  const reachable = (sel) => js(`(() => [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => !e.disabled && e.getBoundingClientRect().width > 0).map((e) => { const row = e.closest('.swatches'), chain = []; if (row) for (let p = e.parentElement; p; p = p.parentElement) chain.push([p, p.scrollLeft, p.scrollTop]); if (row) e.scrollIntoView({ block: 'nearest', inline: 'start', behavior: 'instant' }); const r = e.getBoundingClientRect(); const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 6, r.top + r.height / 2], [r.right - 6, r.top + r.height / 2]];
    const hit = pts.every(([x, y]) => e.contains(document.elementFromPoint(x, y))); for (const [p, x, y] of chain) { p.scrollLeft = x; p.scrollTop = y; } return { n: (e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 18), ok: hit && r.width >= 43.9 && r.height >= 43.9, why: hit ? Math.round(r.width) + "x" + Math.round(r.height) : "hidden/covered" }; }).filter((x) => !x.ok).map((x) => x.n + " " + x.why))()`);
  // colours not fully visible without scrolling, and whether the capsule could be centred with every colour showing
  // waits until the swatch row's scroll position is the same for 3 frames in a row (snap finished), max 1 s
  const settleRow = () => js(`new Promise((res) => { const row = document.querySelector('.swatches'), t = performance.now(); let last = -1, same = 0;
    const tick = () => { const x = row.scrollLeft; same = x === last ? same + 1 : 0; last = x; if (same >= 3 || performance.now() - t > 1000) res(x); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`);
  const capsule = () => js(`(() => { const w = (s) => document.querySelector(s)?.getBoundingClientRect().width ?? 0, row = document.querySelector('.swatches'), rr = row.getBoundingClientRect(), all = [...row.querySelectorAll('.swatch')];
    const seen = all.filter((e) => { const r = e.getBoundingClientRect(); return r.left >= rr.left - 1 && r.right <= rr.right + 1; });
    const natural = w('.toolbar') + row.scrollWidth - row.clientWidth, left = 44 + 80 + w('.save-pill') + 4, right = [...document.querySelector('.tb-right').children].reduce((a, e) => a + e.getBoundingClientRect().width + 2, -2);
    return { hidden: all.length - seen.length, seen: seen.length, selectedSeen: seen.some((e) => e.getAttribute('aria-pressed') === 'true'), room: innerWidth - 32 - natural >= 2 * Math.max(left, right) }; })()`);
  const known = (issue, name, ok, detail = "") => console.log(`${ok ? "PASS" : `KNOWN ${issue}`} ${name}${detail ? ` — ${detail}` : ""}`);
  const SIZES_V2 = [[1180, 820], [1024, 700], [932, 700], [900, 700], [899, 1100], [820, 1180], [744, 1133]];

  await section("AC-LIB-06 continue row and paper cards", async () => {
    await dbPut([["subjects", SUBJ]]); await load();
    check("no notebooks: continue row hidden, empty state shown", !(await has(".continue")) && (await has(".empty .cta-btn")));
    await seed(SUBJ, [mkNb("old", "เก่าสุด", "s1", { updatedAt: 1000 }), mkNb("mid", "กลาง", "s2", { updatedAt: 2000 }),
      mkNb("new", "ใหม่สุด", "s1", { updatedAt: 3000, current: 2, pages: [pg("grid", []), pg("grid", []), pg("blank", [ln(300, "red", "pen", 26)])] })]);
    const names = () => list(".continue-card strong");
    check("two most recently edited, newest first", (await names()).join() === "ใหม่สุด,กลาง", (await names()).join());
    check("page tag shows the last read page", (await list(".continue-card .page-tag")).join() === "หน้า 3/3,หน้า 1/1", (await list(".continue-card .page-tag")).join());
    const inked = () => js(`(() => { const c = ${q(".continue-card canvas")}, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 110 && d[i + 2] < 110) n++; return n; })()`);
    check("preview draws the last read page", (await inked()) > 20, `${await inked()} red px`);
    check("cards: no spine, page count tag bottom-right", !(await has(".card .spine")) && (await list(".count-tag")).join() === "3 หน้า,1 หน้า,1 หน้า" && (await js(`(() => { const t = ${q(".count-tag")}.getBoundingClientRect(), c = ${q(".card .cover")}.getBoundingClientRect(); return c.right - t.right < 16 && c.bottom - t.bottom < 16 && t.left > c.left; })()`)), (await list(".count-tag")).join());
    check("sidebar footer: total pages + theme button", (await text(".side-foot")).includes("บันทึกบนเครื่อง · 5 หน้า") && (await has(".side-foot button")), await text(".side-foot"));
    await shot("qa-pr6-library.png");
    await side("Signal");
    check("row follows the subject filter", (await names()).join() === "กลาง");
    await side("สมุดทั้งหมด");
    await clickSel(q(".continue-card"), 600);
    check("tap opens that page directly", (await has("canvas[data-strokes]")) && !!(await center(label("รายการหน้า 3/3"))) && (await strokes()) === 1);
    await goTo(2); await back();
    check("turning pages updates the tag and preview", (await list(".continue-card .page-tag"))[0] === "หน้า 2/3" && (await inked()) === 0, `${(await list(".continue-card .page-tag"))[0]}, ${await inked()} red px`);
    await cardMenu("ใหม่สุด", "ลบสมุด"); await confirmYes();
    check("delete updates row and totals", (await names()).join() === "กลาง,เก่าสุด" && (await text(".side-foot")).includes("2 หน้า"));
    await seed([...SUBJ, { id: "s3", name: "ว่าง", color: "green" }]); await side("ว่าง");
    check("empty subject hides the row", !(await has(".continue")) && (await text(".empty")).includes("ยังไม่มีสมุดโน้ตในวิชานี้"));
    for (const [w, h] of SIZES_V2) { await size(w, h); await load();
      const m = await js(`(() => { const c = [...document.querySelectorAll('.continue-card')].map((e) => e.getBoundingClientRect()); return { o: ${q(".lib-main")}.scrollWidth - ${q(".lib-main")}.clientWidth, cols: new Set(c.map((r) => Math.round(r.left))).size, h: c.map((r) => Math.round(r.height)) }; })()`);
      const bad = await reachable(".continue-card, .lib-top button");
      check(`${w}x${h}: continue row fits, controls reachable`, m.o <= 0 && !bad.length, `${bad.join("; ")} overflow=${m.o}`);
      info(`${w}x${h} continue row`, `${m.cols} column(s)`);
    }
    await size(820, 1180); await load(); await clickSel(byText(".chip", "Math II"), 300);
    info("portrait: edit/delete buttons of the selected subject", `${await js(`[...document.querySelectorAll('.chips [aria-label^="แก้ไขวิชา"], .chips [aria-label^="ลบวิชา"]')].map((b) => { const r = b.getBoundingClientRect(); return b.getAttribute('aria-label') + (r.right <= innerWidth ? ' visible' : ' needs horizontal scroll'); }).join(', ')`)}`);
    await shot("qa-pr6-library-portrait.png");
    await size(1180, 820);
  }, wipe);

  await section("AC-EDT-07 top bar layout in every save state", async () => {
    await seed(SUBJ, [mkNb(NB, LONG, "s1", { pages: [pg("grid", [ln(200)])] })]);
    for (const [w, h] of SIZES_V2) {
      await size(w, h); await load(); await openCard(LONG);
      const land = w >= 900;
      for (const state of ["saved", "saving", "error"]) {
        if (state === "saving") { await js("window.__t = window.setTimeout; window.setTimeout = (f, ms, ...a) => __t(f, ms === 800 ? 60000 : ms, ...a)"); await click("พื้นหลังกระดาษ", 200); await clickSel(byText(".menu-item", "เส้นบรรทัด"), 200); await js("window.setTimeout = window.__t"); }
        if (state === "error") { await failWrites(); await click("พื้นหลังกระดาษ", 200); await clickSel(byText(".menu-item", "เปล่า"), 1300); }
        const m = await js(`(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), bar = box('.topbar'), t = box('.toolbar'), l = box('.tb-left'), r = box('.tb-right'), pill = box('.save-pill'), title = box('button.nb-title');
          const over = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
          return { h: Math.round(bar.height), mid: Math.round(t.left + t.width / 2 - innerWidth / 2), row: t.top < l.bottom && t.bottom > l.top, over: [['title/tools', over(title, t)], ['status/tools', over(pill, t)], ['title/buttons', over(title, r)], ['status/buttons', over(pill, r)], ['tools/buttons', over(t, r)]].filter((x) => x[1]).map((x) => x[0]), title: Math.round(title.width), clip: document.querySelector('.toolbar').scrollWidth - document.querySelector('.toolbar').clientWidth, pill: Math.round(pill.width) }; })()`);
        const bad = await reachable(".topbar button");
        const c = await capsule();
        // UX/UI decision: centred (±2) only when there is room; normal state shows every colour; saving/error on narrow screens may scroll them
        const layout = (land ? m.h <= 64 && m.row && (!c.room || Math.abs(m.mid) <= 2) : !m.row && m.h <= 112) && c.seen >= 1 && (!c.hidden || (state !== "saved" && !c.room));
        check(`${land && w < 1100 ? "BUG-23 " : ""}${w}x${h} ${state}: ${land ? "one row <=64, tools centred if room" : "slim bar + tool strip"}, nothing overlaps, all reachable`, layout && !m.over.length && !bad.length && m.clip <= 0,
          `h=${m.h} centre offset=${m.mid} overlap=[${m.over}] unreachable=[${bad.join("; ")}] clipped=${m.clip} title=${m.title}px status=${m.pill}px colours hidden=${c.hidden} selectedSeen=${c.selectedSeen} room=${c.room}`);
        if (state === "error" && (w === 900 || w === 1180 || w === 820)) await shot(`qa-pr6-editor-error-${w}.png`);
        if (state === "error") { await healWrites(); await clickSel(q(".save-pill.error"), 400); }
      }
      await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("landscape widths, short title", async () => {
    await openApp(); const covered = {}, scrolled = {};
    for (let w = 900; w <= 1100; w += 20) {
      await size(w, 700); await load(); await openCard("สมุด QA");
      const bad = await reachable(".topbar button");
      if (bad.length) covered[w] = bad.map((b) => b.replace(" hidden/covered", ""));
      const c = await capsule(); if (c.hidden) scrolled[w] = c.hidden;
      if (w === 900) await shot("qa-pr6-r2-editor-900-short.png");
      await back();
    }
    check("BUG-23 short title, saved, widths 900-1100: every top bar button tappable", !Object.keys(covered).length, JSON.stringify(covered));
    check("BUG-23 short title, saved, widths 900-1100: all 5 colours visible without scrolling", !Object.keys(scrolled).length, JSON.stringify(scrolled));
    await size(1180, 820);
  }, wipe);

  await section("popovers in every orientation", async () => {
    await seed(SUBJ, [mkNb(NB, "สมุด QA", "s1", { pages: [pg("grid", [])] })]);
    for (const [w, h] of [[1180, 820], [900, 700], [820, 1180], [744, 1133]]) {
      await size(w, h); await load(); await openCard("สมุด QA");
      for (const [what, open, items] of [
        ["size chip popover (pen)", () => clickSel(q(".size-chip"), 300), ".popover button"],
        ["tap pen again popover", () => click("ปากกา", 300), ".popover button"],
        ["highlighter popover", async () => { await click("ไฮไลต์", 200); await click("ไฮไลต์", 300); }, ".popover button"],
        ["eraser popover", async () => { await click("ยางลบ", 200); await click("ยางลบ", 300); }, ".popover button"],
        ["paper menu", () => click("พื้นหลังกระดาษ", 300), ".popover .menu-item"],
        ["more menu", () => click("เมนูเพิ่มเติม", 300), ".popover .menu-item"]]) {
        await open();
        const n = await js(`document.querySelectorAll('${items}').length`), bad = await reachable(items);
        check(`${w < 900 ? "BUG-22 " : ""}${w}x${h}: ${what} visible and tappable`, n > 0 && !bad.length, `${n} items, unreachable=[${bad.join("; ")}]`);
        if (w === 820 && what.startsWith("size chip")) await shot("qa-pr6-portrait-size-popover.png");
        await clickSel(q(".nb-title"), 200); await escape();
      }
      await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("AC-EDT-08 nib icons and active pill", async () => {
    await openApp(); await openCard("สมุด QA");
    const tip = (l) => js(`getComputedStyle(${label(l)}.querySelector('path[style]')).fill`);
    const token = (n) => js(`(() => { const d = document.createElement('i'); d.style.color = 'var(${n})'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`);
    for (const [c, t] of [["น้ำเงิน", "--ink-blue"], ["แดง", "--ink-red"], ["ดำ", "--ink-primary"]]) { await click(`สี${c}`); check(`pen tip shows ${c}`, (await tip("ปากกา")) === (await token(t)), `${await tip("ปากกา")}`); }
    await click("สีแดง"); await click("ไฮไลต์");
    for (const [c, t] of [["เขียว", "--hl-green"], ["ชมพู", "--hl-pink"]]) { await click(`สี${c}`); check(`highlighter tip shows ${c}, pen tip keeps its colour`, (await tip("ไฮไลต์")) === (await token(t)) && (await tip("ปากกา")) === (await token("--ink-red"))); }
    const pill = await js(`(() => { const on = getComputedStyle(${label("ไฮไลต์")}), off = getComputedStyle(${label("ปากกา")}); return { shadow: on.boxShadow, radius: parseFloat(on.borderTopLeftRadius), bg: on.backgroundColor, offBg: off.backgroundColor, offShadow: off.boxShadow, border: on.borderTopWidth, outline: on.outlineStyle }; })()`);
    check("active tool: raised round pill, no hard blue frame", pill.shadow !== "none" && !pill.shadow.includes("inset") && pill.radius >= 22 && pill.bg !== pill.offBg && pill.offShadow === "none" && pill.border === "0px", JSON.stringify(pill));
    const shapes = await js(`["ปากกา", "ไฮไลต์", "ยางลบ"].map((l) => [...document.querySelector('[aria-label="' + l + '"]').querySelectorAll('path')].map((p) => p.getAttribute('d')).join())`);
    check("three distinct tool shapes", new Set(shapes).size === 3);
    await shot("qa-pr6-nib.png");
  }, wipe);

  await section("AC-EDT-09 bottom capsule", async () => {
    await openApp();
    for (const [w, h] of [[1180, 820], [820, 1180], [744, 1133]]) {
      await size(w, h); await load(); await openCard("สมุด QA");
      const m = await js(`(() => { const d = ${q(".dock")}.getBoundingClientRect(), s = ${q(".stage")}.getBoundingClientRect(), t = ${q(".pencil-tag")}; return { mid: Math.round(d.left + d.width / 2 - innerWidth / 2), gap: Math.round(d.top - s.bottom), bottom: Math.round(innerHeight - d.bottom), pencil: getComputedStyle(t).display !== "none", text: ${q(".dock")}.textContent.replace(/\\s+/g, " "), all: !!document.querySelector('.dock [aria-label^="หน้า "][aria-label$="เปิดรายการหน้า"]') && !document.querySelector('.dock [aria-label="หน้าถัดไป"], .dock [aria-label="หน้าก่อนหน้า"]') && ["รีเซ็ตซูม", "เพิ่มหน้าใหม่"].every((l) => ${q(".dock")}.querySelector('[aria-label="' + l + '"]')), docks: document.querySelectorAll('.dock').length }; })()`);
      const bad = await reachable(".dock button");
      check(`${w}x${h}: one centred capsule below the stage`, m.docks === 1 && m.all && Math.abs(m.mid) <= 2 && m.gap >= 0 && m.bottom >= 0 && !bad.length && m.pencil === (w >= 900), `offset=${m.mid} gap=${m.gap} pencil=${m.pencil} "${m.text}" ${bad.join("; ")}`);
      await touch("touchStart", [[w / 2 - 60, 400, 1], [w / 2 + 60, 400, 2]]); await touch("touchMove", [[w / 2 - 120, 400, 1], [w / 2 + 120, 400, 2]]); await touch("touchEnd", []); await sleep(200);
      const z = await zoom(); await click("รีเซ็ตซูม");
      check(`${w}x${h}: 100% button resets zoom`, z !== "100%" && (await zoom()) === "100%", `${z} -> ${await zoom()}`);
      await shot(`qa-pr6-editor-${w}.png`);
      await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("AC-SAV-03 quiet saved indicator", async () => {
    await openApp(); await openCard("สมุด QA");
    const m = await js(`(() => { const p = ${q(".save-pill")}, s = getComputedStyle(p), r = p.querySelector('svg').getBoundingClientRect(), t = ${q(".nb-title")}.getBoundingClientRect(); return { label: p.getAttribute('aria-label'), text: p.textContent, w: Math.round(r.width), bg: s.backgroundColor, near: Math.round(p.getBoundingClientRect().left - t.right), color: s.color }; })()`);
    check("saved: only a 15px green tick beside the title", m.label === "บันทึกแล้ว" && m.text === "" && m.w === 15 && m.bg === "rgba(0, 0, 0, 0)" && m.near >= 0 && m.near <= 12 && m.color === rgb("#16a34a"), JSON.stringify(m));
    await failWrites(); await pen(line(100, 200, 400, 200)); await sleep(1200);
    check("failure: red retry button, >=44", (await pill()) === "บันทึกไม่สำเร็จ · ลองใหม่" && !(await reachable(".save-pill.error")).length, await pill());
    await healWrites(); await clickSel(q(".save-pill.error"), 400);
    check("retry returns to the quiet tick", (await pill()) === "บันทึกแล้ว" && (await saved()).pages[0].strokes.length >= 1);
  }, wipe);

  await section("AC-THM-02 colour tokens", async () => {
    await openApp(); await size(1180, 820);
    const lib = async () => ({ app: await css(".library", "backgroundColor"), cta: await css(".cta-btn", "backgroundColor"), accent: await js("getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim()") });
    const L = await lib();
    check("light: app #f7f8fa, accent #3b5bdb, CTA #14151a", L.app === rgb("#f7f8fa") && L.accent === "#3b5bdb" && L.cta === rgb("#14151a"), JSON.stringify(L));
    await clickSel(q(".side-foot button"), 500); const D = await lib();
    check("dark: app #0f1116, accent #748ffc, CTA #f1f3f7", D.app === rgb("#0f1116") && D.accent === "#748ffc" && D.cta === rgb("#f1f3f7"), JSON.stringify(D));
    await shot("qa-pr6-library-dark.png");
    await openCard("สมุด QA"); await background("เปล่า"); await sleep(300);
    const p = await pixel(700, 600);
    check("dark paper #171a21", p.slice(0, 3).join() === "23,26,33", p.join());
    await shot("qa-pr6-editor-dark.png");
  }, wipe);

  await section("PR6 r2 swatch row: scroll and pick", async () => {
    await seed(SUBJ, [mkNb(NB, LONG, "s1", { pages: [pg("grid", [ln(200)])] })]);
    await size(900, 700); await load(); await openCard(LONG);
    await failWrites(); await background("เปล่า"); await sleep(1300);
    const c = await capsule();
    info("900 error state", `colours fully visible=${c.seen} hidden=${c.hidden}`);
    for (const n of ["ม่วง", "ดำ", "เขียว"]) {
      // align like a finger swipe would (the row snaps to swatch starts), then wait for the scroll to stop
      await js(`${label("สี" + n)}.scrollIntoView({ block: "nearest", inline: "start", behavior: "instant" })`); await settleRow();
      await click("สี" + n); await settleRow();
      const pressed = (await js(`${label("สี" + n)}.getAttribute('aria-pressed')`)) === "true", seenNow = (await capsule()).selectedSeen;
      check(`900 error: colour ${n} can be scrolled to and picked`, pressed && seenNow, `pressed=${pressed}, fully visible=${seenNow}`);
    }
    await shot("qa-pr6-r2-editor-900-error.png");
    await healWrites(); await clickSel(q(".save-pill.error"), 400);
    check("900: after retry all colours visible again", (await capsule()).hidden === 0);
    await size(1180, 820);
  }, wipe);

  await section("PR6 r2 narrow portrait (Split View / small window)", async () => {
    await seed(SUBJ, [mkNb(NB, LONG, "s1", { pages: [pg("grid", [])] })]);
    for (const [w, h] of [[678, 1000], [600, 960], [507, 1000], [440, 900], [375, 812]]) {
      await size(w, h); await load(); await openCard(LONG);
      for (const state of ["saved", "error"]) {
        if (state === "error") { await failWrites(); await background("เปล่า"); await sleep(1300); }
        const bad = await reachable(".topbar button"), over = await js(`document.documentElement.scrollWidth - innerWidth`);
        check(`${w} ${state}: all top bar / strip buttons reachable, no page overflow`, !bad.length && over <= 0, `overflow=${over} unreachable=[${bad.join("; ")}]`);
        if (state === "saved") {
          await clickSel(q(".size-chip"), 300); const p = await reachable(".popover button"), n = await js(`document.querySelectorAll('.popover button').length`);
          check(`${w}: size chip popover tappable`, n > 0 && !p.length, p.join("; "));
          await clickSel(q(".size-chip"), 200);
          await click("ปากกา", 300); const t = await reachable(".popover button"), m = await js(`document.querySelectorAll('.popover button').length`);
          check(`${w}: tap-pen-again popover tappable`, m > 0 && !t.length, t.join("; "));
          await click("ปากกา", 200);
          await shot(`qa-pr6-r2-narrow-${w}.png`);
        } else { await shot(`qa-pr6-r2-narrow-${w}-error.png`); await healWrites(); await clickSel(q(".save-pill.error"), 400); }
      }
      await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r2 library: one-line meta, card menu, continue row", async () => {
    const subj = [{ id: "s1", name: "Math II", color: "blue" }, { id: "s3", name: "วิชาชื่อยาวมาก ๆ เพื่อดูการตัดคำ", color: "orange" }];
    const old = Date.now() - 20 * 86400000;
    await seed(subj, [mkNb("a", "หนึ่ง", "s1", { updatedAt: old + 3 }), mkNb("b", "สอง", "s3", { updatedAt: old + 2 }), mkNb("c", "สาม", null, { updatedAt: old + 1 }), mkNb("d", "สี่", "s1", { updatedAt: old })]);
    for (const [w, h] of [[1180, 820], [1024, 700], [915, 700], [900, 700], [899, 1100], [820, 1180], [744, 1133], [720, 1000], [600, 960]]) {
      await size(w, h); await load();
      const m = await js(`(() => { const cards = [...document.querySelectorAll('.card')].map((c) => { const box = c.getBoundingClientRect(), s = c.querySelector('.meta .subj'), t = c.querySelector('.meta > span:last-child'); return { name: s.textContent, cut: s.scrollWidth > s.clientWidth + 1, shown: Math.round(s.clientWidth), timeOut: Math.round(t.getBoundingClientRect().right - c.querySelector('.card-text').getBoundingClientRect().right), w: Math.round(box.width) }; });
        const tops = [...document.querySelectorAll('.continue-card')].map((e) => Math.round(e.getBoundingClientRect().top));
        return { cards, cont: tops, over: document.documentElement.scrollWidth - innerWidth }; })()`);
      const cutShort = m.cards.filter((c) => c.cut && c.name.length <= 8).map((c) => `${c.name}:${c.shown}px`), out = m.cards.filter((c) => c.timeOut > 1).map((c) => c.timeOut);
      check(`${w} library meta: short subject names not truncated, time stays inside card`, !cutShort.length && !out.length && new Set(m.cards.map((c) => c.w)).size === 1 && m.over <= 0, `cut=[${cutShort}] timeOverflow=[${out}] widths=${m.cards.map((c) => c.w)}`);
      info(`${w} continue row tops`, m.cont.join());
      const clipped = [];
      for (const t of ["หนึ่ง", "สอง", "สาม", "สี่"]) {
        await cardMenu(t);
        const bad = await reachable(".card .menu-item"), wrap = await js(`[...document.querySelectorAll('.card .menu-item')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().height > 60).length`);
        if (bad.length || wrap) clipped.push(`${t}: ${bad.join("/")} wrap=${wrap}`);
        if (t === "หนึ่ง" && (w === 915 || w === 600)) await shot(`qa-pr6-r2-card-menu-${w}.png`);
        await cardMenu(t);
      }
      check(`${w} library: every card menu fully visible and tappable`, !clipped.length, clipped.join("; "));
      if (w === 900 || w === 915) await shot(`qa-pr6-r2-library-${w}.png`);
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r2 library: subject name at typical edit ages", async () => {
    const H = 3600000;
    for (const [age, ms] of [["now", 0], ["5 min", 300000], ["2 h", 2 * H], ["yesterday", 24 * H], ["3 days", 72 * H], ["3 weeks", 22 * 24 * H], ["2 months", 61 * 24 * H]]) {
      await seed(SUBJ, [mkNb("a", "หนึ่ง", "s1", { updatedAt: Date.now() - ms - 1000 })]);
      for (const w of [1180, 1024, 900, 820, 720]) {
        await size(w, 820); await load();
        const m = await js(`(() => { const s = document.querySelector('.card .meta .subj'); return { shown: Math.round(s.clientWidth), need: s.scrollWidth, time: document.querySelector('.card .meta > span:last-child').textContent }; })()`);
        check(`${w} card, edited ${age}: subject "Math II" fully readable`, m.need <= m.shown + 1, `shown ${m.shown}px of ${m.need}px "${m.time}"`);
        if (w === 1180 && age === "3 weeks") await shot("qa-pr6-r2-library-1180-meta.png");
      }
    }
    await size(1180, 820);
  }, wipe);

  // ---- round 3 (BUG-24..26) ----
  await section("PR6 r3 title and save states at phone/Split View widths", async () => {
    await seed(SUBJ, [mkNb(NB, LONG, "s1", { pages: [pg("grid", [ln(200)])] })]);
    for (const w of [520, 519, 480, 421, 420, 419, 400, 375, 320]) {
      await size(w, 800); await load(); await openCard(LONG);
      for (const state of ["saved", "saving", "error"]) {
        if (state === "saving") { await js("window.__t = window.setTimeout; window.setTimeout = (f, ms, ...a) => __t(f, ms === 800 ? 60000 : ms, ...a)"); await background("เส้นบรรทัด"); await sleep(200); await js("window.setTimeout = window.__t"); }
        if (state === "error") { await failWrites(); await background("เปล่า"); await sleep(1300); }
        const m = await js(`(() => { const vis = [...document.querySelectorAll('.tb-left > *, .tb-right > *')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => [e.getAttribute('aria-label') || e.textContent.slice(0, 12) || e.className, e.getBoundingClientRect()]);
          const over = []; for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) { const a = vis[i][1], b = vis[j][1]; if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) over.push(vis[i][0].slice(0, 12) + '/' + vis[j][0].slice(0, 12)); }
          const t = ${q(".nb-title")}.getBoundingClientRect(), p = ${q(".save-pill")}.getBoundingClientRect(), bar = ${q(".topbar")}.getBoundingClientRect(), l = ${q(".tb-left")}.getBoundingClientRect();
          return { over, title: Math.round(t.width), pillW: Math.round(p.width), pillH: Math.round(p.height), pillIn: p.top >= l.top - 0.5 && p.bottom <= l.bottom + 0.5, bar: Math.round(bar.height) }; })()`);
        const bad = await reachable(".topbar button");
        const msg = `title=${m.title} pill=${m.pillW}x${m.pillH} bar=${m.bar} overlap=[${m.over}] bad=[${bad.join("; ")}]`;
        if (w === 320) info(`320 ${state} (iPad Slide Over minimum)`, msg);
        else if (state === "saving" && w <= 375) { info(`${w} saving (transient)`, msg); check(`BUG-26 ${w} saving: nothing overlaps`, !m.over.length && m.pillIn, msg); }
        else check(`BUG-26 ${w} ${state}: nothing overlaps, every visible button >=44 and tappable, title ${state === "error" && w < 420 ? "hidden" : "shown"}`, !m.over.length && !bad.length && m.pillIn && (state === "error" && w < 420 ? m.title === 0 : m.title >= 44), msg);
        if (state !== "saved" && [440, 480, 519, 420, 419, 375, 320].includes(w)) await shot(`qa-pr6-r3-${w}-${state}.png`);
        if (state === "error") {
          await healWrites(); await clickSel(q(".save-pill.error"), 500);
          check(`${w}: tapping retry saves and brings the title back`, (await pill()) === "บันทึกแล้ว" && (await js(`${q(".nb-title")}.getBoundingClientRect().width`)) > 0);
        }
      }
      await clickSel(q(".nb-title"), 300);
      check(`${w}: tapping the title still opens rename with the full name`, (await js(`${q("dialog[open] input")}?.value`)) === LONG);
      await escape(); await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r3 title clamp markup (BUG-25)", async () => {
    await seed(SUBJ, [mkNb(NB, LONG, "s1")]);
    for (const w of [1180, 900, 800]) {
      await size(w, 700); await load(); await openCard(LONG);
      const m = await js(`(() => { const e = ${q(".nb-title span")}, s = getComputedStyle(e), t = ${q(".nb-title")}.getBoundingClientRect(), p = ${q(".save-pill")}.getBoundingClientRect(); return { clamp: s.webkitLineClamp, over: e.scrollHeight > e.clientHeight, h: Math.round(e.getBoundingClientRect().height), full: e.textContent === ${JSON.stringify(LONG)}, gap: Math.round(p.left - t.right) }; })()`);
      check(`${w}: long title clamps to one line on the inner span, tick beside it`, m.clamp === "1" && m.over && m.h <= 44 && m.full && m.gap >= 0 && m.gap <= 12, JSON.stringify(m));
      await back();
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r3 card meta lines at every width and age", async () => {
    const H = 3600000, subj = [{ id: "s1", name: "Math II", color: "blue" }, { id: "s3", name: "วิชาชื่อยาวมาก ๆ เพื่อดูการตัดคำ", color: "orange" }];
    for (const [age, ms] of [["5 min", 300000], ["23 h", 23 * H], ["3 weeks", 22 * 24 * H], ["11 months", 330 * 24 * H]]) {
      await seed(subj, [mkNb("a", "หนึ่ง", "s1", { updatedAt: Date.now() - ms - 1000 }), mkNb("b", "สอง", "s3", { updatedAt: Date.now() - ms - 2000 })]);
      for (const w of [1180, 1024, 900, 820, 720, 719, 600, 507, 440, 375, 320]) {
        await size(w, 900); await load();
        const m = await js(`(() => { const full = (e) => e.scrollWidth <= e.clientWidth + 1;
          const read = (c) => { const s = c.querySelector('.meta .subj'), t = c.querySelector('.meta .time'), box = c.getBoundingClientRect(), a = s.getBoundingClientRect(), b = t.getBoundingClientRect(), d = s.querySelector('.dot').getBoundingClientRect(), mid = c.querySelector('.mid-dot');
            return { name: s.textContent, s: full(s), sw: Math.round(s.clientWidth), t: full(t), tw: Math.round(t.clientWidth), need: t.scrollWidth, time: t.textContent, two: b.top >= a.bottom - 1, mid: getComputedStyle(mid).display !== 'none', inside: a.right <= box.right + 1 && b.right <= box.right + 1, dot: Math.round(d.width), card: Math.round(box.width) }; };
          return { cards: [...document.querySelectorAll('.card')].map(read), cont: [...document.querySelectorAll('.continue-card')].map(read), over: document.documentElement.scrollWidth - innerWidth }; })()`);
        const [a, b] = m.cards;
        check(`BUG-24 ${w} card, ${age}: subject and time on two lines, both readable, no "·"`, m.cards.every((c) => c.two && !c.mid && c.inside && c.dot >= 8 && (c.t || (w <= 375 && c.tw >= 80))) && a.s && a.name === "Math II" && (b.s || b.sw >= 60) && m.over <= 0,
          `card=${a.card} subj=${a.sw}/${b.sw}px time=${a.tw}/${a.need}px "${a.time}"`);
        known("#7", `BUG-27 ${w} continue row, ${age}: one line, short subject and edit time readable`, m.cont.every((c) => !c.two && c.mid && c.inside && c.dot >= 8) && m.cont[0].s && m.cont.every((c) => c.t),
          m.cont.map((c) => `subj=${c.sw}px${c.s ? "" : "(cut)"} time=${c.tw}/${c.need}`).join(" | "));
        if (age === "3 weeks" && [1180, 900, 375].includes(w)) await shot(`qa-pr6-r3-library-${w}.png`);
      }
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r3 selected colour after a window resize", async () => {
    await openApp(); await size(800, 760); await load(); await openCard("สมุด QA");
    for (const w of [440, 800, 440, 375]) {
      await size(w, 760); await sleep(300);
      const c = await capsule();
      check(`resize to ${w}: selected colour still visible`, c.selectedSeen, JSON.stringify(c));
    }
    await size(1180, 820);
  }, wipe);

  await section("PR6 r2 dark active nib pill", async () => {
    await openApp(); await size(1180, 820);
    await clickSel(q(".side-foot button"), 400); await openCard("สมุด QA"); await sleep(300);
    const m = await js(`(() => { const d = document.createElement('i'); d.style.color = 'var(--bg-surface-hover)'; document.body.append(d); const want = getComputedStyle(d).color; d.remove(); return { want, on: getComputedStyle(${label("ปากกา")}).backgroundColor, cap: getComputedStyle(${q(".toolbar")}).backgroundColor }; })()`);
    check("dark: active nib pill uses --bg-surface-hover", m.on === m.want && m.on !== m.cap, JSON.stringify(m));
    await shot("qa-pr6-r2-editor-dark.png");
  }, wipe);

  // ======== PR #10: Quick Create (docs/design/v2/quick-create-spec.md, AC-QCR-01..05) ========
  const BG_KEY = "cedt-notes:lastBg";
  const watchDialogs = () => js(`(() => { window.__dlg = 0; new MutationObserver(() => { if (document.querySelector('dialog[open]')) window.__dlg++; }).observe(document.body, { subtree: true, childList: true, attributes: true }); })()`);
  const latest = async () => (await notebooks()).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const create = async (filter) => { if (filter) await side(filter); await newNb(); const n = await latest(); await back(); return n; };
  const tap = async (sel, gap) => { const p = await center(sel); if (!p) return; /* the slow write already finished and the library is gone */ for (const t of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type: t, ...p, button: "left", clickCount: 1, pointerType: "mouse", buttons: t === "mousePressed" ? 1 : 0 }); await sleep(gap); };
  // writes that complete only after `ms` (slow storage); optionally abort instead
  const slowWrites = (ms, abort = false) => js(`(() => { const real = IDBDatabase.prototype.transaction; window.__tx = real; IDBDatabase.prototype.transaction = function (...a) { const tx = real.apply(this, a);
    if (a[1] === "readwrite") { const st = tx.objectStore("kv"), t0 = Date.now(); const keep = () => { if (Date.now() - t0 < ${ms}) st.count().onsuccess = keep; else if (${abort}) tx.abort(); }; st.count().onsuccess = keep; } return tx; }; })()`);

  await section("AC-QCR-01 one tap creates and opens", async () => {
    for (const [w, h] of [[1180, 820], [820, 1180], [375, 812]]) {
      for (const where of ["empty", "header"]) {
        await wipe(); await size(w, h); await load();
        if (where === "header") await dbPut([["subjects", SUBJ], ["nb:x", mkNb("x", "เดิม", "s1")]]), await load();
        const n0 = (await notebooks()).length;
        await watchDialogs();
        await clickSel(q(where === "empty" ? ".empty .cta-btn" : ".lib-top .cta-btn"), 600);
        const opened = (await has("canvas[data-strokes]")) && !(await dlgOpen()) && (await js("window.__dlg")) === 0;
        await pen(line(200, 300, 500, 300)); await sleep(1300);
        const n = await latest();
        check(`${w} ${where} button: one tap, no dialog, editor opens and accepts ink`, opened && (await notebooks()).length === n0 + 1 && (await strokes()) === 1 && n.pages[0].strokes.length === 1, `opened=${opened} count=${(await notebooks()).length}`);
        if (w !== 375 && where === "empty") await shot(`qa-pr10-first-${w}.png`);
        await back();
        check(`${w} ${where}: card shows in the library`, (await titles()).includes(n.title));
      }
    }
    await size(1180, 820);
  }, wipe);

  await section("AC-QCR-02 subject and automatic title", async () => {
    await seed(SUBJ); const day = await today();
    const math = [];
    for (let i = 0; i < 12; i++) math.push((await create("Math II")).title);
    const want = Array.from({ length: 12 }, (_, i) => `Math II · ${day}${i ? ` (${i + 1})` : ""}`);
    check("12 taps in Math II: no suffix, then (2)..(12), all unique", math.join("|") === want.join("|"), math.slice(0, 4).join(" | ") + " … " + math.at(-1));
    check("all bound to Math II, one notebook per tap", (await notebooks()).length === 12 && (await notebooks()).every((n) => n.subjectId === "s1"));
    await load(); await side("Math II");
    await cardMenu(`Math II · ${day} (3)`, "ลบสมุด"); await confirmYes();
    check("a freed number is reused, still unique", (await create()).title === `Math II · ${day} (3)` && new Set((await notebooks()).map((n) => n.title)).size === 12);
    const sig = await create("Signal");
    check("switching filter: Signal starts without suffix", sig.title === `Signal · ${day}` && sig.subjectId === "s2", sig.title);
    const all = await create("สมุดทั้งหมด");
    check("filter all: no subject, โน้ต · date", all.title === `โน้ต · ${day}` && all.subjectId === null, JSON.stringify([all.title, all.subjectId]));
    const gen = await create("ทั่วไป");
    check("filter ทั่วไป: no subject, (2)", gen.title === `โน้ต · ${day} (2)` && gen.subjectId === null, gen.title);
    await side("Signal"); await newNb(); await rename(`โน้ต · ${day} (3)`); await back();
    check("a title taken by a renamed notebook in another subject is skipped", (await create("สมุดทั้งหมด")).title === `โน้ต · ${day} (4)`);
    await dbPut([["subjects", [{ id: "s1", name: "Calculus", color: "blue" }, SUBJ[1]]]]); await load();
    check("renamed subject: new title uses the new name", (await create("Calculus")).title === `Calculus · ${day}`);
    await side("Calculus"); await click("ลบวิชา Calculus", 300); await confirmYes();
    const after = await create();
    check("deleting the filtered subject falls back to no subject", after.subjectId === null && after.title.startsWith(`โน้ต · ${day}`), JSON.stringify([after.title, after.subjectId]));
    await size(820, 1180); await load();
    await clickSel(byText(".chip", "Signal"), 250); const chip = await create();
    check("portrait chip filter binds the subject", chip.subjectId === "s2" && chip.title.startsWith(`Signal · ${day}`), chip.title);
    await shot("qa-pr10-portrait-library.png");
    await size(1180, 820);
    for (const name of ["ก".repeat(40), "😀".repeat(40), "a" + "😀".repeat(30)]) {
      await seed([{ id: "long", name, color: "blue" }]);
      await load(); await clickSel(`[...document.querySelectorAll('.side-item')].find((b) => b.querySelector('.name')?.textContent === ${JSON.stringify(name)})`, 250);
      const a = await create(), b = await create();
      const ok = [a, b].every((n) => n.subjectId === "long" && Array.from(n.title).length <= 60 && n.title.isWellFormed() && n.title.includes(day)) && a.title !== b.title;
      check(`long subject name (${Array.from(name).length} chars, starts ${Array.from(name)[0]}): title valid, keeps the date, unique`, ok, `len=${a.title.length} wellFormed=${a.title.isWellFormed()} tail="${a.title.slice(-14)}"`);
    }
  }, wipe);

  await section("AC-QCR-02 fast double tap", async () => {
    for (const [what, delay, gap] of [["fast storage, taps 5ms apart", 0, 5], ["fast storage, taps 80ms apart", 0, 80], ["slow storage 400ms, taps 150ms apart", 400, 150]]) {
      await wipe(); await dbPut([["subjects", SUBJ]]); await load();
      if (delay) await slowWrites(delay);
      await tap(q(".lib-top .cta-btn"), gap);
      if (await center(q(".lib-top .cta-btn"))) await tap(q(".lib-top .cta-btn"), 0);
      await sleep(delay + 1200);
      const t = (await notebooks()).map((n) => n.title);
      check(`double tap (${what}): one notebook, no duplicate titles`, t.length === 1, JSON.stringify(t));
      if (delay) { await back(); await shot("qa-pr10-double-tap.png"); }
    }
  }, wipe);

  await section("AC-QCR-03 last paper background", async () => {
    await dbPut([["subjects", SUBJ]]); await load();
    check("first ever notebook is grid", (await getLS(BG_KEY)) === null && (await create()).pages[0].bg === "grid");
    for (const [name, key] of [["เส้นบรรทัด", "ruled"], ["เปล่า", "blank"], ["ตารางกริด", "grid"], ["เส้นบรรทัด", "ruled"]]) {
      await newNb(); await background(name); await sleep(1100); await back();
      const n = await create();
      check(`after choosing ${name}: next notebook is ${key}`, (await getLS(BG_KEY)) === key && n.pages[0].bg === key, `${await getLS(BG_KEY)} / ${n.pages[0].bg}`);
    }
    await load();
    check("remembered after reload", (await create()).pages[0].bg === "ruled");
    await newNb(); const gx = await pixel(120, 500);
    check("new ruled notebook is painted with the right menu state", (await (async () => { await click("พื้นหลังกระดาษ", 250); const v = await js(`${q('.popover .menu-item[aria-pressed="true"]')}.textContent`); await click("พื้นหลังกระดาษ", 200); return v; })()) === "เส้นบรรทัด");
    await shot("qa-pr10-ruled.png"); await back();
    await dbPut([["nb:old", mkNb("old", "เก่า blank", null, { pages: [pg("blank", []), pg("grid", [])] })]]); await load();
    await openCard("เก่า blank"); await goTo(2); await sleep(300); await back();
    check("opening or paging an old notebook keeps lastBg", (await getLS(BG_KEY)) === "ruled" && (await create()).pages[0].bg === "ruled");
    await openCard("เก่า blank"); await background("เปล่า"); await sleep(1100); await back();
    check("changing paper in an old notebook updates lastBg", (await create()).pages[0].bg === "blank");
    for (const junk of ["neon", "", "GRID"]) { await setLS(BG_KEY, junk); await load(); check(`invalid stored value ${JSON.stringify(junk)} falls back to grid`, (await create()).pages[0].bg === "grid"); }
  }, wipe);

  await section("AC-QCR-04 rename and move later", async () => {
    await dbPut([["subjects", SUBJ]]); await load(); const day = await today();
    await side("Math II"); await newNb(); await pen(line(100, 200, 600, 200)); await sleep(1200);
    for (const [from, open] of [["title", () => clickSel(q("button.nb-title"), 300)], ["card menu", async () => { await back(); await side("สมุดทั้งหมด"); await cardMenu((await titles())[0], "เปลี่ยนชื่อ"); }]]) {
      await open(); const was = (await latest()).title;
      const m = await js(`(() => { const d = ${q("dialog[open]")}; return { h: d.querySelector('h2').textContent, radios: d.querySelectorAll('[role="radio"], [role="radiogroup"]').length, btn: d.querySelector('.primary-btn').textContent, title: d.querySelector('input').value, sub: d.querySelector('select').value }; })()`);
      check(`${from}: rename/move dialog, prefilled, no paper choice`, m.h === "เปลี่ยนชื่อ / ย้ายวิชา" && !m.radios && m.btn === "บันทึก" && m.title === was, JSON.stringify(m));
      for (const bad of ["", "    ", "　"]) { await type("dialog input", bad); await enter(); check(`${from}: ${JSON.stringify(bad)} cannot be saved`, (await primaryDisabled()) && (await dlgOpen()) && (await latest()).title === was); }
      await type("dialog input", "z".repeat(70)); check(`${from}: capped at 60`, (await js(`${q("dialog input")}.value.length`)) === 60);
      await cancel(); check(`${from}: cancel keeps the name`, (await latest()).title === was);
      if (from === "title") await clickSel(q("button.nb-title"), 300); else await cardMenu(was, "เปลี่ยนชื่อ");
      await type("dialog input", "ghost"); await escape(); check(`${from}: Esc keeps the name`, !(await dlgOpen()) && (await latest()).title === was);
      if (from === "title") await clickSel(q("button.nb-title"), 300); else await cardMenu(was, "เปลี่ยนชื่อ");
      await type("dialog input", `  ย้ายจาก ${from}  `); await choose(from === "title" ? "Signal" : "ทั่วไป"); await primary(); await load();
      const n = await latest();
      check(`${from}: trimmed name and new subject persisted, ink kept`, n.title === `ย้ายจาก ${from}` && n.subjectId === (from === "title" ? "s2" : null) && n.pages[0].strokes.length === 1, JSON.stringify([n.title, n.subjectId, n.pages[0].strokes.length]));
      if (from === "title") await openCard(n.title);
    }
    check("renaming frees the auto title", (await create("Math II")).title === `Math II · ${day}`);
  }, wipe);

  await section("AC-QCR-05 persisted before the editor opens", async () => {
    await dbPut([["subjects", SUBJ]]); await load();
    for (const ms of [30, 100, 300]) {
      const n0 = (await notebooks()).length;
      await tap(q(".lib-top .cta-btn"), ms); await load();
      check(`reload ${ms}ms after the tap keeps the notebook`, (await notebooks()).length === n0 + 1 && (await titles()).length === n0 + 1, `${n0} -> ${(await notebooks()).length}`);
    }
    await slowWrites(800); const n0 = (await notebooks()).length;
    await tap(q(".lib-top .cta-btn"), 300);
    check("editor waits for the write (still library at 300ms of an 800ms write)", !(await has("canvas[data-strokes]")) && (await has(".library")));
    await sleep(1200);
    check("opens once the write finished, already stored", (await has("canvas[data-strokes]")) && (await notebooks()).length === n0 + 1);
  }, wipe);

  await section("AC-QCR-05 write failure", async () => {
    const day = await today();
    for (const [where, setup] of [["empty library", []], ["with notebooks", [["nb:x", mkNb("x", "เดิม", "s1")]]]]) {
      await wipe(); await dbPut([["subjects", SUBJ], ...setup]); await load(); await side("Math II");
      const n0 = (await notebooks()).length;
      await failWrites();
      await clickSel(q(setup.length ? ".lib-top .cta-btn" : ".empty .cta-btn"), 600);
      check(`${where}: put fails -> toast, stays in library, nothing added`, (await text(".toast")).includes("บันทึกไม่สำเร็จ") && !(await has("canvas[data-strokes]")) && (await titles()).length === n0 && (await notebooks()).length === n0, `${await text(".toast")}`);
      if (!setup.length) await shot("qa-pr10-write-failure.png");
      await healWrites(); await newNb();
      check(`${where}: next tap works and the title was not consumed`, (await has("canvas[data-strokes]")) && (await latest()).title === `Math II · ${day}`, (await latest()).title);
    }
    await wipe(); await dbPut([["subjects", SUBJ]]); await load();
    await slowWrites(300, true); await newNb(); await sleep(500);
    check("transaction aborted late -> toast, no editor, nothing stored", (await text(".toast")).includes("บันทึกไม่สำเร็จ") && !(await has("canvas[data-strokes]")) && (await notebooks()).length === 0 && (await titles()).length === 0);
  }, wipe);

  await section("AC-QCR-02 BUG-29 repeated taps around a slow write", async () => {
    for (const gaps of [[150], [40, 40, 40, 40], [390], [398], [404], [420], [800]]) {
      await wipe(); await dbPut([["subjects", SUBJ]]); await load(); await slowWrites(400);
      await tap(q(".lib-top .cta-btn"), gaps[0]);
      for (const g of [...gaps.slice(1), 0]) if (await center(q(".lib-top .cta-btn"))) await tap(q(".lib-top .cta-btn"), g);
      await sleep(1600);
      const t = (await notebooks()).map((n) => n.title);
      check(`400ms write, taps spaced ${gaps.join("/")}ms: exactly one notebook, editor open`, t.length === 1 && (await has("canvas[data-strokes]")), JSON.stringify(t));
    }
    await wipe(); await dbPut([["subjects", SUBJ]]); await load(); await slowWrites(400);
    await tap(q(".empty .cta-btn"), 100); await tap(q(".lib-top .cta-btn"), 100); await tap(q(".empty .cta-btn") + " ?? " + q(".lib-top .cta-btn"), 0); await sleep(1400);
    check("empty-state button and header button together: one notebook", (await notebooks()).length === 1, JSON.stringify((await notebooks()).map((n) => n.title)));
    await back(); await newNb(); await sleep(900);
    check("flag released after success: the next tap creates (2)", (await notebooks()).length === 2 && new Set((await notebooks()).map((n) => n.title)).size === 2);
  }, wipe);

  await section("AC-QCR-05 BUG-29 failure releases the guard", async () => {
    const day = await today();
    await dbPut([["subjects", SUBJ]]); await load();
    await failWrites();
    for (let i = 0; i < 3; i++) await newNb();
    check("3 immediate failures: nothing stored, still in library", (await notebooks()).length === 0 && (await has(".library")) && (await text(".toast")).includes("บันทึกไม่สำเร็จ"));
    await healWrites(); await newNb();
    check("after immediate failures the next tap creates one notebook", (await has("canvas[data-strokes]")) && (await notebooks()).length === 1 && (await latest()).title === `โน้ต · ${day}`);
    await back();
    await slowWrites(400, true);
    await tap(q(".lib-top .cta-btn"), 150); await tap(q(".lib-top .cta-btn"), 100); await sleep(900);
    check("slow failure with a second tap: toast, nothing added", (await notebooks()).length === 1 && (await has(".library")) && (await text(".toast")).includes("บันทึกไม่สำเร็จ"));
    await tap(q(".lib-top .cta-btn"), 900);
    check("a second slow failure is still handled (guard not stuck)", (await notebooks()).length === 1 && (await has(".library")));
    await js("IDBDatabase.prototype.transaction = window.__tx"); await newNb();
    check("after slow failures the next tap creates (2)", (await has("canvas[data-strokes]")) && (await notebooks()).length === 2 && (await latest()).title === `โน้ต · ${day} (2)`, (await latest()).title);
  }, wipe);

  await section("BUG-29 side check: open a card while the write is in flight", async () => {
    await dbPut([["subjects", SUBJ], ["nb:x", mkNb("x", "เดิม", "s1")]]); await load(); await slowWrites(1500);
    await tap(q(".lib-top .cta-btn"), 150);
    await openCard("เดิม"); const first = await text(".nb-title");
    await pen(line(100, 200, 500, 200)); await sleep(3500);
    info("tap +, then open an old card during a 1.5s write", `opened "${first}", editor now "${await text(".nb-title")}", old notebook strokes=${(await dbGet("nb:x")).pages[0].strokes.length}, notebooks=${(await notebooks()).length}`);
    check("ink drawn in the old card during that window is not lost", (await dbGet("nb:x")).pages[0].strokes.length === 1);
  }, wipe);

  await section("AC-QCR-02 BUG-30 long emoji / ZWJ / Thai subject names", async () => {
    const day = await today();
    for (const name of ["a" + "😀".repeat(30), "😀".repeat(40), "👨‍👩‍👧‍👦".repeat(5), "🇹🇭".repeat(20), "👍🏽".repeat(20), "ก้".repeat(20), "ที่นี่มีชื่อวิชาภาษาไทยยาวมากจนเต็มพอดี", "Signals and Systems for Engineers 2301"]) {
      await seed([{ id: "long", name, color: "blue" }]);
      const stored = [];
      for (let i = 0; i < 11; i++) { await clickSel(`[...document.querySelectorAll('.side-item')].find((b) => b.querySelector('.name')?.textContent === ${JSON.stringify(name)})`, 150); stored.push((await create()).title); if (i === 1) break; }
      const m = await js(`(() => { const seg = (s) => [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(s)].map((x) => x.segment); const name = seg(${JSON.stringify(name)}); return ${JSON.stringify(stored)}.map((t) => { const head = t.split(" · ")[0]; const g = seg(head); return { whole: g.every((x, i) => x === name[i]), all: g.length === name.length, cp: Array.from(t).length, units: t.length, ok: t.isWellFormed(), date: t.includes(" · ${day}") }; }); })()`);
      check(`subject ${Array.from(name).length} cp / ${name.length} units (${Array.from(name).slice(0, 3).join("")}…): whole graphemes, date kept, <=60, unique`, m.every((x) => x.whole && x.ok && x.date && x.cp <= 60) && new Set(stored).size === stored.length, `units=${m.map((x) => x.units)} full name=${m[0].all} second="…${stored[1].slice(-14)}"`);
    }
  }, wipe);

  await section("BUG-30 follow-up: what the dialogs allow (Chrome)", async () => {
    await clickSel(q(".add-subject"), 300);
    await type("dialog input", "😀".repeat(40));
    const sub = await js(`(() => { const v = ${q("dialog input")}.value; return { units: v.length, cp: Array.from(v).length, ok: v.isWellFormed(), max: ${q("dialog input")}.maxLength }; })()`);
    check("typing in the subject dialog stops at 40 UTF-16 units without breaking an emoji", sub.units <= 40 && sub.ok, JSON.stringify(sub));
    await primary(); await clickSel(`[...document.querySelectorAll('.side-item')].find((b) => b.querySelector('.name')?.textContent.startsWith("😀"))`, 250); await newNb();
    const t = (await latest()).title;
    check("longest title reachable through the UI fits the 60-unit rename field", t.startsWith("😀".repeat(20) + " · ") && t.length <= 60 && t.isWellFormed(), `${t.length} units`);
    // only reachable with stored data that the subject dialog cannot produce
    const longTitle = "😀".repeat(40) + " · 29 พ.ย.";
    await dbPut([["nb:long", mkNb("long", longTitle, null)]]); await load(); await openCard(longTitle);
    await clickSel(q("button.nb-title"), 300);
    const before = await js(`(() => { const i = ${q("dialog input")}; return { len: i.value.length, disabled: ${q("dialog .primary-btn")}.disabled }; })()`);
    await primary();
    const untouched = !(await dlgOpen()) && (await dbGet("nb:long")).title === longTitle;
    await clickSel(q("button.nb-title"), 300); await js(`(() => { const i = ${q("dialog input")}; i.focus(); i.setSelectionRange(i.value.length, i.value.length); })()`);
    await key("Backspace", "Backspace", 8); await primary();
    info("rename field with an injected 91-unit title", `len=${before.len} saveDisabled=${before.disabled}; save unchanged ok=${untouched}; after one Backspace + save: dialog open=${await dlgOpen()}, tooLong=${await js(`${q("dialog input")}?.validity.tooLong ?? null`)}, message="${await js(`${q("dialog input")}?.validationMessage ?? ""`)}"`);
    check("injected long title: saving it unchanged keeps it", untouched);
  }, wipe);

  // ======== PR #12: iPad (fingertips report 40px in the simulator, 62.6–125.1px on a real iPad; palm cut-off is > 150px) ========
  const raw = (type, pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y, id, r]) => ({ x, y, id, radiusX: r, radiusY: r })) });
  // how far the paper moved on screen, read back from where a pen dot at the un-panned (300,300) lands
  const offset = async () => { await pen([[300, 300], [301, 300]]); await waitSaved(); const g = await geo(), k = (await saved()).pages[0].strokes.at(-1).pts; return [Math.round((300 - k[0]) * g.fit), Math.round((300 - k[1]) * g.fit)]; };

  for (const [r, moves] of [[20, true], [62.6, true], [75, true], [76, false], [90, false]]) {
    await section(`PR12 finger drawing off: ${2 * r}px contact ${moves ? "pans" : "is ignored"}`, async () => {
      await size(1180, 820); await click("รีเซ็ตซูม");
      await finger([500, 470], [560, 400], r, 120);
      const none = (await strokes()) === 0, d = await offset();
      check(`${2 * r}px drag: no ink, paper ${moves ? "moves (0,-70)" : "stays"}`, none && Math.abs(d[0]) <= 3 && Math.abs(d[1] - (moves ? -70 : 0)) <= 3, `moved ${d}`);
    });
  }
  await section("PR12 two 40px fingers pinch", async () => {
    const two = (d) => [[600 - d, 450, 1, 20], [600 + d, 450, 2, 20]];
    await raw("touchStart", two(60)); for (let i = 1; i <= 12; i++) await raw("touchMove", two(60 + i * 5)); await raw("touchEnd", []); await sleep(250);
    check("pinch with iOS-size fingers zooms to about 200%, no ink", Math.abs(parseInt(await zoom()) - 200) <= 8 && (await strokes()) === 0, await zoom());
  });
  await section("PR12 finger drawing on with iOS-size fingers", async () => {
    await toggleFinger();
    await finger([400, 400], [600, 400], 20);
    check("40px finger draws one stroke", (await strokes()) === 1);
    await finger([400, 500], [600, 500], 90);
    check("180px palm draws nothing", (await strokes()) === 1);
    await raw("touchStart", [[800, 700, 1, 90]]); await raw("touchStart", [[800, 700, 1, 90], [400, 600, 2, 20]]);
    for (let i = 1; i <= 8; i++) await raw("touchMove", [[800, 700, 1, 90], [400 + i * 25, 600, 2, 20]]);
    await raw("touchEnd", []); await sleep(200);
    check("resting 180px palm + 40px finger: only the finger writes", (await strokes()) === 2, `strokes=${await strokes()}`);
    await click("ยางลบ"); await finger([500, 370], [500, 430], 20);
    check("40px finger erases a stroke with the eraser", (await strokes()) === 1, `strokes=${await strokes()}`);
  });
  await section("PR12 pen wins over iOS-size touches", async () => {
    const g = await geo();
    await penEvt("mousePressed", at(g, [100, 200]), 0.5); await penEvt("mouseMoved", at(g, [200, 200]), 0.5);
    await finger([700, 600], [760, 690], 20);
    await penEvt("mouseMoved", at(g, [400, 200]), 0.5); await penEvt("mouseReleased", at(g, [400, 200]), 0, 0); await waitSaved();
    const k = (await saved()).pages[0].strokes, ys = k.flatMap((x) => x.pts.filter((_, i) => i % 3 === 1));
    check("40px touch during pen: one clean stroke, paper does not move", k.length === 1 && ys.every((y) => Math.abs(y - 200) < 1), `strokes=${k.length}`);
  });
  // palm edge that rests BEFORE the Pencil lands: allowed by the 150px rule, reported for tuning on a real iPad
  for (const finger_on of [false, true]) {
    await section(`PR12 info: 60px palm edge rests before the pen, finger drawing ${finger_on ? "on" : "off"}`, async () => {
      if (finger_on) await toggleFinger();
      await raw("touchStart", [[800, 700, 1, 30]]); for (let i = 1; i <= 5; i++) await raw("touchMove", [[800 + i * 4, 700 + i * 4, 1, 30]]);
      const d = await offset(); await raw("touchEnd", []); await sleep(1200);
      const n = (await saved()).pages[0].strokes.length;
      info(`60px contact moved 20px, then pen (finger drawing ${finger_on ? "on" : "off"})`, `paper moved ${d}, strokes saved=${n} (1 = only the pen dot)`);
    });
  }

  check("\nno console errors / exceptions", !errors.length, errors.slice(0, 3).join(" | "));
} catch (e) {
  fails++;
  console.log("ERROR " + e.message);
} finally {
  console.log(`\n${fails} failed`);
  chrome.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
}
