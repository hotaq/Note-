// Pure notebook/ink logic (no DOM) — checked by tests/ink.test.ts
export type Tool = "pen" | "hl" | "eraser";
export type Bg = "blank" | "ruled" | "grid";
// pts is flat [x, y, pressure, x, y, pressure, ...] in A4 paper units — compact to store
export type Stroke = { tool: "pen" | "hl"; color: string; size: number; pts: number[] };
export type Page = { bg: Bg; strokes: Stroke[] };
// subjectId null (or a deleted subject) = "ทั่วไป"
export type Notebook = { v: 1; id: string; title: string; subjectId: string | null; updatedAt: number; current: number; pages: Page[] };
export type Subject = { id: string; name: string; color: string };
export type History = { undo: Stroke[][]; redo: Stroke[][] };

export const PAGE_W = 794;
export const PAGE_H = 1123;
export const HL_ALPHA = 0.32;
export const PEN_COLORS = ["primary", "blue", "red", "green", "purple"];
export const HL_COLORS = ["yellow", "green", "pink", "cyan"];
export const SIZES: Record<Tool, number[]> = { pen: [1.5, 2.5, 4, 6], hl: [12, 18, 26], eraser: [12, 24, 40] };
export const SUBJECT_COLORS = ["blue", "orange", "pink", "green", "purple", "slate"];
const BGS: Bg[] = ["blank", "ruled", "grid"];

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const penWidth = (base: number, p: number) => base * (0.45 + 0.95 * clamp(p, 0.05, 1));

export const newPage = (bg: Bg): Page => ({ bg, strokes: [] });
export const newNotebook = (id: string, title: string, subjectId: string | null, bg: Bg = "grid"): Notebook =>
  ({ v: 1, id, title, subjectId, updatedAt: Date.now(), current: 0, pages: [newPage(bg)] });

// Quick Create: "<วิชา> · <วัน เดือน>", " (2)", " (3)"... when the title is already in the library
export function autoTitle(subjectName: string | null, existing: string[], date = new Date()) {
  const suffix = ` · ${new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(date)}`;
  // Only the subject part is shortened, by whole graphemes (emoji stay intact), so the date is always kept;
  // budget in code points (what validName counts) leaves room for " (99)" within 60
  let name = "", budget = 60 - 5 - Array.from(suffix).length;
  for (const { segment } of new Intl.Segmenter("th", { granularity: "grapheme" }).segment(subjectName ?? "โน้ต")) {
    if ((budget -= Array.from(segment).length) < 0) break;
    name += segment;
  }
  const base = name + suffix;
  const taken = new Set(existing);
  let title = base;
  for (let n = 2; taken.has(title); n++) title = `${base} (${n})`;
  return title;
}
// Last paper background chosen in the editor (localStorage value, validated)
export const LAST_BG_KEY = "cedt-notes:lastBg";
export const parseBg = (v: string | null): Bg => (BGS.includes(v as Bg) ? (v as Bg) : "grid");

// Names are required, trimmed, 1..max characters (subject 40, notebook 60); counted by code point so an emoji is 1
export const validName = (s: string, max: number) => {
  const n = Array.from(s.trim()).length;
  return n >= 1 && n <= max;
};

export const onPaper = (x: number, y: number) => x >= 0 && y >= 0 && x <= PAGE_W && y <= PAGE_H;

// Points are clamped to the page so ink never leaves the A4 sheet (PDF export)
export function addPoint(s: Stroke, x: number, y: number, p: number) {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  s.pts.push(r1(clamp(x, 0, PAGE_W)), r1(clamp(y, 0, PAGE_H)), Math.round(p * 100) / 100);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// Does an eraser circle (x, y, r) touch this stroke?
export function hits(s: Stroke, x: number, y: number, r: number) {
  const p = s.pts, reach = r + (s.tool === "pen" ? penWidth(s.size, 1) : s.size) / 2;
  if (p.length === 3) return Math.hypot(p[0] - x, p[1] - y) <= reach;
  for (let i = 3; i < p.length; i += 3) if (segDist(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= reach) return true;
  return false;
}

// Strokes left after the eraser moves from (x0, y0) to (x1, y1); sampled every r/2 so fast moves don't skip strokes
export function eraseAlong(strokes: Stroke[], x0: number, y0: number, x1: number, y1: number, r: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (r / 2)));
  const hit = (s: Stroke) => {
    for (let i = 0; i <= steps; i++) if (hits(s, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, r)) return true;
    return false;
  };
  return strokes.some(hit) ? strokes.filter((s) => !hit(s)) : strokes;
}

// Undo history keeps snapshots of page.strokes; snapshots share stroke objects so they are cheap.
export function commit(page: Page, h: History, next: Stroke[]) {
  h.undo.push(page.strokes);
  h.redo = [];
  page.strokes = next;
}
export function undo(page: Page, h: History) {
  const prev = h.undo.pop();
  if (!prev) return false;
  h.redo.push(page.strokes);
  page.strokes = prev;
  return true;
}
export function redo(page: Page, h: History) {
  const next = h.redo.pop();
  if (!next) return false;
  h.undo.push(page.strokes);
  page.strokes = next;
  return true;
}

// Validate saved data (storage is outside our control); null = unreadable.
// Older saves without id/subjectId/updatedAt get defaults so they can be migrated.
export function checkNotebook(nb: any): Notebook | null {
  if (nb?.v !== 1 || !Array.isArray(nb.pages) || !nb.pages.length) return null;
  const ok = nb.pages.every(
    (p: Page) => BGS.includes(p?.bg) && Array.isArray(p.strokes) &&
      p.strokes.every((s) => (s?.tool === "pen" || s?.tool === "hl") && Array.isArray(s.pts) && s.pts.length >= 3),
  );
  if (!ok) return null;
  return {
    v: 1,
    id: typeof nb.id === "string" && nb.id ? nb.id : "sample",
    title: typeof nb.title === "string" && validName(nb.title, 60) ? nb.title.trim() : "สมุดตัวอย่าง",
    subjectId: typeof nb.subjectId === "string" ? nb.subjectId : null,
    updatedAt: Number.isFinite(nb.updatedAt) ? nb.updatedAt : 0,
    current: clamp(Math.floor(Number(nb.current) || 0), 0, nb.pages.length - 1),
    pages: nb.pages,
  };
}
export function parseNotebook(raw: string | null): Notebook | null {
  if (!raw) return null;
  try {
    return checkNotebook(JSON.parse(raw));
  } catch {
    return null;
  }
}
export function checkSubjects(list: any): Subject[] {
  if (!Array.isArray(list)) return [];
  return list.filter((s) => typeof s?.id === "string" && typeof s.name === "string" && validName(s.name, 40) && SUBJECT_COLORS.includes(s.color));
}
