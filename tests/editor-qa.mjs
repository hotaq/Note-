// QA acceptance run for the Editor (spec.md §5: AC-EDT, AC-GES, AC-SAV) in headless Chrome over CDP.
// Usage: npm run dev (port 1420), then: node tests/editor-qa.mjs docs/screenshots
// Exit code 1 when any check fails.
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OUT = process.argv[2] ?? ".";
const APP = "http://localhost:1420/";
const PORT = 9334;
const KEY = "cedt-notes:v1:sample";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), "cdp-qa-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--hide-scrollbars", "about:blank",
], { stdio: "ignore" });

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
// paper -> screen, mirrors fitView() at zoom 100% without pan
const geo = () => js(`(() => { const r = document.querySelector('canvas').getBoundingClientRect();
  const land = r.width >= 900, top = land ? 82 : 16;
  const fit = land ? Math.min(r.width * 0.88 / 794, (r.height - top - 16) / 1123) : (r.width - 32) / 794;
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
const finger = async (from, to, radius = 5) => {
  await touch("touchStart", [from], radius);
  for (const p of line(...from, ...to, 10).slice(1)) await touch("touchMove", [p], radius);
  await touch("touchEnd", []);
  await sleep(150);
};

// ---- state ----
const strokes = async () => (await sleep(80), js("Number(document.querySelector('canvas').dataset.strokes)"));
const saved = () => js(`JSON.parse(localStorage.getItem('${KEY}'))`);
const pill = () => js("document.querySelector('.save-pill').textContent");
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
const reload = async () => { await send("Page.navigate", { url: APP }); await sleep(1100); };
// A new tab per section: headless Chrome stops delivering synthetic touches in a tab after the pinch sequence
const openTab = async () => {
  const old = tab;
  for (let i = 0; i < 40; i++) {
    try { tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json(); break; } catch { await sleep(250); }
  }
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
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await size(1180, 820);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
};
const fresh = async () => {
  await openTab();
  await send("Storage.clearDataForOrigin", { origin: "http://localhost:1420", storageTypes: "local_storage" });
  await reload();
};
const background = async (name) => { await click("พื้นหลังกระดาษ"); await clickSel(byText(".menu-item", name)); };
const toggleFinger = async () => { await click("เมนูเพิ่มเติม"); await clickSel(byText(".menu-item", "วาดด้วยนิ้ว")); await click("เมนูเพิ่มเติม"); };
const pickSize = async (tool, px) => { await click(`ขนาด ${await js(`document.querySelector('[aria-label^="ขนาด "]').getAttribute('aria-label').slice(5, -2)`)}px`); await click(`${px}px`); };
const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
const section = async (name, fn) => { console.log(`\n== ${name}`); try { await fresh(); await fn(); } catch (e) { check(`${name} ran`, false, e.message.split("\n")[0]); } };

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
    await click("หน้าก่อนหน้า");
    check("< returns to page 1 with strokes", (await strokes()) === 2);
    await click("หน้าถัดไป"); await click("รายการหน้า 2/2", 400); await click("ไปหน้า 1");
    check("drawer thumbnail switches to page 1", (await strokes()) === 2);
    await shot("qa-pr1-drawer.png");
    await click("ลบหน้า 1"); await clickSel("document.querySelector('.secondary-btn')");
    check("delete page: cancel keeps both", (await js("document.querySelectorAll('.page-list li').length")) === 2);
    await click("ลบหน้า 1"); await clickSel("document.querySelector('.destructive-btn')");
    check("delete disabled at 1 page", await disabled("ลบหน้า 1"));
  });

  await section("AC-GES-01 palm rejection", async () => {
    const g = await geo();
    await finger([500, 500], [600, 600]);
    check("one finger adds no stroke", (await strokes()) === 0);
    await finger([500, 500], [600, 600], 30);
    check("palm-size contact adds no stroke", (await strokes()) === 0);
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
    const g = await geo();
    await finger([500, 400], [560, 470]);
    await pen([[300, 300], [301, 300]]); // uses the un-panned mapping, so stored coords reveal the offset
    await waitSaved();
    const [x, y] = (await saved()).pages[0].strokes[0].pts;
    const dx = (300 - x) * g.fit, dy = (300 - y) * g.fit;
    check("paper follows finger by (60,70)px", Math.abs(dx - 60) < 3 && Math.abs(dy - 70) < 3, `(${dx.toFixed(1)}, ${dy.toFixed(1)})`);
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
    await send("Page.navigate", { url: "about:blank" }); await sleep(300); await reload();
    check("pages, background, strokes, current page identical after reopen", JSON.stringify(await saved()) === JSON.stringify(before) && (await strokes()) === 1 && before.pages.length === 2 && before.current === 1);
  });

  await section("AC-SAV-02 flush", async () => {
    await pen(line(100, 200, 600, 200));
    check("still unsaved right after pen up", (await saved()) === null);
    await clickSel(byText(".ghost-btn", "ไลบรารี"), 30);
    check("back flushes immediately", (await saved())?.pages[0].strokes.length === 1);
    await pen(line(100, 300, 600, 300));
    await reload();
    check("reload inside debounce keeps last stroke", (await strokes()) === 2);
  });

  await section("save failure and corrupt data", async () => {
    await js("window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('quota test', 'QuotaExceededError') }");
    await pen(line(100, 200, 600, 200)); await sleep(1100);
    check("failed save shows error pill", (await pill()).startsWith("บันทึกไม่สำเร็จ"));
    await clickSel("document.querySelector('.save-pill')");
    const visible = await js("document.body.innerText.includes('quota test')");
    check("BUG-5 tapping error pill shows the reason (spec 4.5)", visible, "reason is only in the title attribute");
    await shot("qa-pr1-save-error.png");
    await js("Storage.prototype.setItem = window.__set");
    await clickSel("document.querySelector('.save-pill')");
    check("tap retries and saves", (await pill()) === "บันทึกแล้ว" && (await saved()).pages[0].strokes.length === 1);
    await js(`localStorage.setItem('${KEY}', '{broken')`);
    await reload();
    check("corrupt data backed up, app still opens", (await js("Object.keys(localStorage).some(k => k.includes(':corrupt:') && localStorage.getItem(k) === '{broken')")) && (await strokes()) === 0);
  });

  const tapMidStroke = async (g, button) => {
    const n = await center(label(button));
    await touch("touchStart", [[n.x, n.y]]); await touch("touchEnd", []); await sleep(200);
  };
  await section("page change while pen is down", async () => {
    await click("เพิ่มหน้าใหม่"); await click("หน้าก่อนหน้า");
    const g = await geo();
    await penEvt("mousePressed", at(g, [100, 200]), 0.5);
    await penEvt("mouseMoved", at(g, [300, 200]), 0.5);
    await tapMidStroke(g, "หน้าถัดไป");
    await penEvt("mouseMoved", at(g, [400, 200]), 0.5);
    await penEvt("mouseReleased", at(g, [400, 200]), 0, 0);
    await sleep(1100);
    const nb = await saved(), per = nb.pages.map((p) => p.strokes.length).join();
    await shot("qa-pr1-bug2-stroke-on-page2.png");
    check("BUG-2a stroke stays on the page where it started", per === "1,0", `now on page ${nb.current + 1}, strokes per page=${per}`);
  });
  await section("page change during eraser drag", async () => {
    await pen(line(100, 200, 600, 200)); await pen(line(100, 300, 600, 300));
    await click("เพิ่มหน้าใหม่"); await click("หน้าก่อนหน้า"); await click("ยางลบ");
    const g = await geo();
    await penEvt("mousePressed", at(g, [700, 800]), 0.5); // empty area
    await tapMidStroke(g, "หน้าถัดไป");
    await penEvt("mouseReleased", at(g, [700, 800]), 0, 0); await sleep(150);
    const before = await strokes();
    if (!(await disabled("ย้อนกลับ (Undo)"))) await click("ย้อนกลับ (Undo)");
    const after = await strokes();
    await shot("qa-pr1-bug2-page1-copied-to-page2.png");
    check("BUG-2b undo on page 2 never brings in page 1 strokes", after === 0, `page 2: ${before} stroke(s), after undo ${after}`);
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
    await js(`localStorage.setItem('${KEY}', ${JSON.stringify(JSON.stringify(nb))})`);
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
    await js(`localStorage.setItem('${KEY}', ${JSON.stringify(JSON.stringify(nb))})`);
    await reload();
    const bytes = await js(`localStorage.getItem('${KEY}').length`);
    await js("window.__f = []; let t = performance.now(); (function f(n) { window.__f.push(n - t); t = n; requestAnimationFrame(f); })(t)");
    await pen(line(100, 200, 600, 900, 120));
    const f = await js("window.__f.slice(2).sort((a,b)=>a-b)");
    info("1000 strokes x 60 points", `stored ${(bytes / 1e6).toFixed(2)}M chars, frame median ${f[f.length >> 1]?.toFixed(1)}ms, worst ${f.at(-1)?.toFixed(1)}ms (headless Mac, not iPad)`);
  });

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
