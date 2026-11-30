import { useEffect, useReducer, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import * as ink from "./ink";
import * as pdfbg from "./pdfbg";
import type { Bg, History, Notebook, Page, Stroke, Tool } from "./ink";
import { toaster } from "./toast";
import "./App.css";

const DPR = Math.min(window.devicePixelRatio || 1, 2);
const BG_LABEL: Record<Bg, string> = { blank: "เปล่า", ruled: "เส้นบรรทัด", grid: "ตารางกริด" };
const TOOL_LABEL: Record<Tool, string> = { pen: "ปากกา", hl: "ไฮไลต์", eraser: "ยางลบ" };
const COLOR_LABEL: Record<string, string> = {
  primary: "ดำ", blue: "น้ำเงิน", red: "แดง", green: "เขียว", purple: "ม่วง", yellow: "เหลือง", pink: "ชมพู", cyan: "ฟ้า",
};

const ICON: Record<string, string> = {
  back: "M15 18l-6-6 6-6",
  pencil: "M17 3a2.85 2.83 0 114 4L7.5 20.5 2 22l1.5-5.5Z",
  undo: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11",
  redo: "M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13",
  pen: "M4 20l4-1L19 8a2.1 2.1 0 00-3-3L5 16l-1 4z",
  hl: "M9 11l-5 5v4h4l5-5M9 11l6-6 4 4-6 6M9 11l4 4M3 21h18",
  eraser: "M8 20h12M5.5 14.5l9-9a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L12 18H9l-3.5-3.5z",
  pages: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  paper: "M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  close: "M6 6l12 12M18 6L6 18",
  check: "M20 6L9 17l-5-5",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  moon: "M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z",
  sun: "M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  book: "M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3V4zM5 17a3 3 0 013-3h11",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  share: "M12 15V3M8 7l4-4 4 4M5 11v9h14v-9",
  import: "M14 3H6v18h12V7zM14 3v4h4M12 18v-7M9 14l3-3 3 3",
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className={name === "more" ? "dots" : undefined}>
    <path d={ICON[name]} />
  </svg>
);

// Visual Nib tool icons (spec v2): the pen tip / highlighter chisel show the ink colour actually selected
const Nib = ({ tool, color }: { tool: Tool; color: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="nib">
    {tool === "pen" && <>
      <path className="nib-body" d="M6 21l2.5-7.5L17 5a2.1 2.1 0 0 1 3 3l-8.5 8.5L6 21z" />
      <path d="M6 21l2.5-7.5 3 3L6 21z" style={{ fill: color, stroke: "none" }} />
    </>}
    {tool === "hl" && <>
      <path d="M5 18l4-4 8-8 3 3-8 8-4 4H5v-3z" />
      <path d="M4 20h7l-2-3H6l-2 3z" style={{ fill: color, stroke: "none" }} />
    </>}
    {tool === "eraser" && <path d="M7 20l-4-4a2 2 0 0 1 0-2.8l8.8-8.8a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L12 20H7zM12.5 5.5l6 6" />}
  </svg>
);

export type Css = (name: string) => string;
// Values are read once per reader: a page repaint asks for the same few tokens thousands of times
export const cssReader = (el: Element = document.documentElement): Css => {
  const cs = getComputedStyle(el), seen = new Map<string, string>();
  return (name) => seen.get(name) ?? (seen.set(name, cs.getPropertyValue(name).trim()), seen.get(name)!);
};

// Pen: segments from..to-1 only, and with box [x0, y0, x1, y1] only those that reach into it (the live layer)
function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, css: Css, from = 1, to = s.pts.length / 3, box?: number[]) {
  const p = s.pts, n = p.length / 3;
  ctx.strokeStyle = ctx.fillStyle = css(s.tool === "hl" ? `--hl-${s.color}` : `--ink-${s.color}`);
  ctx.lineCap = ctx.lineJoin = "round";
  if (s.tool === "hl") {
    ctx.globalAlpha = ink.HL_ALPHA;
    ctx.lineWidth = s.size;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(p[i * 3], p[i * 3 + 1], (p[i * 3] + p[i * 3 + 3]) / 2, (p[i * 3 + 1] + p[i * 3 + 4]) / 2);
    ctx.lineTo(p[n * 3 - 3] + (n === 1 ? 0.01 : 0), p[n * 3 - 2]);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
  if (n === 1) {
    ctx.beginPath();
    ctx.arc(p[0], p[1], ink.penWidth(s.size, p[2]) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // Variable width: one mid-point quadratic segment per sample, width from that sample's pressure;
  // segment i runs from the middle of samples i-1..i (sample 0 for i = 1) to the middle of i..i+1 (the last sample)
  let sx = from > 1 ? (p[from * 3 - 3] + p[from * 3]) / 2 : p[0], sy = from > 1 ? (p[from * 3 - 2] + p[from * 3 + 1]) / 2 : p[1];
  for (let i = Math.max(1, from); i < to; i++) {
    const x = p[i * 3], y = p[i * 3 + 1];
    const ex = i < n - 1 ? (x + p[i * 3 + 3]) / 2 : x, ey = i < n - 1 ? (y + p[i * 3 + 4]) / 2 : y;
    ctx.lineWidth = ink.penWidth(s.size, p[i * 3 + 2]);
    const r = ctx.lineWidth / 2 + 2; // + the anti-aliased edge
    if (box && (Math.max(sx, x, ex) + r < box[0] || Math.min(sx, x, ex) - r > box[2] || Math.max(sy, y, ey) + r < box[1] || Math.min(sy, y, ey) - r > box[3])) {
      sx = ex;
      sy = ey;
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(x, y, ex, ey);
    ctx.stroke();
    sx = ex;
    sy = ey;
  }
}

// PDF pages keep their own (white) colours in dark mode, so pen ink there always uses the light palette
// (= the light tokens; dark-mode inks are made for dark paper and fade on a white page — spec §3.3, BUG-35)
const PDF_INK: Record<string, string> = {
  "--ink-primary": "#181a20", "--ink-blue": "#3b5bdb", "--ink-red": "#e03131", "--ink-green": "#099268", "--ink-purple": "#7950f2",
};

const inkCss = (page: Page, base: Css): Css => (page.pdf ? (n) => PDF_INK[n] ?? base(n) : base);

// Draws one page in paper units (caller sets the transform); bg = the PDF page image of an imported page
export function drawPage(ctx: CanvasRenderingContext2D, page: Page, base: Css, bg?: pdfbg.PageImage) {
  const [W, H] = ink.pageSize(page), pdf = !!page.pdf, css = inkCss(page, base);
  ctx.fillStyle = pdf ? "#ffffff" : css("--paper-bg");
  ctx.fillRect(0, 0, W, H);
  if (pdf && typeof bg === "object") ctx.drawImage(bg, 0, 0, W, H);
  else if (pdf) {
    ctx.fillStyle = "#9aa0ad";
    ctx.font = `24px ${css("--font-sans")}`;
    ctx.textAlign = "center";
    ctx.fillText(bg === "error" ? "โหลดหน้า PDF ไม่สำเร็จ" : "กำลังโหลดหน้า...", W / 2, H / 2);
    ctx.textAlign = "start";
  }
  const line = (x1: number, y1: number, x2: number, y2: number, color: string, width: number) => {
    ctx.strokeStyle = css(color);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  if (pdf) { /* the PDF is the background */ }
  else if (page.bg === "ruled") {
    for (let y = 88; y < H; y += 36) line(0, y, W, y, "--paper-rule-line", 1);
    line(76, 0, 76, H, "--paper-margin-line", 1.2);
  } else if (page.bg === "grid") {
    for (let x = 24; x < W; x += 24) if (x % 120) line(x, 0, x, H, "--paper-grid-line", 1);
    for (let y = 24; y < H; y += 24) if (y % 120) line(0, y, W, y, "--paper-grid-line", 1);
    for (let x = 120; x < W; x += 120) line(x, 0, x, H, "--paper-grid-major", 1.2);
    for (let y = 120; y < H; y += 120) line(0, y, W, y, "--paper-grid-major", 1.2);
  }
  // Highlighter layer under the pen layer so ink never looks washed out; on a PDF it multiplies so text stays crisp
  if (pdf) ctx.globalCompositeOperation = "multiply";
  for (const s of page.strokes) if (s.tool === "hl") drawStroke(ctx, s, css);
  ctx.globalCompositeOperation = "source-over";
  for (const s of page.strokes) if (s.tool === "pen") drawStroke(ctx, s, css);
}

export function Thumb({ page, ver, width = 120 }: { page: Page; ver: string; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, h] = ink.pageSize(page);
  useEffect(() => {
    const c = ref.current!, ctx = c.getContext("2d")!, s = (width / w) * DPR;
    let live = true;
    const paint = (bg?: pdfbg.PageImage) => {
      ctx.setTransform(s, 0, 0, s, 0, 0);
      drawPage(ctx, page, cssReader(), bg);
    };
    paint();
    if (!page.pdf) return;
    // PDF pages: placeholder first, the image only once near the screen (a 100-page drawer stays fast)
    const load = () => live && paint(pdfbg.pageImage(page.pdf!, load, false));
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (io.disconnect(), load()), { rootMargin: "200px" });
    io.observe(c);
    return () => {
      live = false;
      io.disconnect();
      pdfbg.forget(load);
    };
  }, [page, ver, width]);
  return <canvas ref={ref} width={width * DPR} height={Math.round((width * h * DPR) / w)} className={page.pdf ? "thumb pdf" : "thumb"} />;
}

// Contact width (px) above which a touch counts as a palm. Measured on an iPad Pro 11" (M1, iPadOS 26): fingertips
// report 62.6 / 83.4 / 104.3 / 125.1 px (radius in ~10.4 pt steps), so the old 80 px cut-off dropped most fingers
// and a pinch never got its second finger (the simulator reports every finger as 40 px)
const TOUCH_EVENTS = ["touchstart", "touchmove", "touchend"] as const;
const ownTouch = (e: TouchEvent) => e.cancelable && e.preventDefault();
const PALM_PX = 150;
// the live highlighter on a PDF page blends as the page draws it (multiply); pen ink is drawn as is

type Pop = null | "size" | `size:${Tool}` | "paper" | "more";
type Ask = { text: string; ok: string; run: () => void };
// One gesture in progress; bound to the page it started on
type Cur = { id: number | null; type: string; page: Page | null; live: Stroke | null; before: Stroke[] | null; eraser: number[] | null };
const IDLE: Cur = { id: null, type: "", page: null, live: null, before: null, eraser: null };

type Props = {
  nb: Notebook; // mutable model shared with the library; `bump` re-renders the chrome
  theme: string;
  toggleTheme: () => void;
  save: (nb: Notebook) => Promise<void>;
  stash: (nb: Notebook) => void;
  onBack: () => void;
  onRename: () => void;
  onExport: () => void;
};

export default function Editor({ nb, theme, toggleTheme, save: persist, stash, onBack, onRename, onExport }: Props) {
  const [ver, bump] = useReducer((x: number) => x + 1, 0);
  const [tool, setTool] = useState<Tool>("pen");
  const [colors, setColors] = useState({ pen: "primary", hl: "yellow" });
  const [sizes, setSizes] = useState<Record<Tool, number>>({ pen: 2.5, hl: 18, eraser: 24 });
  const [fingerDraw, setFingerDraw] = useState(false);
  const [pop, setPop] = useState<Pop>(null);
  const [drawer, setDrawer] = useState(false);
  const [save, setSave] = useState<{ state: "saved" | "saving" | "error"; why?: string }>({ state: "saved" });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToastText] = useState("");
  const [setToast] = useState(() => toaster(setToastText));

  const canvas = useRef<HTMLCanvasElement>(null); // the page and its saved ink: repainted only when they change
  const overlay = useRef<HTMLCanvasElement>(null); // the stroke being written + the eraser ring, drawn every frame
  // what the page layer shows now, so it is repainted only when that changes (continuous scroll: every visible page)
  const painted = useRef<{ pages: Page[]; strokes: Stroke[][]; bgs: unknown[]; view: string }>({ pages: [], strokes: [], bgs: [], view: "" });
  const overlayInk = useRef(false);
  // the live pen stroke on the overlay: segments < done are final; box = the unfinished end + predicted tail of the last frame
  const shown = useRef<{ live: Stroke | null; done: number; box: number[] | null; view: string }>({ live: null, done: 1, box: null, view: "" });
  // where the Pencil will be (getPredictedEvents, paper units): drawn after the live stroke, never saved
  const predicted = useRef<number[]>([]);
  const swatchRow = useRef<HTMLDivElement>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const view = useRef({ w: 0, h: 0, fit: 1, zoom: 1, ox: 0, oy: 0 });
  const hist = useRef<History>({ undo: [], redo: [] }); // one history for the notebook (spec §4)
  const cur = useRef<Cur>({ ...IDLE });
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const mousePan = useRef(false);
  const space = useRef(false);
  const dirty = useRef(false);
  const timer = useRef(0);
  const raf = useRef(0);
  const glide = useRef(0); // inertia frame after a one-finger flick
  const trail = useRef<number[][]>([]); // [time, x, y] of the panning finger, for the flick speed
  const pinched = useRef(false); // this touch gesture zoomed: no inertia after it
  const pinned = useRef<{ i: number; at: string } | null>(null); // the page scrollTo() chose, kept until the view moves
  const saving = useRef<Promise<boolean> | null>(null);

  const page = nb.pages[nb.current];

  // Two layers (Pencil lag on iPad): before, every pointermove repainted the whole page (paper, PDF image, every
  // stroke); now a frame while writing draws only the live stroke (+ its predicted tail) on the overlay.
  // Continuous scroll: the pages that cross the stage are drawn one under another (spec §1, §7.1)
  function render() {
    const c = canvas.current, o = overlay.current, v = view.current;
    if (!c || !o || !v.w) return; // not measured yet: the middle line would pick page 1
    const t0 = performance.now(), L = ink.layout(nb.pages);
    ink.clampView(v, v.fit * v.zoom, ink.docHeight(L));
    const s = v.fit * v.zoom, css = cssReader();
    // the current page = the one under the stage's middle line (§3); scrolling is not an edit: no "saving" flash,
    // it is stored with the next save or when leaving / hiding the app
    // …except right after scrollTo(i) and until the view moves: with short pages (slides) the middle line can lie on
    // the next page, and reopening would then move one page further every time (Tester on #46)
    const at = `${v.oy}:${s}:${v.h}`, pin = pinned.current;
    if (pin && !pin.at) pin.at = at;
    if (pin && (pin.at !== at || pin.i >= nb.pages.length)) pinned.current = null; // moved, or its page was deleted (Tester on #46)
    const now = pinned.current ? pinned.current.i : ink.pageAt(L, (v.h / 2 - v.oy) / s);
    setCurrent(now);
    const vis = L.flatMap((r, i) => (v.oy + r.top * s < v.h && v.oy + (r.top + r.h) * s > 0 ? [i] : []));
    const pages = vis.map((i) => nb.pages[i]), strokes = pages.map((p) => p.strokes);
    pdfbg.keepAtLeast(pages.filter((p) => p.pdf).length + 1); // zoomed out: every visible PDF page keeps its image (Tester on #46)
    const bgs = pages.map((p) => p.pdf && pdfbg.pageImage(p.pdf, onImage));
    const key = `${c.width}x${c.height}:${s}:${v.ox}:${v.oy}:${pages.map((p) => p.bg)}`;
    const ctx = c.getContext("2d")!, last = painted.current;
    const onPage = (g: CanvasRenderingContext2D, i: number) => {
      const k = DPR * s * L[i].k;
      g.setTransform(k, 0, 0, k, DPR * v.ox, DPR * (v.oy + L[i].top * s));
    };
    const same = last.view === key && pages.length === last.pages.length && pages.every((p, j) => p === last.pages[j] && bgs[j] === last.bgs[j]);
    const diff = same ? strokes.flatMap((x, j) => (x !== last.strokes[j] ? [j] : [])) : [];
    const j = diff[0], a = strokes[j], n = last.strokes[j]?.length;
    if (diff.length === 1 && a.length === n + 1 && a[n - 1] === last.strokes[j][n - 1] && a[n].tool === "pen") {
      onPage(ctx, vis[j]); // one pen stroke added on top: draw just that one (pens are the top layer, so the page looks the same)
      drawStroke(ctx, a[n], inkCss(pages[j], css));
    } else if (!same || diff.length) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      pages.forEach((p, j) => {
        onPage(ctx, vis[j]);
        ctx.save();
        ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
        ctx.shadowBlur = 18 * DPR;
        ctx.shadowOffsetY = 4 * DPR;
        ctx.fillStyle = css("--paper-bg");
        ctx.fillRect(0, 0, ...ink.pageSize(p));
        ctx.restore();
        drawPage(ctx, p, css, bgs[j]);
      });
    }
    painted.current = { pages, strokes, bgs, view: key };

    const g = o.getContext("2d")!, { live, eraser: e, page: lp } = cur.current, sh = shown.current;
    const more = live?.tool === "pen" && sh.live === live && sh.view === key; // same pen stroke: add to what is shown
    if (overlayInk.current && !more) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, o.width, o.height);
      Object.assign(sh, { done: 1, box: null });
    }
    // the live stroke is drawn in the units of the page it started on: scale ls, that page's top at loy
    const li = lp ? nb.pages.indexOf(lp) : -1, ls = li < 0 ? s : s * L[li].k, loy = li < 0 ? v.oy : v.oy + L[li].top * s;
    const toLive = (g: CanvasRenderingContext2D) => g.setTransform(DPR * ls, 0, 0, DPR * ls, DPR * v.ox, DPR * loy);
    toLive(g);
    o.style.mixBlendMode = lp?.pdf && live?.tool === "hl" ? "multiply" : ""; // a live highlighter on a PDF page multiplies like the saved one
    const pred = predicted.current, ic = lp ? inkCss(lp, css) : css;
    if (live?.tool === "hl" && lp) {
      const h = pred.length ? { ...live, pts: live.pts.concat(pred) } : live;
      drawStroke(g, h, ic); // one path: redrawn whole
      // on the page the pens lie above the highlighter: cut them out of it, so the page's ink shows through unchanged
      const xs = h.pts.filter((_, j) => j % 3 === 0), ys = h.pts.filter((_, j) => j % 3 === 1), r = h.size / 2 + 2;
      const box = [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r];
      g.globalCompositeOperation = "destination-out";
      for (const k of lp.strokes) if (k.tool === "pen") drawStroke(g, k, ic, 1, undefined, box);
      g.globalCompositeOperation = "source-over";
    }
    else if (live?.pts.length) {
      // The iPad shows ~60 frames/s while the Pencil moves 240/s, so the end of the line is drawn through the predicted
      // points (getPredictedEvents). Each frame that end is erased (box) and the final segments under it put back.
      const q = live.pts, m = q.length / 3, b = sh.box;
      if (b) { // b: whole device pixels, so erasing and clipping leave no half-cleared edge
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
        g.save();
        g.beginPath();
        g.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
        g.clip();
        toLive(g);
        const paper = (X: number, o: number) => (X / DPR - o) / ls;
        drawStroke(g, live, ic, 1, sh.done, [paper(b[0], v.ox), paper(b[1], loy), paper(b[2], v.ox), paper(b[3], loy)]);
        g.restore();
        toLive(g);
      }
      const done = Math.max(1, m - 1); // segment m-1 still changes when the next sample comes
      drawStroke(g, live, ic, sh.done, done);
      const k = (done - 1) * 3, i = (m - 1) * 3;
      const tail = m === 1 ? q.slice(0, 3) : [done > 1 ? (q[k] + q[i]) / 2 : q[0], done > 1 ? (q[k + 1] + q[i + 1]) / 2 : q[1], q[i + 2], ...q.slice(i), ...pred];
      drawStroke(g, { ...live, pts: tail }, ic);
      const xs = tail.filter((_, j) => j % 3 === 0), ys = tail.filter((_, j) => j % 3 === 1), r = ink.penWidth(live.size, 1) / 2 + 2 / ls;
      const dev = (x: number, o: number) => DPR * (x * ls + o);
      Object.assign(sh, { done, box: [Math.floor(dev(Math.min(...xs) - r, v.ox)), Math.floor(dev(Math.min(...ys) - r, loy)),
        Math.ceil(dev(Math.max(...xs) + r, v.ox)), Math.ceil(dev(Math.max(...ys) + r, loy))] });
    }
    if (e) {
      g.setTransform(DPR * s, 0, 0, DPR * s, DPR * v.ox, DPR * v.oy); // the eraser ring is in column units
      g.setLineDash([4 / s, 4 / s]);
      g.lineWidth = 1.2 / s;
      g.strokeStyle = css("--text-secondary");
      g.beginPath();
      g.arc(e[0], e[1], e[2], 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    overlayInk.current = !!(live || e);
    Object.assign(sh, { live, view: key });
    // for Tester (AC-GES-01, AC-SCR-07/09): strokes on the current page, pages drawn (from 1), render time
    Object.assign(c.dataset, { strokes: nb.pages[now].strokes.length, drawn: vis.map((i) => i + 1).join(), current: now + 1, renderMs: (performance.now() - t0).toFixed(1) });
  }
  const draw = () => {
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; render(); });
  };
  const onImage = useRef(() => draw()).current; // stable: a PDF page image has loaded

  // v2: every page fits the column width, up to 860px wide in landscape (the stage already stops above the bottom capsule)
  const fitWidth = (w: number) => (w >= 900 ? Math.min(860, w - 48) : w - 32) / ink.COL;
  // 100%: fit width, the current page's top edge 16px below the stage top
  function fitView() {
    view.current.fit = fitWidth(view.current.w);
    view.current.zoom = 1;
    scrollTo(nb.current);
  }
  // the view is about to move under the pen: a stroke ends where it was drawn (else its points jump; Tester on #46)
  function endInk() {
    if (cur.current.id !== null) endDraw();
  }
  // scrolling to a page is not an edit: no "saving" flash, the page is stored with the next save or when leaving
  function setCurrent(i: number) {
    if (i === nb.current) return;
    nb.current = i;
    dirty.current = true;
    bump();
  }
  // page i's top edge to 16px (drawer, +, 100%, Home/End, Undo off screen); render() clamps and centres
  function scrollTo(i: number) {
    endInk();
    const v = view.current;
    pinned.current = { i, at: "" };
    v.oy = ink.EDGE - ink.layout(nb.pages)[i].top * v.fit * v.zoom;
    setCurrent(i); // now, not a frame later: the toolbar and menus follow at once
    bump();
    draw();
  }
  // Undo/Redo of a page that is not on screen: show it first (spec §4)
  function reveal(i: number) {
    const v = view.current, s = v.fit * v.zoom, r = ink.layout(nb.pages)[i];
    if (v.oy + r.top * s >= v.h || v.oy + (r.top + r.h) * s <= 0) scrollTo(i);
  }
  function stopGlide() {
    cancelAnimationFrame(glide.current);
    glide.current = 0;
  }
  // Inertia (§2): keep moving at the flick's speed (px/ms), × 0.95 per 60 Hz frame, until < 0.02 px/ms or an edge
  function startGlide(vx: number, vy: number) {
    let last = performance.now();
    const step = (t: number) => {
      const v = view.current, dt = Math.max(0, t - last), ox = v.ox, oy = v.oy, f = 0.95 ** (dt / (1000 / 60));
      last = t;
      v.ox += vx * dt;
      v.oy += vy * dt;
      vx *= f;
      vy *= f;
      render(); // clamps at the edges
      glide.current = Math.hypot(vx, vy) < 0.02 || (v.ox === ox && v.oy === oy) ? 0 : requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }

  function zoomAt(zoom: number, mx: number, my: number, fromX = mx, fromY = my) {
    const v = view.current, z = ink.clamp(zoom, 0.5, 4), k = z / v.zoom;
    v.ox = mx - (fromX - v.ox) * k;
    v.oy = my - (fromY - v.oy) * k;
    v.zoom = z;
    bump();
    draw();
  }

  // ---- saving: debounce 800ms, flush on page switch / back / hide ----
  // Saves are serialized: a caller waits for the save in flight, then retries if something is still unsaved
  async function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    while (saving.current) await saving.current;
    if (!dirty.current) return true;
    dirty.current = false;
    const run = (async () => {
      try {
        await persist(nb);
        if (!dirty.current) setSave({ state: "saved" });
        return true;
      } catch (err) {
        dirty.current = true;
        const why = err instanceof DOMException && err.name === "QuotaExceededError"
          ? `พื้นที่เก็บข้อมูลในเครื่องเต็ม (${err.message})`
          : err instanceof Error ? err.message : String(err);
        setSave({ state: "error", why });
        return false;
      } finally {
        saving.current = null;
      }
    })();
    saving.current = run;
    return run;
  }
  // edit=false for navigation-only changes (current page) so "แก้ไขล่าสุด" stays honest
  function changed(now = false, edit = true) {
    dirty.current = true;
    if (edit) nb.updatedAt = Date.now();
    bump();
    draw();
    setSave({ state: "saving" });
    clearTimeout(timer.current);
    if (now) return void flush();
    timer.current = window.setTimeout(flush, 800);
  }
  const hideNow = () => {
    if (!dirty.current && !saving.current) return;
    stash(nb); // synchronous copy: IndexedDB may not finish before the page is gone
    flush();
  };

  // ---- pointer input ----
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  // screen → column units (all pages stacked) and → page i's own units
  const toCol = ([sx, sy]: [number, number]) => {
    const v = view.current, s = v.fit * v.zoom;
    return [(sx - v.ox) / s, (sy - v.oy) / s];
  };
  const toPage = (pt: [number, number], i: number): [number, number, ink.Slot] => {
    const [x, y] = toCol(pt), r = ink.layout(nb.pages)[i];
    return [x / r.k, (y - r.top) / r.k, r];
  };
  function capture(id: number) {
    try { canvas.current!.setPointerCapture(id); } catch { /* synthetic events have no capturable pointer */ }
  }
  // up: the pointerup position (a quick flick can report its whole movement only there).
  // Pencil pressure: an iPad sends 0 on some moves mid-stroke (and on pen-up); keep the last real value
  // instead of jumping to 0.5 (a blob in a light line, where real values are 0.02–0.25)
  function addSample(e: PointerEvent, up = false) {
    const c = cur.current, [x, y, slot] = toPage(local(e), nb.pages.indexOf(c.page!)); // a stroke stays on its page (§2)
    if (c.live) {
      const p = c.live.pts, n = p.length, last = n ? p[n - 1] : 0.5;
      if (up && (!n || Math.hypot(p[n - 3] - x, p[n - 2] - y) < 0.5)) return;
      return ink.addPoint(c.live, x, y, e.pointerType !== "pen" ? 0.5 : !up && e.pressure > 0 ? e.pressure : last, ink.pageSize(c.page!));
    }
    if (!c.before) return; // pen held off the paper: active (blocks touch) but draws nothing
    const p = c.page!, r = sizes.eraser, ring = c.eraser, [px, py] = ring ? [ring[0] / slot.k, (ring[1] - slot.top) / slot.k] : [x, y];
    c.eraser = [x * slot.k, slot.top + y * slot.k, r * slot.k]; // the ring is drawn in column units
    p.strokes = ink.eraseAlong(p.strokes, px, py, x, y, r);
  }
  function predict(e: PointerEvent) {
    const s = cur.current.live, p = s?.pts ?? [], size = s && ink.pageSize(cur.current.page!);
    predicted.current = !size ? [] : (e.getPredictedEvents?.() ?? []).flatMap((ev) => {
      const [x, y] = toPage(local(ev), nb.pages.indexOf(cur.current.page!));
      return [ink.clamp(x, 0, size[0]), ink.clamp(y, 0, size[1]), p[p.length - 1]];
    });
  }
  function startDraw(e: RPointerEvent) {
    e.preventDefault();
    if (cur.current.id !== null) endDraw(); // a new pointer finishes the previous gesture
    const pt = local(e), i = ink.pageAt(ink.layout(nb.pages), toCol(pt)[1]), p = nb.pages[i], [x, y] = toPage(pt, i);
    const onSheet = ink.onPaper(x, y, ink.pageSize(p)); // ink starts only on a sheet (not in the gap between pages)
    capture(e.pointerId);
    cur.current = {
      ...IDLE, id: e.pointerId, type: e.pointerType, page: p,
      before: tool === "eraser" ? p.strokes : null,
      live: onSheet && tool !== "eraser" ? { tool, color: colors[tool], size: sizes[tool], pts: [] } : null,
    };
    addSample(e.nativeEvent);
    draw();
  }
  function endDraw() {
    const c = cur.current, p = c.page;
    cur.current = { ...IDLE };
    predicted.current = [];
    if (p && c.live) ink.commit(p, hist.current, [...p.strokes, c.live]);
    else if (p && c.before && c.before !== p.strokes) {
      const after = p.strokes;
      p.strokes = c.before;
      ink.commit(p, hist.current, after); // whole eraser drag = one undo step
    } else return draw();
    changed();
  }
  function cancelDraw() {
    const c = cur.current;
    cur.current = { ...IDLE };
    predicted.current = [];
    if (c.page && c.before && c.page.strokes !== c.before) {
      c.page.strokes = c.before; // undo a half-done erase…
      return changed(); // …and save it: a debounced save may have stored the half-erased page
    }
    draw();
  }

  function onDown(e: RPointerEvent) {
    setPop(null);
    stopGlide(); // a new touch or the Pencil stops the inertia at once
    const t = e.pointerType;
    if (t === "touch") {
      if (cur.current.type === "pen") return; // palm rejection: ignore touches while the Pencil writes
      // palm-sized contact (see PALM_PX)
      if (e.width > PALM_PX || e.height > PALM_PX) return;
      capture(e.pointerId);
      touches.current.set(e.pointerId, (([x, y]) => ({ x, y }))(local(e)));
      if (touches.current.size === 1) (trail.current = []), (pinched.current = false);
      else pinched.current = true;
      if (touches.current.size === 2 && cur.current.type === "touch") cancelDraw(); // second finger: pinch instead
      if (touches.current.size === 1 && fingerDraw) startDraw(e);
      return;
    }
    if (t === "mouse" && e.button !== 0) return;
    if (t === "mouse" && space.current) {
      mousePan.current = true;
      capture(e.pointerId);
      return;
    }
    if (t === "pen") touches.current.clear(); // the Pencil wins over an ongoing pan
    startDraw(e);
  }

  function onMove(e: RPointerEvent) {
    const id = e.pointerId;
    if (id === cur.current.id) {
      const list = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of list.length ? list : [e.nativeEvent]) addSample(ev);
      predict(e.nativeEvent);
      draw();
      return;
    }
    const v = view.current;
    if (mousePan.current && e.pointerType === "mouse") {
      v.ox += e.movementX;
      v.oy += e.movementY;
      return draw();
    }
    if (tool === "eraser" && e.pointerType !== "touch" && cur.current.id === null) {
      const [x, y] = toCol(local(e)), L = ink.layout(nb.pages); // hover preview of the eraser size
      cur.current.eraser = [x, y, sizes.eraser * L[ink.pageAt(L, y)].k];
      return draw();
    }
    const t = touches.current, prev = t.get(id);
    if (!prev) return;
    const [x, y] = local(e);
    if (t.size === 1) {
      if (fingerDraw) return;
      v.ox += x - prev.x;
      v.oy += y - prev.y;
      t.set(id, { x, y });
      trail.current = [...trail.current.filter(([ts]) => ts > e.timeStamp - 80), [e.timeStamp, x, y]];
      return draw();
    }
    if (t.size === 2) {
      const other = [...t.entries()].find(([k]) => k !== id)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y) || 1, d1 = Math.hypot(x - other.x, y - other.y);
      t.set(id, { x, y });
      zoomAt(v.zoom * (d1 / d0), (x + other.x) / 2, (y + other.y) / 2, (prev.x + other.x) / 2, (prev.y + other.y) / 2);
    }
  }

  function onUp(e: RPointerEvent) {
    const t = touches.current, flick = t.size === 1 && t.has(e.pointerId) && !fingerDraw && !pinched.current && e.type === "pointerup";
    t.delete(e.pointerId);
    // the finger's speed over its last ~80ms (none if it stopped before lifting)
    const tr = trail.current.filter(([ts]) => ts > e.timeStamp - 80), a = tr[0], b = tr[tr.length - 1];
    if (flick && tr.length > 1 && b[0] > a[0]) startGlide((b[1] - a[1]) / (b[0] - a[0]), (b[2] - a[2]) / (b[0] - a[0]));
    if (e.pointerType === "mouse") mousePan.current = false;
    if (e.pointerId !== cur.current.id) return;
    if (e.type === "pointerup") addSample(e.nativeEvent, true);
    endDraw(); // pointercancel too: keep the ink drawn so far
  }

  // ---- actions ----
  const undoRedo = (f: (h: History) => Page | null) => {
    const p = f(hist.current);
    if (!p) return;
    reveal(nb.pages.indexOf(p));
    changed();
  };
  const goPage = (i: number) => {
    scrollTo(i);
    setDrawer(false);
  };
  const addPage = () => {
    endInk();
    // after a PDF page: a normal sheet with the last paper chosen (spec §3.3)
    nb.pages.push(ink.newPage(page.pdf ? ink.parseBg(localStorage.getItem(ink.LAST_BG_KEY)) : page.bg));
    scrollTo(nb.pages.length - 1);
    changed(true);
  };
  const deletePage = () =>
    setAsk({
      text: `ลบหน้า ${nb.current + 1} และเส้นทั้งหมดในหน้านี้? ย้อนกลับไม่ได้`,
      ok: "ลบหน้า",
      run: () => {
        endInk();
        ink.dropPage(hist.current, nb.pages.splice(nb.current, 1)[0]); // the next page moves up into its place
        scrollTo(Math.min(nb.current, nb.pages.length - 1)); // the next page (or the new last one) takes its place at the top
        changed(true);
      },
    });
  const clearPage = () =>
    setAsk({
      text: `ล้างเส้นทั้งหมดในหน้า ${nb.current + 1}? (กด Undo เพื่อเอากลับได้)`,
      ok: "ล้างหน้า",
      run: () => {
        if (!page.strokes.length) return;
        ink.commit(page, hist.current, []);
        changed();
      },
    });
  const pickTool = (t: Tool) => {
    if (tool === t) return setPop(pop === `size:${t}` ? null : `size:${t}`);
    setTool(t);
    setPop(null);
  };
  const goLibrary = async () => {
    if (cur.current.id !== null) endDraw();
    if (await flush()) onBack();
    else setToast("บันทึกไม่สำเร็จ — ยังอยู่หน้าเดิมเพื่อไม่ให้เส้นหาย");
  };

  // ---- effects (registered once; handlers read refs / the mutable notebook) ----
  useEffect(() => {
    const c = canvas.current!;
    const ro = new ResizeObserver(([entry]) => {
      if (!overlay.current) return; // the editor closed before this callback ran (Tester's QA on #46)
      const { width, height } = entry.contentRect, v = view.current, first = !v.w, s0 = v.fit * v.zoom;
      const [mx, my] = toCol([v.w / 2, v.h / 2]); // the paper point in the middle stays in the middle (rotation)
      Object.assign(v, { w: width, h: height });
      for (const k of [c, overlay.current!]) {
        k.width = Math.round(width * DPR);
        k.height = Math.round(height * DPR);
      }
      painted.current.view = ""; // setting a size clears a canvas, even the same size…
      shown.current.live = null; // …so a stroke being written is drawn again whole
      if (first) return fitView(); // opening: the saved page at the top
      v.fit = fitWidth(width); // resize/rotation: refit, keep the zoom; strokes stay in paper units
      const s = v.fit * v.zoom;
      v.ox = width / 2 - mx * s;
      if (v.oy < ink.EDGE) v.oy = height / 2 - my * s; // at the top it stays at the top
      if (s0 !== s) bump();
      draw();
    });
    ro.observe(c.parentElement!);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      stopGlide();
      endInk();
      const [x, y] = local(e);
      if (e.ctrlKey || e.metaKey) return zoomAt(view.current.zoom * Math.exp(-e.deltaY * 0.01), x, y);
      view.current.ox -= e.deltaX;
      view.current.oy -= e.deltaY;
      draw();
    };
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const v = view.current, k = e.type === "keydown" && e.key;
      // keyboard paging instead of the old arrows (§5): a screen minus 10%, first / last page
      if (k === "PageDown" || k === "PageUp") endInk(), (v.oy += (k === "PageUp" ? 0.9 : -0.9) * v.h), draw();
      else if (k === "Home" || k === "End") scrollTo(k === "Home" ? 0 : nb.pages.length - 1);
      else if (e.code !== "Space") return;
      else space.current = e.type === "keydown";
      e.preventDefault(); // don't "click" the focused button / scroll the page
    };
    const hide = () => document.visibilityState === "hidden" && hideNow();
    c.addEventListener("wheel", wheel, { passive: false });
    // iPad (device log): WebKit took short Pencil strokes for taps (a synthetic click after pen-up) and then waited
    // for a double tap; a stroke started in that window never reached the page (no pointerdown at all). Touches on
    // the canvas are ours: cancelling them stops WebKit's tap / double-tap handling. Pointer events still come.
    for (const t of TOUCH_EVENTS) c.addEventListener(t, ownTouch, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hideNow);
    return () => {
      ro.disconnect();
      c.removeEventListener("wheel", wheel);
      for (const t of TOUCH_EVENTS) c.removeEventListener(t, ownTouch);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hideNow);
      stopGlide();
      flush();
      pdfbg.releaseAll(); // free PDF page bitmaps + the pdf.js document
    };
  }, []);

  // PDF: load the neighbours in the background (the current page is requested last = served first)
  useEffect(() => {
    pdfbg.forget(onImage); // pages flipped past are no longer needed
    for (const i of [nb.current + 1, nb.current - 1, nb.current]) {
      const ref = nb.pages[i]?.pdf;
      if (ref) pdfbg.pageImage(ref, onImage);
    }
  }, [nb.current]);

  useEffect(() => {
    painted.current.view = ""; // new colours: repaint the page
    draw();
  }, [theme]);

  // The colour row scrolls on narrow screens: keep the selected colour in view after a resize or a change (#8, WebKit)
  useEffect(() => {
    const show = () => swatchRow.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    show();
    window.addEventListener("resize", show);
    return () => window.removeEventListener("resize", show);
  }, [tool, colors]);

  useEffect(() => {
    const close = (e: PointerEvent) => !(e.target as Element).closest("[data-pop]") && setPop(null);
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, []);

  useEffect(() => {
    if (ask) dlg.current?.showModal();
  }, [ask]);

  // ---- view ----
  const hh = hist.current;
  const n = nb.pages.length;
  const sizeTool = pop?.startsWith("size:") ? (pop.slice(5) as Tool) : tool;
  // cls "right": the size chip sits at the strip's right end in portrait, so its popover opens leftwards
  const sizePop = (cls = "") => (
    <div className={`popover ${cls}`} data-pop role="menu" aria-label={`ขนาด${TOOL_LABEL[sizeTool]}`}>
      {ink.SIZES[sizeTool].map((s) => (
        <button key={s} className="icon-btn" aria-pressed={sizes[sizeTool] === s} aria-label={`${s}px`}
          onClick={() => { setSizes({ ...sizes, [sizeTool]: s }); setPop(null); }}>
          <span className="size-dot" style={{ width: Math.min(s, 26), height: Math.min(s, 26) }} />
        </button>
      ))}
    </div>
  );
  const anchor = (key: Pop, button: ReactNode, content: ReactNode) => (
    <span className="anchor" data-pop>{button}{pop === key && content}</span>
  );
  const swatches = tool === "hl" ? ink.HL_COLORS : ink.PEN_COLORS;

  const inkOf = (t: "pen" | "hl") => `var(--${t === "hl" ? "hl" : "ink"}-${colors[t]})`;

  return (
    <div className={page.pdf ? "editor on-pdf" : "editor"} style={page.pdf ? (PDF_INK as CSSProperties) : undefined}>
      <header className="topbar">
        <div className="tb-left">
          <button className="icon-btn" onClick={goLibrary} aria-label="กลับไปไลบรารี"><Icon name="back" /></button>
          <button className="ghost-btn nb-title" onClick={onRename} aria-label={`แก้ไขชื่อสมุด ${nb.title}`}><span>{nb.title}</span></button>
          {save.state === "saved" ? (
            // quiet ambient indicator: a small tick; text/buttons only while saving or on error
            <span className="save-pill saved" role="status" aria-label="บันทึกแล้ว" title="บันทึกแล้ว"><Icon name="check" /></span>
          ) : (
            <button className={`save-pill ${save.state}`} role="status" aria-live="polite" title={save.why}
              onClick={async () => save.state === "error" && !(await flush()) && setToast(`บันทึกไม่สำเร็จ: ${save.why}`)}>
              {save.state === "saving" ? "กำลังบันทึก..." : "บันทึกไม่สำเร็จ · ลองใหม่"}
            </button>
          )}
        </div>

        <div className="toolbar" role="toolbar" aria-label="เครื่องมือเขียน">
          <button className="icon-btn" aria-label="ย้อนกลับ (Undo)" disabled={!hh.undo.length} onClick={() => undoRedo(ink.undo)}><Icon name="undo" /></button>
          <button className="icon-btn" aria-label="ทำซ้ำ (Redo)" disabled={!hh.redo.length} onClick={() => undoRedo(ink.redo)}><Icon name="redo" /></button>
          <span className="sep" />
          {(["pen", "hl", "eraser"] as Tool[]).map((t) => (
            <span key={t} className="anchor" data-pop>
              <button className="nib-btn" aria-pressed={tool === t} aria-label={TOOL_LABEL[t]} onClick={() => pickTool(t)}>
                <Nib tool={t} color={t === "eraser" ? "" : inkOf(t)} />
              </button>
              {pop === `size:${t}` && sizePop()}
            </span>
          ))}
          {tool !== "eraser" && <span className="sep" />}
          {tool !== "eraser" && (
            // the only scrolling part of the capsule (narrow screens): popovers live outside it, so nothing is clipped
            <div className="swatches" ref={swatchRow}>
              {swatches.map((c) => (
                <button key={c} className="swatch" aria-pressed={colors[tool] === c} aria-label={`สี${COLOR_LABEL[c]}`}
                  onClick={() => setColors({ ...colors, [tool]: c })}>
                  <i style={{ background: `var(${tool === "hl" ? "--hl" : "--ink"}-${c})` }} />
                </button>
              ))}
            </div>
          )}
          <span className="sep" />
          {anchor("size",
            <button className="size-chip" aria-label={`ขนาด ${sizes[tool]}px`} onClick={() => setPop(pop === "size" ? null : "size")}>
              <span className={`size-dot ${tool}`} style={{ background: tool === "eraser" ? undefined : inkOf(tool) }} />{sizes[tool]}
            </button>,
            sizePop("right"),
          )}
        </div>

        <div className="tb-right">
          <button className="icon-btn" onClick={() => setDrawer(true)} aria-label={`รายการหน้า ${nb.current + 1}/${n}`}><Icon name="pages" /></button>
          {anchor("paper",
            <button className="icon-btn" aria-label="พื้นหลังกระดาษ" onClick={() => setPop(pop === "paper" ? null : "paper")}><Icon name="paper" /></button>,
            <div className="popover menu right" data-pop role="menu" aria-label={`พื้นหลังหน้า ${nb.current + 1}`}>
              <p className="menu-head">พื้นหลังหน้า {nb.current + 1}</p>
              {page.pdf && <p className="menu-note">หน้านี้ใช้พื้นหลัง PDF ต้นฉบับ</p>}
              {(Object.keys(BG_LABEL) as Bg[]).map((b) => (
                <button key={b} className="menu-item" aria-pressed={!page.pdf && page.bg === b} disabled={!!page.pdf}
                  onClick={() => { page.bg = b; localStorage.setItem(ink.LAST_BG_KEY, b); setPop(null); changed(); }}>{BG_LABEL[b]}</button>
              ))}
            </div>,
          )}
          <button className="icon-btn" aria-label="ส่งออก PDF" onClick={async () => { if (cur.current.id !== null) endDraw(); await flush(); onExport(); }}><Icon name="share" /></button>
          {anchor("more",
            <button className="icon-btn" aria-label="เมนูเพิ่มเติม" onClick={() => setPop(pop === "more" ? null : "more")}><Icon name="more" /></button>,
            <div className="popover menu right" data-pop role="menu">
              <button className="menu-item" onClick={toggleTheme}>{theme === "dark" ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด"}</button>
              <button className="menu-item switch" role="switch" aria-checked={fingerDraw} onClick={() => setFingerDraw(!fingerDraw)}>
                อนุญาตวาดด้วยนิ้ว <span className="track"><span /></span>
              </button>
              <button className="menu-item danger" onClick={() => { setPop(null); clearPage(); }}>ล้างเส้นทั้งหมดในหน้า {nb.current + 1}</button>
            </div>,
          )}
        </div>
      </header>

      <main className="viewport">
        <div className="stage">
          <canvas ref={canvas} aria-label={`หน้ากระดาษ ${nb.current + 1}`}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onPointerLeave={() => { if (cur.current.id === null && cur.current.eraser) { cur.current.eraser = null; draw(); } }} />
          <canvas ref={overlay} className="live" aria-hidden="true" />
        </div>
        <div className="dock" role="navigation" aria-label="ควบคุมหน้าและซูม">
          <span className="pencil-tag only-land"><Icon name="pencil" />{fingerDraw ? "นิ้ว + Pencil" : "Pencil"}</span>
          <span className="sep only-land" />
          <button className="icon-btn mono" onClick={fitView} aria-label="รีเซ็ตซูม">{Math.round(view.current.zoom * 100)}%</button>
          <span className="sep" />
          <button className="ghost-btn mono" aria-label={`หน้า ${nb.current + 1} จาก ${n} — เปิดรายการหน้า`} onClick={() => setDrawer(true)}>{nb.current + 1} / {n}</button>
          <button className="icon-btn accent" aria-label="เพิ่มหน้าใหม่" onClick={addPage}><Icon name="plus" /></button>
        </div>
      </main>

      {drawer && (
        <div className="drawer-backdrop" onClick={() => setDrawer(false)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label="หน้าในสมุด">
            <div className="drawer-head">
              <strong>หน้า ({n})</strong>
              <button className="icon-btn" aria-label="ปิด" onClick={() => setDrawer(false)}><Icon name="close" /></button>
            </div>
            <ol className="page-list">
              {nb.pages.map((p, i) => (
                <li key={i} className={i === nb.current ? "current" : undefined}>
                  <button className="thumb-btn" onClick={() => goPage(i)} aria-label={`ไปหน้า ${i + 1}`}>
                    <Thumb page={p} ver={`${ver}-${theme}`} />
                    <span className="mono">{i + 1}</span>
                  </button>
                  {i === nb.current && (
                    <button className="icon-btn danger" aria-label={`ลบหน้า ${i + 1}`} disabled={n === 1} onClick={deletePage}><Icon name="trash" /></button>
                  )}
                </li>
              ))}
            </ol>
            <button className="primary-btn" onClick={addPage}><Icon name="plus" />เพิ่มหน้าใหม่</button>
          </aside>
        </div>
      )}

      <dialog ref={dlg} className="confirm" onClose={() => setAsk(null)}>
        <form method="dialog">
          <p>{ask?.text}</p>
          <div className="actions">
            <button className="secondary-btn" value="cancel">ยกเลิก</button>
            <button className="destructive-btn" value="ok" onClick={() => ask?.run()}>{ask?.ok}</button>
          </div>
        </form>
      </dialog>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
