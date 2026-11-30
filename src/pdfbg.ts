// Imported PDFs (spec §4.3–4.4): reading on import, page images on demand.
// pdf.js loads on first use (own chunk) and its worker is bundled, so this works offline.
// Legacy build: pdf.js supports it on Safari 18+, hence the app's minimum iOS 18.0. If it can't load (a chunk
// failing to load), import says so (PDF_ERR.engine) instead of calling the file damaged.
// ponytail: no CMaps / standard-font data / wasm (JPEG 2000) bundled — rare in lecture PDFs (embedded fonts);
// copy them from pdfjs-dist into public/ and pass cMapUrl/standardFontDataUrl/wasmUrl if a file renders wrong.
import workerSrc from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import * as db from "./db";
import * as ink from "./ink";
import type { PdfPageRef } from "./ink";

async function openPdf(data: Uint8Array, signal?: AbortSignal) {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs").catch(() => { throw new Error(ink.PDF_ERR.engine); });
  lib.GlobalWorkerOptions.workerSrc = workerSrc;
  const task = lib.getDocument({ data });
  signal?.addEventListener("abort", () => task.destroy());
  return task.promise;
}

// pdf.js paces on-screen rendering with requestAnimationFrame, which never fires in a hidden window (BUG-32); the
// "print" intent avoids it but drops annotations not flagged for printing (BUG-36). So while a page renders, a frame
// request runs at once when the window is hidden, else on the next frame or a timer (window hidden after asking).
let rendering = 0, realRaf = window.requestAnimationFrame;
function frameOrTimer(cb: FrameRequestCallback) {
  if (document.hidden) return queueMicrotask(() => cb(performance.now())), 0;
  let done = false;
  const go = (t: number) => { if (!done) done = true, cb(t); };
  setTimeout(() => go(performance.now()), 50);
  return realRaf(go);
}

// Page image at ≤2× the paper size (sharp at 100–200% zoom), capped at 5 MP for the WKWebView canvas limit
// ponytail: blurry beyond ~200% zoom; re-render the visible part at zoom if that matters
async function renderPage(page: PDFPageProxy): Promise<Blob> {
  const pt = page.getViewport({ scale: 1 }), [w] = ink.pdfPageSize(pt.width, pt.height);
  const s = Math.min((Math.min(devicePixelRatio || 1, 2) * w) / pt.width, Math.sqrt(5e6 / (pt.width * pt.height)));
  const viewport = page.getViewport({ scale: s }), canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  if (!rendering++) {
    realRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = frameOrTimer;
  }
  try {
    await page.render({ canvas, viewport }).promise;
    const blob = (type: string, q: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
    let out = await blob("image/webp", 0.86);
    if (out?.type !== "image/webp") out = await blob("image/jpeg", 0.88); // Safari can't encode WebP
    if (!out) throw new Error("แปลงหน้า PDF เป็นภาพไม่ได้");
    return out;
  } finally {
    if (!--rendering) window.requestAnimationFrame = realRaf;
    canvas.width = canvas.height = 0; // free the pixels now (iPad memory)
    page.cleanup();
  }
}

// ---- import: validate, read every page size, render the cover only (other pages are rendered when opened) ----
export async function readPdf(file: File, signal: AbortSignal, step: (text: string, at: number, of: number) => void) {
  if (file.size > ink.PDF_MAX_BYTES) throw new Error(ink.PDF_ERR.big(file.size)); // before reading it into memory
  step("กำลังตรวจสอบไฟล์ PDF...", 0, 1);
  if (!ink.isPdfHead(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) throw new Error(ink.PDF_ERR.bad);
  let doc: PDFDocumentProxy;
  try {
    doc = await openPdf(new Uint8Array(await file.arrayBuffer()), signal);
  } catch (e) {
    const err = e as Error;
    if (err?.message === ink.PDF_ERR.engine || /fake worker/i.test(err?.message)) throw new Error(ink.PDF_ERR.engine);
    throw new Error(err?.name === "PasswordException" ? ink.PDF_ERR.password : ink.PDF_ERR.bad);
  }
  try {
    const n = doc.numPages, sizes: [number, number][] = [];
    if (!n) throw new Error(ink.PDF_ERR.bad);
    if (n > ink.PDF_MAX_PAGES) throw new Error(ink.PDF_ERR.pages(n));
    let cover: Blob | null = null;
    for (let i = 1; i <= n; i++) {
      if (signal.aborted) throw new Error("cancelled");
      step(`กำลังอ่านโครงสร้างหน้า ${i} / ${n}...`, i, n + 1);
      const page = await doc.getPage(i), vp = page.getViewport({ scale: 1 });
      sizes.push(ink.pdfPageSize(vp.width, vp.height));
      if (i === 1) cover = await renderPage(page); // library cover + the page the editor opens on
      else page.cleanup();
    }
    step("กำลังสร้างพรีวิวและบันทึก...", n + 1, n + 1);
    return { sizes, cover: cover! };
  } finally {
    doc.loadingTask.destroy();
  }
}

// ---- page images: IndexedDB cache "pdf:<docId>:p:<i>", else rendered from the raw file and cached ----
export type PageImage = ImageBitmap | "loading" | "error";
type Want = { ref: PdfPageRef; cbs: Set<() => void>; pin: boolean };
let maxBitmaps = 5;
// Continuous scroll zoomed out can show more PDF pages than that: keep them all + 1 neighbour, so they don't evict
// each other in a loop (back to 5 as new pages come in once fewer are on screen)
export const keepAtLeast = (n: number) => void (maxBitmaps = Math.max(5, n));
const lru = new Map<string, ImageBitmap>(); // most recently used last
const queue = new Map<string, Want>(); // newest request is served first (fast page flips skip ahead)
const failed = new Set<string>();
let busy: [string, Want] | null = null;
let open: { id: string; doc: Promise<PDFDocumentProxy> } | null = null;
let gen = 0; // bumped by releaseAll: late results are dropped
const keyOf = (r: PdfPageRef) => `pdf:${r.docId}:p:${r.pageIndex}`;

// The page image if it is in memory; otherwise queues it and calls onReady once it has loaded (or failed).
// pin=false (thumbnails): onReady must paint right away; the bitmap is freed after it instead of staying in memory
export function pageImage(ref: PdfPageRef, onReady: () => void, pin = true): PageImage {
  const k = keyOf(ref), hit = lru.get(k);
  if (hit) {
    lru.delete(k);
    lru.set(k, hit);
    return hit;
  }
  if (failed.has(k)) return "error";
  if (busy?.[0] === k) {
    busy[1].cbs.add(onReady);
    busy[1].pin ||= pin;
  } else {
    const want = queue.get(k) ?? { ref, cbs: new Set(), pin };
    want.cbs.add(onReady);
    want.pin ||= pin;
    queue.delete(k); // re-insert as newest
    queue.set(k, want);
    pump();
  }
  return "loading";
}
// Export: a bitmap the caller owns and closes right after drawing (one page at a time, nothing kept, §4.4.5)
export async function ownBitmap(ref: PdfPageRef) {
  const hit = lru.get(keyOf(ref));
  return hit ? createImageBitmap(hit) : load(ref);
}
// Drop a listener (thumbnail gone, page changed); requests nobody waits for any more are cancelled
export function forget(cb: () => void) {
  for (const [k, w] of queue) if (w.cbs.delete(cb) && !w.cbs.size) queue.delete(k);
}

async function pump() {
  if (busy) return;
  while (queue.size) {
    const [k, want] = [...queue].pop()!, g = gen;
    queue.delete(k);
    busy = [k, want];
    try {
      const bmp = await load(want.ref);
      if (g !== gen) bmp.close();
      else {
        lru.set(k, bmp);
        for (const [old, b] of lru) if (lru.size > maxBitmaps) b.close(), lru.delete(old);
      }
    } catch (e) {
      if (g === gen) failed.add(k), console.error("PDF page", k, e); // else: released mid-load ("Transport destroyed"), expected
    }
    busy = null;
    for (const cb of want.cbs) cb();
    const bmp = lru.get(k);
    if (bmp && !want.pin) bmp.close(), lru.delete(k);
  }
}

async function load(ref: PdfPageRef) {
  const k = keyOf(ref), cached = await db.get(k);
  if (cached instanceof Blob) return createImageBitmap(cached);
  if (open?.id !== ref.docId) {
    open?.doc.then((d) => d.loadingTask.destroy(), () => {});
    const id = ref.docId;
    open = { id, doc: db.get(`pdf:${id}:raw`).then(async (raw) => {
      if (!(raw instanceof Blob)) throw new Error("ไม่พบไฟล์ PDF ต้นฉบับ");
      return openPdf(new Uint8Array(await raw.arrayBuffer()));
    }) };
  }
  const g = gen, img = await renderPage(await (await open.doc).getPage(ref.pageIndex + 1));
  if (g === gen) db.write([[k, img]]).catch(() => {}); // cache only: a failed write means rendering it again later
  return createImageBitmap(img);
}

// Leaving the editor: free every bitmap and the pdf.js document (worker memory)
export function releaseAll() {
  gen++;
  queue.clear();
  failed.clear();
  for (const b of lru.values()) b.close();
  lru.clear();
  open?.doc.then((d) => d.loadingTask.destroy(), () => {});
  open = null;
}
export const bitmapsInMemory = () => lru.size; // for tests (AC-PDF-IMP-10)
