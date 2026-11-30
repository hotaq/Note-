import { useEffect, useRef, useState, type ReactNode } from "react";
import * as ink from "./ink";
import type { Notebook, Page, Subject } from "./ink";
import { invoke } from "@tauri-apps/api/core";
import * as db from "./db";
import { A4_PT, jpegPdf, pdfFileName } from "./pdf";
import * as pdfbg from "./pdfbg";
import Editor, { cssReader, drawPage, Icon, type Css } from "./Editor";
import Library, { PickPdf } from "./Library";
import { toaster } from "./toast";
import "./App.css";

const THEME_KEY = "cedt-notes:theme";
// The iPad app: Tauri on a touch screen (WKWebView on iPadOS reports a Mac user agent)
const IPAD = "__TAURI_INTERNALS__" in window && navigator.maxTouchPoints > 0;
export const SUBJECT_COLOR_LABEL: Record<string, string> = {
  blue: "ฟ้า", orange: "ส้ม", pink: "ชมพูจุฬา", green: "เขียว", purple: "ม่วง", slate: "เทา",
};

// Native <dialog>: opens on mount, Esc / form method="dialog" close it (Esc is ignored while busy)
function Dialog({ onClose, busy = false, children }: { onClose: () => void; busy?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  // A second Esc can't be cancelled (browser anti-abuse), so a dialog closed while busy is reopened
  return (
    <dialog ref={ref} className="confirm" onCancel={(e) => busy && e.preventDefault()}
      onClose={() => (busy ? ref.current?.showModal() : onClose())}>{children}</dialog>
  );
}

// ---- PDF export (spec §4.6): each page drawn with the editor's drawPage, embedded as a JPEG page of the same shape ----
const PDF_SCALE = 2;
// release: no editor is open (export from the library) → free pdf.js (document + worker) when done
async function renderPdf(pages: Page[], opts: { withBg: boolean; white: boolean; release: boolean }, onPage: (i: number) => void) {
  const light = document.createElement("div"); // [data-theme="light"] subtree: light ink/paper colors even in dark mode
  light.dataset.theme = "light";
  if (opts.white) document.body.append(light);
  try {
    const base = cssReader(opts.white ? light : undefined);
    const css: Css = opts.white ? (n) => (n === "--paper-bg" ? "#ffffff" : base(n)) : base;
    const c = document.createElement("canvas"), ctx = c.getContext("2d")!;
    const out = [];
    for (const [i, page] of pages.entries()) { // one page at a time (iPad memory)
      onPage(i + 1);
      await new Promise((r) => setTimeout(r)); // let the progress bar paint
      const [w, h] = ink.pageSize(page);
      const bg = page.pdf && await pdfbg.ownBitmap(page.pdf).catch(() => { throw new Error(`โหลดหน้า PDF ต้นฉบับ (หน้า ${i + 1}) ไม่ได้`); });
      c.width = Math.round(w * PDF_SCALE);
      c.height = Math.round(h * PDF_SCALE);
      ctx.setTransform(PDF_SCALE, 0, 0, PDF_SCALE, 0, 0);
      drawPage(ctx, opts.withBg ? page : { ...page, bg: "blank" }, css, null, bg || undefined);
      bg?.close(); // drawn: free it before the next page
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("แปลงหน้าเป็นภาพไม่ได้");
      out.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height, pt: [(w / ink.PAGE_W) * A4_PT[0], (h / ink.PAGE_H) * A4_PT[1]] });
    }
    return jpegPdf(out);
  } finally {
    light.remove();
    if (opts.release) pdfbg.releaseAll();
  }
}

// Tauri: Rust writes the file (Mac: native Save dialog, iPad: Files › On My iPad › CEDT Notes). Browser: a download.
// null = the user cancelled the Save dialog (nothing written).
async function savePdf(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<string | null> {
  if ("__TAURI_INTERNALS__" in window) {
    return invoke<string | null>("save_pdf", bytes, { headers: { "x-file-name": encodeURIComponent(name) } });
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return `ดาวน์โหลด ${name}`;
}

function ExportDialog({ nb, subjectName, release, onClose, onDone }: { nb: Notebook; subjectName: string; release: boolean; onClose: () => void; onDone: (msg: string) => void }) {
  const [scope, setScope] = useState<"all" | "current">("all");
  const [withBg, setWithBg] = useState(true);
  const [white, setWhite] = useState(true);
  const [name, setName] = useState(() => pdfFileName(subjectName, nb.title));
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState("");
  // after export, when sharing is possible; name: the saved file on iPad (native Share Sheet)
  const [done, setDone] = useState<{ msg: string; pdf: File | null; name?: string } | null>(null);
  const [exported, setExported] = useState(false); // labels only: "ปิด" / "ส่งออกอีกครั้ง" once a file was made
  useEffect(() => setDone(null), [scope, withBg, white, name]); // changed options: the exported file is stale, hide Share
  // what save_pdf accepts: no folders/illegal chars, no "..", no leading dot (hidden file), no trailing dot before ".pdf"
  const file = name.trim().replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, "_").replace(/\.{2,}/g, "_").replace(/^[.\s]+|[.\s]+$/g, ""); // "สรุป." must not become "สรุป..pdf"
  const ok = ink.validName(file, 80) && !progress;
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <button type="button" className="menu-item switch" role="switch" aria-checked={on} disabled={!!progress} onClick={() => set(!on)}>
      {label} <span className="track"><span /></span>
    </button>
  );
  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    const pages = scope === "all" ? nb.pages : [nb.pages[nb.current]];
    setError("");
    setDone(null);
    setProgress([0, pages.length]);
    try {
      const bytes = await renderPdf(pages, { withBg, white, release }, (i) => setProgress([i, pages.length]));
      const where = await savePdf(bytes, `${file}.pdf`);
      // iPad: save_pdf returns just the file name; the app's Documents folder is On My iPad › CEDT Notes in Files (#14)
      const shown = where && IPAD ? `Files › On My iPad › CEDT Notes › ${where}` : where;
      const msg = shown ? `ส่งออก PDF สำเร็จ — ${shown}` : "ยกเลิกการบันทึก — ยังไม่ได้เขียนไฟล์";
      const pdf = new File([bytes], `${file}.pdf`, { type: "application/pdf" });
      const shareable = IPAD ? !!where : !!navigator.canShare?.({ files: [pdf] }); // hidden when unsupported
      setProgress(null);
      setExported(true);
      if (where && !shareable) return onDone(msg);
      setDone({ msg, pdf: shareable ? pdf : null, name: IPAD && where ? where : undefined });
    } catch (err) {
      setError(`ส่งออกไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
      setProgress(null);
    }
  }
  return (
    <Dialog onClose={onClose} busy={!!progress}>
      <form onSubmit={run}>
        <h2>ส่งออก PDF</h2>
        <div className="field">ขอบเขตหน้า
          <div className="choices" role="radiogroup" aria-label="ขอบเขตหน้า">
            <button type="button" className="secondary-btn" role="radio" aria-checked={scope === "all"} disabled={!!progress} onClick={() => setScope("all")}>ทั้งสมุด ({nb.pages.length} หน้า)</button>
            <button type="button" className="secondary-btn" role="radio" aria-checked={scope === "current"} disabled={!!progress} onClick={() => setScope("current")}>เฉพาะหน้าปัจจุบัน (หน้า {nb.current + 1})</button>
          </div>
        </div>
        {toggle("รวมเส้นบรรทัด/ตารางกริด", withBg, setWithBg)}
        {toggle("ส่งออกเป็นกระดาษขาวเสมอ", white, setWhite)}
        <label className="field">ชื่อไฟล์
          <input value={name} maxLength={84} disabled={!!progress} onChange={(e) => setName(e.target.value)} />
        </label>
        {progress && (
          <div className="progress" role="status">
            <progress value={progress[0]} max={progress[1]} />กำลังสร้างหน้า {progress[0]} / {progress[1]}...
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {done && <p className="done" role="status">{done.msg}</p>}
        <div className="actions">
          <button type="button" className="secondary-btn" disabled={!!progress} onClick={onClose}>{exported ? "ปิด" : "ยกเลิก"}</button>
          {done?.pdf && (
            // share() is the first call in the click handler: a separate tap keeps the user gesture valid on iPad
            // iPad: native Share Sheet as a popover on this button (#13); elsewhere Web Share
            <button type="button" className="primary-btn" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setError("");
              (done.name ? invoke("share_pdf", { name: done.name, rect: [r.x, r.y, r.width, r.height] }) : navigator.share({ files: [done.pdf!] }))
                .catch((err: unknown) => {
                  const er = err instanceof Error ? err : new Error(String(err));
                  if (er.name !== "AbortError") setError(`แชร์ไม่สำเร็จ: ${er.message}`); // AbortError = user closed the sheet
                });
            }}><Icon name="share" />แชร์</button>
          )}
          <button className={done?.pdf ? "secondary-btn" : "primary-btn"} disabled={!ok}>{exported ? "ส่งออกอีกครั้ง" : "ส่งออก PDF"}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ---- PDF import (spec §3.2): progress with cancel, or the reason it failed ----
type Imp = { name: string; size: number; text?: string; at?: number; of?: number; committing?: boolean; error?: string };
function ImportDialog({ imp, onClose, onFile }: { imp: Imp; onClose: () => void; onFile: (files: File[]) => void }) {
  const size = imp.size >= 1048576 ? `${(imp.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(imp.size / 1024))} KB`;
  // Esc / ยกเลิก cancel the import (nothing is stored until the last step); locked only while committing
  return (
    <Dialog onClose={onClose} busy={!!imp.committing}>
      <form method="dialog">
        <h2>{imp.error ? "นำเข้า PDF ไม่สำเร็จ" : "กำลังนำเข้า PDF"}</h2>
        <p className="file-row"><span>{imp.name}</span><span className="mono">{size}</span></p>
        {imp.error ? <p className="error-box" role="alert">{imp.error}</p> : (
          <div className="progress stack" role="status"><progress value={imp.at} max={imp.of} />{imp.text}</div>
        )}
        <div className="actions">
          <button className="secondary-btn" disabled={imp.committing}>{imp.error ? "ปิด" : "ยกเลิก"}</button>
          {imp.error && <PickPdf className="primary-btn" onFile={onFile}>เลือกไฟล์อื่น</PickPdf>}
        </div>
      </form>
    </Dialog>
  );
}

function SubjectDialog({ subject, onSave, onClose }: { subject?: Subject; onSave: (name: string, color: string) => void; onClose: () => void }) {
  const [name, setName] = useState(subject?.name ?? "");
  const [color, setColor] = useState(subject?.color ?? "blue");
  const ok = ink.validName(name, 40);
  return (
    <Dialog onClose={onClose}>
      <form method="dialog" onSubmit={(e) => (ok ? onSave(name.trim(), color) : e.preventDefault())}>
        <h2>{subject ? "แก้ไขรายวิชา" : "เพิ่มรายวิชา"}</h2>
        <label className="field">ชื่อวิชา
          <input autoFocus value={name} maxLength={40} placeholder="เช่น Math II" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">สีประจำวิชา
          <div className="choices" role="radiogroup" aria-label="สีประจำวิชา">
            {ink.SUBJECT_COLORS.map((c) => (
              <button key={c} type="button" className="swatch" role="radio" aria-checked={color === c} aria-label={SUBJECT_COLOR_LABEL[c]} onClick={() => setColor(c)}>
                <i style={{ background: `var(--subject-${c})` }} />
              </button>
            ))}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="secondary-btn" onClick={onClose}>ยกเลิก</button>
          <button className="primary-btn" disabled={!ok}>บันทึก</button>
        </div>
      </form>
    </Dialog>
  );
}

// Rename / move only: new notebooks are created in one tap (Quick Create, no dialog)
type NbForm = { title: string; subjectId: string | null };
function NotebookDialog({ nb, subjects, onSave, onClose }: {
  nb: Notebook; subjects: Subject[]; onSave: (f: NbForm) => void; onClose: () => void;
}) {
  const [title, setTitle] = useState(nb.title);
  const [subjectId, setSubjectId] = useState(subjects.some((s) => s.id === nb.subjectId) ? nb.subjectId : null);
  const ok = ink.validName(title, 60);
  return (
    <Dialog onClose={onClose}>
      <form method="dialog" onSubmit={(e) => (ok ? onSave({ title: title.trim(), subjectId }) : e.preventDefault())}>
        <h2>เปลี่ยนชื่อ / ย้ายวิชา</h2>
        <label className="field">ชื่อสมุด
          <input autoFocus value={title} maxLength={60} placeholder="เช่น Week 05: Double Integrals" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">รายวิชา
          <select value={subjectId ?? ""} onChange={(e) => setSubjectId(e.target.value || null)}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="">ทั่วไป</option>
          </select>
        </label>
        <div className="actions">
          <button type="button" className="secondary-btn" onClick={onClose}>ยกเลิก</button>
          <button className="primary-btn" disabled={!ok}>บันทึก</button>
        </div>
      </form>
    </Dialog>
  );
}

type Modal =
  | { kind: "subject"; subject?: Subject }
  | { kind: "notebook"; nb: Notebook }
  | { kind: "export"; nb: Notebook }
  | { kind: "confirm"; text: string; ok: string; run: () => void };

export default function App() {
  const [data, setData] = useState<{ subjects: Subject[]; notebooks: Notebook[] } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all"); // "all" | "none" (ทั่วไป) | subject id
  const [theme, setThemeState] = useState(() => {
    const t = localStorage.getItem(THEME_KEY) ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = t;
    return t;
  });
  // Set the attribute before React renders: child effects (thumbnails, canvas) read CSS variables before parent effects run
  const setTheme = (t: string) => {
    document.documentElement.dataset.theme = t;
    setThemeState(t);
  };
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToastText] = useState("");
  const [setToast] = useState(() => toaster(setToastText));
  const creating = useRef(false); // Quick Create in flight: a second tap must not make a duplicate (BUG-29)
  const [imp, setImp] = useState<Imp | null>(null);
  const importing = useRef<AbortController | null>(null);
  const openNow = useRef<string | null>(null); // the notebook open right now (read after an await)

  useEffect(() => {
    db.load().then(setData, (e) => setLoadError(String(e)));
    // a file dropped anywhere else must not make the web view navigate to it (the app would be gone)
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  openNow.current = openId;
  if (loadError) return <p className="fatal" role="alert">เปิดที่เก็บข้อมูลไม่ได้: {loadError}</p>;
  if (!data) return null;
  const { subjects, notebooks } = data;

  const toggleTheme = () => {
    const t = theme === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, t);
    setTheme(t);
  };
  // Write first; only show the change once it is stored
  const persist = async (puts: [string, unknown][], dels: string[], apply: () => void) => {
    try {
      await db.write(puts, dels);
      apply();
      setData({ subjects: [...subjects], notebooks: [...notebooks] });
    } catch (e) {
      setToast(`บันทึกไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveSubject = (subject: Subject | undefined, name: string, color: string) => {
    const next = subject
      ? subjects.map((s) => (s.id === subject.id ? { ...s, name, color } : s))
      : [...subjects, { id: crypto.randomUUID(), name, color }];
    persist([["subjects", next]], [], () => subjects.splice(0, subjects.length, ...next));
  };
  const deleteSubject = (subject: Subject) => {
    const moved = notebooks.filter((n) => n.subjectId === subject.id);
    setModal({
      kind: "confirm",
      text: `ลบวิชา "${subject.name}"? ${moved.length ? `สมุด ${moved.length} เล่มในวิชานี้จะย้ายไปหมวด "ทั่วไป" (ไม่ถูกลบ)` : "ไม่มีสมุดในวิชานี้"}`,
      ok: "ลบวิชา",
      run: () =>
        persist(
          [["subjects", subjects.filter((s) => s.id !== subject.id)], ...moved.map((n): [string, unknown] => [db.nbKey(n.id), { ...n, subjectId: null }])],
          [],
          () => {
            subjects.splice(subjects.indexOf(subject), 1);
            for (const n of moved) n.subjectId = null;
            if (filter === subject.id) setFilter("all");
          },
        ),
    });
  };
  // Quick Create (AC-QCR-01..03): filtered subject, auto title, last paper; stored before the editor opens
  const quickCreate = async () => {
    // an editor already opened by an earlier tap (React hasn't drawn it yet): this tap is late, not a new notebook (BUG-39)
    if (creating.current || openNow.current !== null) return;
    creating.current = true;
    const subject = subjects.find((s) => s.id === filter) ?? null; // "all" / "none" (ทั่วไป) → no subject
    const title = ink.autoTitle(subject?.name ?? null, notebooks.map((n) => n.title));
    const created = ink.newNotebook(crypto.randomUUID(), title, subject?.id ?? null, ink.parseBg(localStorage.getItem(ink.LAST_BG_KEY)));
    await persist([[db.nbKey(created.id), created]], [], () => {
      notebooks.push(created);
      if (openNow.current === null) setOpenId((openNow.current = created.id)); // the user opened another notebook meanwhile: stay there (#11)
    });
    creating.current = false;
  };
  // Import PDF (AC-PDF-IMP-02..08): always a new notebook, 1 PDF page = 1 page, filtered subject, title from the file.
  // The file, the cover image and the notebook are written in one transaction: cancel / failure leave nothing behind.
  const importPdf = async (files: File[]) => {
    const file = files[0];
    if (!file || (importing.current && !importing.current.signal.aborted)) return;
    if (files.length > 1) setToast(`นำเข้าทีละ 1 ไฟล์ — กำลังเปิด ${file.name}`);
    const job = (importing.current = new AbortController()), base = { name: file.name, size: file.size };
    setImp(base);
    try {
      const { sizes, cover } = await pdfbg.readPdf(file, job.signal, (text, at, of) => !job.signal.aborted && setImp({ ...base, text, at, of }));
      if (job.signal.aborted) return;
      const subject = subjects.find((s) => s.id === filter) ?? null, docId = crypto.randomUUID();
      const nb = ink.newNotebook(crypto.randomUUID(), ink.pdfTitle(file.name, notebooks.map((n) => n.title)), subject?.id ?? null);
      nb.pages = sizes.map(([w, h], pageIndex) => ({ bg: "blank", strokes: [], w, h, pdf: { docId, pageIndex } }));
      setImp({ ...base, text: "กำลังสร้างพรีวิวและบันทึก...", at: 1, of: 1, committing: true });
      await db.write([[`pdf:${docId}:raw`, file], [`pdf:${docId}:p:0`, cover], [db.nbKey(nb.id), nb]]);
      notebooks.push(nb);
      setData({ subjects, notebooks: [...notebooks] });
      setOpenId(nb.id);
      setImp(null);
    } catch (e) {
      if (job.signal.aborted) return;
      const quota = (e as Error)?.name === "QuotaExceededError";
      setImp({ ...base, error: quota ? ink.PDF_ERR.quota : e instanceof Error ? e.message : String(e) });
    } finally {
      if (importing.current === job) importing.current = null;
    }
  };
  const closeImport = () => {
    importing.current?.abort();
    setImp(null);
  };
  const saveNotebook = (nb: Notebook, f: NbForm) => {
    const updated = { ...nb, title: f.title, subjectId: f.subjectId, updatedAt: Date.now() };
    persist([[db.nbKey(nb.id), updated]], [], () => Object.assign(nb, updated)); // same object the editor holds
  };
  const deleteNotebook = (nb: Notebook) =>
    setModal({
      kind: "confirm",
      text: `ลบสมุด "${nb.title}" (${nb.pages.length} หน้า)? ย้อนกลับไม่ได้`,
      ok: "ลบสมุด",
      run: async () => {
        try {
          await db.deleteNotebook(nb.id, notebooks.filter((n) => n !== nb)); // + its PDF files (AC-PDF-IMP-06)
          notebooks.splice(notebooks.indexOf(nb), 1);
          db.dropPending(nb.id); // a stale unload stash must not bring it back
          setData({ subjects, notebooks: [...notebooks] });
        } catch (e) {
          setToast(`บันทึกไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
    });

  const open = notebooks.find((n) => n.id === openId);
  const closeModal = () => setModal(null);

  return (
    <>
      {open ? (
        <Editor key={open.id} nb={open} theme={theme} toggleTheme={toggleTheme}
          save={db.saveNotebook} stash={db.stashPending}
          onBack={() => { setOpenId(null); setData({ subjects, notebooks: [...notebooks] }); }}
          onRename={() => setModal({ kind: "notebook", nb: open })}
          onExport={() => setModal({ kind: "export", nb: open })} />
      ) : (
        <Library subjects={subjects} notebooks={notebooks} filter={filter} setFilter={setFilter} theme={theme} toggleTheme={toggleTheme}
          onOpen={setOpenId}
          onNewNotebook={quickCreate}
          onImport={importPdf}
          onEditNotebook={(nb) => setModal({ kind: "notebook", nb })}
          onExportNotebook={(nb) => setModal({ kind: "export", nb })}
          onDeleteNotebook={deleteNotebook}
          onNewSubject={() => setModal({ kind: "subject" })}
          onEditSubject={(subject) => setModal({ kind: "subject", subject })}
          onDeleteSubject={deleteSubject} />
      )}

      {modal?.kind === "subject" && (
        <SubjectDialog subject={modal.subject} onClose={closeModal} onSave={(name, color) => saveSubject(modal.subject, name, color)} />
      )}
      {modal?.kind === "notebook" && (
        <NotebookDialog nb={modal.nb} subjects={subjects} onClose={closeModal} onSave={(f) => saveNotebook(modal.nb, f)} />
      )}
      {modal?.kind === "export" && (
        <ExportDialog nb={modal.nb} subjectName={subjects.find((s) => s.id === modal.nb.subjectId)?.name ?? "ทั่วไป"} release={!open}
          onClose={closeModal} onDone={(msg) => { closeModal(); setToast(msg); }} />
      )}
      {modal?.kind === "confirm" && (
        <Dialog onClose={closeModal}>
          <form method="dialog">
            <p>{modal.text}</p>
            <div className="actions">
              <button className="secondary-btn" value="cancel">ยกเลิก</button>
              <button className="destructive-btn" value="ok" onClick={modal.run}>{modal.ok}</button>
            </div>
          </form>
        </Dialog>
      )}
      {imp && <ImportDialog imp={imp} onClose={closeImport} onFile={importPdf} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
