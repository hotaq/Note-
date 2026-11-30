// Run: npm test  (Node 24 runs TypeScript directly)
import assert from "node:assert/strict";
import { addPoint, autoTitle, checkSubjects, clampView, docHeight, dropPage, layout, pageAt, parseBg, commit, eraseAlong, hits, isPdfHead, onPaper, newNotebook, pageSize, parseNotebook, pdfPageSize, pdfTitle, penWidth, PDF_ERR, redo, undo, validName, type History, type Stroke } from "../src/ink.ts";

// AC-EDT-01: pressure changes width clearly
assert.ok(penWidth(4, 0.9) > penWidth(4, 0.2) * 1.8);

// AC-EDT-03: eraser hits only touched strokes
const line = (y: number): Stroke => {
  const s: Stroke = { tool: "pen", color: "primary", size: 2.5, pts: [] };
  addPoint(s, 100, y, 0.5);
  addPoint(s, 300, y, 0.5);
  return s;
};
assert.ok(hits(line(100), 200, 105, 12));
assert.ok(!hits(line(100), 200, 140, 12));

// BUG-4: one fast eraser move across a stroke still erases it; untouched strokes survive (same array when nothing hit)
const three = [line(200), line(350), line(500)];
assert.deepEqual(eraseAlong(three, 200, 120, 200, 280, 12), [three[1], three[2]]);
assert.equal(eraseAlong(three, 200, 600, 200, 700, 12), three);

// BUG-3: points are clamped to the A4 page
const off: Stroke = { tool: "pen", color: "primary", size: 2.5, pts: [] };
addPoint(off, -100, 2000, 0.5);
assert.deepEqual(off.pts.slice(0, 2), [0, 1123]);
assert.ok(onPaper(0, 0) && onPaper(794, 1123) && !onPaper(-1, 10) && !onPaper(10, 1124));

// AC-EDT-04: draw 3, undo 2 → 1, redo 1 → 2, new stroke clears redo, erase can be undone
const page = newNotebook("a", "A", null).pages[0];
const h: History = { undo: [], redo: [] };
for (const y of [100, 200, 300]) commit(page, h, [...page.strokes, line(y)]);
undo(h);
assert.equal(undo(h), page);
assert.equal(page.strokes.length, 1);
redo(h);
assert.equal(page.strokes.length, 2);
commit(page, h, [...page.strokes, line(400)]);
assert.equal(h.redo.length, 0);
commit(page, h, page.strokes.filter((s) => !hits(s, 200, 100, 12)));
assert.equal(page.strokes.length, 2);
undo(h);
assert.equal(page.strokes.length, 3);
// AC-SCR-11: one history for the notebook: undo goes back to the latest stroke on whichever page it was
const p2 = newNotebook("b", "B", null).pages[0];
commit(p2, h, [line(50)]);
assert.equal(undo(h), p2);
assert.equal(p2.strokes.length, 0);
assert.equal(redo(h), p2);
dropPage(h, p2); // deleting a page drops its entries
assert.ok(h.undo.every(([q]) => q === page) && undo(h) === page && redo(h) === page);
assert.equal(undo({ undo: [], redo: [] }), null);

// continuous scroll layout (§1): A4 = 1123 high, a 1123×632 slide scaled to the 794 column, GAP 24
const L = layout([{ bg: "grid", strokes: [] }, { bg: "grid", strokes: [], w: 1123, h: 632 }, { bg: "grid", strokes: [] }]);
assert.deepEqual(L.map((s) => [Math.round(s.k * 1000) / 1000, Math.round(s.top), Math.round(s.h)]), [[1, 0, 1123], [0.707, 1147, 447], [1, 1618, 1123]]);
assert.equal(Math.round(docHeight(L)), 2741);
assert.deepEqual([pageAt(L, -50), pageAt(L, 500), pageAt(L, 1130), pageAt(L, 1140), pageAt(L, 1600), pageAt(L, 1610), pageAt(L, 9999)], [0, 0, 0, 1, 1, 2, 2]);
// clamp (§1.1, AC-SCR-04): first page top ≤ 16px, last page bottom ≥ view − 16px, centred column, short docs top-aligned
const v = { w: 820, h: 1000, ox: 99, oy: 300 };
clampView(v, 0.5, 2741);
assert.deepEqual([v.ox, v.oy], [(820 - 397) / 2, 16]);
v.oy = -5000; clampView(v, 1, 2741);
assert.equal(v.oy, 1000 - 16 - 2741);
v.ox = 50; clampView(v, 2, 2741); // zoomed: the column is wider than the view, no gap at its sides
assert.equal(v.ox, 0);
v.ox = -9999; clampView(v, 2, 2741);
assert.equal(v.ox, 820 - 1588);
v.oy = -300; clampView(v, 0.1, 2741);
assert.equal(v.oy, 16);

// Saved data round-trips; junk is rejected instead of crashing
const nb = newNotebook("n1", "Week 05", "s1", "ruled");
nb.pages[0].strokes.push(line(50));
assert.deepEqual(parseNotebook(JSON.stringify(nb)), nb);
for (const junk of [null, "", "{", "[]", '{"v":1,"pages":[]}', '{"v":1,"pages":[{"bg":"x","strokes":[]}]}'])
  assert.equal(parseNotebook(junk), null);
assert.equal(parseNotebook(JSON.stringify({ ...nb, current: 99 }))?.current, 0);

// Legacy save (PR #1 format, no id/subjectId/updatedAt) is still readable for migration
const legacy = parseNotebook(JSON.stringify({ v: 1, title: "สมุดตัวอย่าง", subject: "Math II", current: 0, pages: nb.pages }));
assert.equal(legacy?.id, "sample");
assert.equal(legacy?.subjectId, null);
assert.equal(legacy?.updatedAt, 0);
assert.equal(legacy?.pages[0].strokes.length, 1);

// AC-LIB-02: names must not be blank; length limits
assert.ok(!validName("", 40) && !validName("   ", 40) && validName(" Math II ", 40));
assert.ok(validName("x".repeat(60), 60) && !validName("x".repeat(61), 60));
assert.ok(validName("x".repeat(59) + "😀", 60)); // an emoji counts as one character
assert.deepEqual(checkSubjects([{ id: "s1", name: "Math II", color: "blue" }, { id: "s2", name: " ", color: "blue" }, { id: "s3", name: "X", color: "neon" }, null]).map((s) => s.id), ["s1"]);
assert.deepEqual(checkSubjects("junk"), []);

// AC-QCR-02: auto title per subject/date, (2), (3) when taken; AC-QCR-03: lastBg validation
const d = new Date(2026, 10, 29);
const day = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(d);
assert.equal(autoTitle("Math II", [], d), `Math II · ${day}`);
assert.equal(autoTitle(null, [], d), `โน้ต · ${day}`);
assert.equal(autoTitle("Math II", [`Math II · ${day}`], d), `Math II · ${day} (2)`);
assert.equal(autoTitle("Math II", [`Math II · ${day}`, `Math II · ${day} (2)`], d), `Math II · ${day} (3)`);
assert.ok(validName(autoTitle("x".repeat(40), [], d), 60));
// BUG-30: long emoji subject names are shortened by whole graphemes; the date always stays; no broken characters
for (const subj of ["a" + "😀".repeat(30), "😀".repeat(40), "👨‍👩‍👧‍👦".repeat(12), "ก".repeat(40)]) {
  const t = autoTitle(subj, [], d);
  assert.ok(t.endsWith(` · ${day}`), t);
  assert.ok(!/[\uD800-\uDFFF]/u.test(t.replace(/[\u{10000}-\u{10FFFF}]/gu, "")), `lone surrogate in ${t}`);
  assert.ok(validName(autoTitle(subj, [t, ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `${t} (${n})`)], d), 60));
  assert.ok(subj.startsWith(t.slice(0, -` · ${day}`.length)), t); // prefix of the subject, cut between graphemes
}
assert.deepEqual(["grid", "ruled", "blank", "grid", "grid"], ["grid", "ruled", "blank", "neon", null].map((v) => parseBg(v)));

// ---- PDF import ----
// AC-PDF-IMP-03: page size from the PDF (pt), long edge 1123, clamped to 200..1123
assert.deepEqual(pdfPageSize(595.28, 841.89), [794, 1123]); // A4 portrait
assert.deepEqual(pdfPageSize(841.89, 595.28), [1123, 794]); // A4 landscape
assert.deepEqual(pdfPageSize(960, 540), [1123, 632]); // 16:9
assert.deepEqual(pdfPageSize(720, 540), [1123, 842]); // 4:3
assert.deepEqual(pdfPageSize(2000, 10), [1123, 200]); // a strip never becomes 0 px tall
assert.deepEqual(pageSize(newNotebook("x", "x", null).pages[0]), [794, 1123]); // old pages: A4
// ink reaches every edge of a landscape page and stays on it
const wide: [number, number] = [1123, 632];
assert.ok(onPaper(1120, 630, wide) && !onPaper(1120, 640, wide) && !onPaper(800, 1000, wide));
const edge: Stroke = { tool: "pen", color: "primary", size: 2.5, pts: [] };
addPoint(edge, 2000, 2000, 0.5, wide);
assert.deepEqual(edge.pts.slice(0, 2), [1123, 632]);

// AC-PDF-IMP-02: title from the file name, (2) when taken; §4.1 fallback and grapheme-safe cut
assert.equal(pdfTitle("Week05_Fourier.pdf", [], d), "Week05 Fourier");
assert.equal(pdfTitle("Week05_Fourier.PDF", ["Week05 Fourier"], d), "Week05 Fourier (2)");
assert.equal(pdfTitle("  สรุป__บทที่ 3   ก่อนสอบ .pdf", [], d), "สรุป บทที่ 3 ก่อนสอบ");
assert.equal(pdfTitle(".pdf", [], d), `เอกสาร PDF · ${day}`);
for (const f of ["😀".repeat(70) + ".pdf", "👨‍👩‍👧‍👦".repeat(20) + ".pdf", "ที่".repeat(40) + ".pdf"]) {
  const t = pdfTitle(f, [], d);
  assert.ok(validName(pdfTitle(f, [t, ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `${t} (${n})`)], d), 60), t);
  assert.ok(f.startsWith(t), t); // cut between graphemes only
}

// AC-PDF-IMP-08: header check, error texts
const enc = (s: string) => new TextEncoder().encode(s);
assert.ok(isPdfHead(enc("%PDF-1.7\n...")) && isPdfHead(enc("\n\n junk %PDF-1.4")));
assert.ok(!isPdfHead(enc("hello, this is a text file")) && !isPdfHead(enc(" ".repeat(1100) + "%PDF-1.4")));
assert.equal(PDF_ERR.big(60 * 1048576), "ไฟล์มีขนาด 60.0 MB เกินขนาดสูงสุดที่รองรับ (50 MB)");
assert.ok(!PDF_ERR.engine.includes("เสียหาย")); // BUG-34: a missing PDF engine is not a damaged file
assert.equal(PDF_ERR.pages(151), "ไฟล์นี้มี 151 หน้า เกินจำนวนสูงสุดที่รองรับ (150 หน้าต่อเล่ม) แนะนำให้แบ่งไฟล์ก่อนนำเข้า");

// PDF pages round-trip; bad sizes / refs are rejected (§4.2)
const pdfNb = newNotebook("p", "Slides", null);
pdfNb.pages = [{ bg: "blank", strokes: [line(50)], w: 1123, h: 632, pdf: { docId: "d1", pageIndex: 0 } }, { bg: "grid", strokes: [] }];
assert.deepEqual(parseNotebook(JSON.stringify(pdfNb)), pdfNb);
for (const bad of [{ w: 0 }, { h: 5000 }, { w: "794" }, { pdf: { docId: "", pageIndex: 0 } }, { pdf: { docId: "d1", pageIndex: -1 } }, { pdf: { docId: "d1", pageIndex: 1.5 } }, { pdf: null }])
  assert.equal(parseNotebook(JSON.stringify({ ...pdfNb, pages: [{ ...pdfNb.pages[0], ...bad }] })), null, JSON.stringify(bad));

console.log("ink tests passed");
