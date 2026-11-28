// Run: npm test  (Node 24 runs TypeScript directly)
import assert from "node:assert/strict";
import { addPoint, commit, eraseAlong, hits, onPaper, newNotebook, parseNotebook, penWidth, redo, undo, type History, type Stroke } from "../src/ink.ts";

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
const page = newNotebook().pages[0];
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
const nb = newNotebook();
nb.pages[0].strokes.push(line(50));
assert.deepEqual(parseNotebook(JSON.stringify(nb)), nb);
for (const junk of [null, "", "{", "[]", '{"v":1,"pages":[]}', '{"v":1,"pages":[{"bg":"x","strokes":[]}]}'])
  assert.equal(parseNotebook(junk), null);
assert.equal(parseNotebook(JSON.stringify({ ...nb, current: 99 }))?.current, 0);

console.log("ink tests passed");
