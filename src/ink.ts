// Pure notebook/ink logic (no DOM) — checked by tests/ink.test.ts
export type Tool = "pen" | "hl" | "eraser";
export type Bg = "blank" | "ruled" | "grid";
// pts is flat [x, y, pressure, x, y, pressure, ...] in A4 paper units — compact to store
export type Stroke = { tool: "pen" | "hl"; color: string; size: number; pts: number[] };
// Imported PDF pages: w/h follow the PDF page (long edge 1123), pdf points to the original file in IndexedDB
export type PdfPageRef = { docId: string; pageIndex: number };
export type Page = { bg: Bg; strokes: Stroke[]; w?: number; h?: number; pdf?: PdfPageRef };
// subjectId null (or a deleted subject) = "ทั่วไป"
export type Notebook = { v: 1; id: string; title: string; subjectId: string | null; updatedAt: number; current: number; pages: Page[] };
export type Subject = { id: string; name: string; color: string };
// One history for the whole notebook (continuous scroll): each entry remembers its page
export type History = { undo: [Page, Stroke[]][]; redo: [Page, Stroke[]][] };

export const PAGE_W = 794;
export const PAGE_H = 1123;
export const HL_ALPHA = 0.32;
export const PEN_COLORS = ["primary", "blue", "red", "green", "purple"];
export const HL_COLORS = ["yellow", "green", "pink", "cyan"];
export const SIZES: Record<Tool, number[]> = { pen: [1.5, 2.5, 4, 6], hl: [12, 18, 26], eraser: [12, 24, 40] };
export const SUBJECT_COLORS = ["blue", "orange", "pink", "green", "purple", "slate"];
const BGS: Bg[] = ["blank", "ruled", "grid"];

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const pageSize = (p: Page): [number, number] => [p.w ?? PAGE_W, p.h ?? PAGE_H];
// PDF page size in pt → paper units: long edge 1123 (A4 portrait = 794×1123, 16:9 = 1123×632)
export function pdfPageSize(w: number, h: number): [number, number] {
  const s = PAGE_H / Math.max(w, h), fit = (v: number) => clamp(Math.round(v * s), 200, PAGE_H);
  return [fit(w), fit(h)];
}
export const penWidth = (base: number, p: number) => base * (0.45 + 0.95 * clamp(p, 0.05, 1));

export const newPage = (bg: Bg): Page => ({ bg, strokes: [] });
export const newNotebook = (id: string, title: string, subjectId: string | null, bg: Bg = "grid"): Notebook =>
  ({ v: 1, id, title, subjectId, updatedAt: Date.now(), current: 0, pages: [newPage(bg)] });

// Quick Create: "<วิชา> · <วัน เดือน>", " (2)", " (3)"... when the title is already in the library
export function autoTitle(subjectName: string | null, existing: string[], date = new Date()) {
  const suffix = ` · ${new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short" }).format(date)}`;
  // Only the subject part is shortened, so the date is always kept
  return unique(cut(subjectName ?? "โน้ต", 60 - 5 - Array.from(suffix).length) + suffix, existing);
}
// Shorten by whole graphemes (Thai vowels, emoji stay intact) to `budget` code points (what validName counts);
// callers leave room for " (99)" within 60
function cut(s: string, budget: number) {
  let out = "";
  for (const { segment } of new Intl.Segmenter("th", { granularity: "grapheme" }).segment(s)) {
    if ((budget -= Array.from(segment).length) < 0) break;
    out += segment;
  }
  return out;
}
function unique(base: string, existing: string[]) {
  const taken = new Set(existing);
  let title = base;
  for (let n = 2; taken.has(title); n++) title = `${base} (${n})`;
  return title;
}
// Imported PDF: "Week05_Fourier.pdf" → "Week05 Fourier" (spec §4.1)
export function pdfTitle(fileName: string, existing: string[], date = new Date()) {
  const name = cut(fileName.replace(/\.pdf$/i, "").replace(/[_\s]+/g, " ").trim(), 55).trim();
  return name ? unique(name, existing) : autoTitle("เอกสาร PDF", existing, date);
}

// ---- PDF import limits / checks (spec §3.2) ----
export const PDF_MAX_BYTES = 50 * 1024 * 1024;
export const PDF_MAX_PAGES = 150;
// "%PDF-" within the first 1024 bytes (readers accept a little junk before the header)
export const isPdfHead = (head: Uint8Array) => new TextDecoder("latin1").decode(head.subarray(0, 1024)).includes("%PDF-");
export const PDF_ERR = {
  bad: "ไม่สามารถเปิดไฟล์นี้ได้ — ไฟล์อาจเสียหายหรือไม่ใช่ไฟล์ PDF ที่ถูกต้อง",
  password: "ไฟล์ PDF นี้ติดรหัสผ่าน — กรุณาปลดล็อกรหัสผ่านก่อนนำเข้า",
  big: (bytes: number) => `ไฟล์มีขนาด ${(bytes / 1048576).toFixed(1)} MB เกินขนาดสูงสุดที่รองรับ (50 MB)`,
  pages: (n: number) => `ไฟล์นี้มี ${n} หน้า เกินจำนวนสูงสุดที่รองรับ (150 หน้าต่อเล่ม) แนะนำให้แบ่งไฟล์ก่อนนำเข้า`,
  quota: "พื้นที่เก็บข้อมูลในเครื่องไม่พอสำหรับไฟล์นี้ — ลองลบสมุดที่ไม่ใช้แล้วลองใหม่",
  engine: "เปิดตัวอ่าน PDF ไม่ได้ — ลองปิดแล้วเปิดแอปใหม่",
};
// Last paper background chosen in the editor (localStorage value, validated)
export const LAST_BG_KEY = "cedt-notes:lastBg";
export const parseBg = (v: string | null): Bg => (BGS.includes(v as Bg) ? (v as Bg) : "grid");

// Names are required, trimmed, 1..max characters (subject 40, notebook 60); counted by code point so an emoji is 1
export const validName = (s: string, max: number) => {
  const n = Array.from(s.trim()).length;
  return n >= 1 && n <= max;
};

export const onPaper = (x: number, y: number, [w, h] = [PAGE_W, PAGE_H]) => x >= 0 && y >= 0 && x <= w && y <= h;

// Points are clamped to the page so ink never leaves the sheet (PDF export)
export function addPoint(s: Stroke, x: number, y: number, p: number, [w, h] = [PAGE_W, PAGE_H]) {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  s.pts.push(r1(clamp(x, 0, w)), r1(clamp(y, 0, h)), Math.round(p * 100) / 100);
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
  h.undo.push([page, page.strokes]);
  h.redo = [];
  page.strokes = next;
}
// the page that changed, or null when there is nothing to undo/redo
function step(from: [Page, Stroke[]][], to: [Page, Stroke[]][]) {
  const e = from.pop();
  if (!e) return null;
  const [page, strokes] = e;
  to.push([page, page.strokes]);
  page.strokes = strokes;
  return page;
}
export const undo = (h: History) => step(h.undo, h.redo);
export const redo = (h: History) => step(h.redo, h.undo);
// a deleted page can't be undone, so its entries go too
export function dropPage(h: History, page: Page) {
  h.undo = h.undo.filter(([p]) => p !== page);
  h.redo = h.redo.filter(([p]) => p !== page);
}

// ---- continuous scroll (docs/design/v2/continuous-scroll-spec.md §1) ----
// Pages stack in one column COL units wide; page i is scaled by k to the column width (its strokes stay in its own units)
export const COL = PAGE_W, GAP = 24, EDGE = 16;
export type Slot = { k: number; top: number; h: number };
export function layout(pages: Page[]): Slot[] {
  let top = 0;
  return pages.map((p) => {
    const [w, h] = pageSize(p), k = COL / w, slot = { k, top, h: h * k };
    top += slot.h + GAP;
    return slot;
  });
}
export const docHeight = (l: Slot[]) => (l.length ? l[l.length - 1].top + l[l.length - 1].h : 0);
// the page at column height y, or the nearest one when y falls in a gap
export function pageAt(l: Slot[], y: number) {
  let best = 0, d = Infinity;
  l.forEach((s, i) => {
    const e = Math.max(s.top - y, y - s.top - s.h, 0);
    if (e < d) (d = e), (best = i);
  });
  return best;
}
// No scrolling past the first/last page (EDGE px margin); the column is centred while it is narrower than the view
export function clampView(v: { w: number; h: number; ox: number; oy: number }, s: number, docH: number) {
  const cw = COL * s;
  v.ox = cw <= v.w ? (v.w - cw) / 2 : clamp(v.ox, v.w - cw, 0);
  v.oy = Math.min(EDGE, Math.max(v.oy, v.h - EDGE - docH * s));
}

export function checkNotebook(nb: any): Notebook | null {
  if (nb?.v !== 1 || !Array.isArray(nb.pages) || !nb.pages.length) return null;
  const side = (v: unknown) => v === undefined || (Number.isFinite(v) && (v as number) >= 200 && (v as number) <= PAGE_H);
  const ok = nb.pages.every(
    (p: Page) => BGS.includes(p?.bg) && Array.isArray(p.strokes) && side(p.w) && side(p.h) &&
      (p.pdf === undefined || (typeof p.pdf?.docId === "string" && !!p.pdf.docId && Number.isInteger(p.pdf.pageIndex) && p.pdf.pageIndex >= 0)) &&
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
