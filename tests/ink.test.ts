// Run: npm test  (Node 24 runs TypeScript directly)
import assert from "node:assert/strict";
import { addPoint, autoTitle, checkSubjects, parseBg, commit, eraseAlong, hits, onPaper, newNotebook, parseNotebook, penWidth, redo, undo, validName, type History, type Stroke } from "../src/ink.ts";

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
undo(page, h);
undo(page, h);
assert.equal(page.strokes.length, 1);
redo(page, h);
assert.equal(page.strokes.length, 2);
commit(page, h, [...page.strokes, line(400)]);
assert.equal(h.redo.length, 0);
commit(page, h, page.strokes.filter((s) => !hits(s, 200, 100, 12)));
assert.equal(page.strokes.length, 2);
undo(page, h);
assert.equal(page.strokes.length, 3);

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

console.log("ink tests passed");
