import { useEffect, useRef, useState, type ReactNode } from "react";
import * as ink from "./ink";
import type { Bg, Notebook, Page, Subject } from "./ink";
import { invoke } from "@tauri-apps/api/core";
import * as db from "./db";
import { jpegPdf, pdfFileName } from "./pdf";
import Editor, { cssReader, drawPage, Icon, type Css } from "./Editor";
import Library from "./Library";
import "./App.css";

const THEME_KEY = "cedt-notes:theme";
export const SUBJECT_COLOR_LABEL: Record<string, string> = {
  blue: "ฟ้า", orange: "ส้ม", pink: "ชมพูจุฬา", green: "เขียว", purple: "ม่วง", slate: "เทา",
};
const BG_LABEL: Record<Bg, string> = { blank: "เปล่า", ruled: "เส้นบรรทัด", grid: "ตารางกริด" };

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

// ---- PDF export (spec §4.6): each page drawn with the editor's drawPage, embedded as a JPEG on an A4 page ----
const PDF_SCALE = 2;
async function renderPdf(pages: Page[], opts: { withBg: boolean; white: boolean }, onPage: (i: number) => void) {
  const light = document.createElement("div"); // [data-theme="light"] subtree: light ink/paper colors even in dark mode
  light.dataset.theme = "light";
  if (opts.white) document.body.append(light);
  try {
    const base = cssReader(opts.white ? light : undefined);
    const css: Css = opts.white ? (n) => (n === "--paper-bg" ? "#ffffff" : base(n)) : base;
    const c = document.createElement("canvas");
    c.width = Math.round(ink.PAGE_W * PDF_SCALE);
    c.height = Math.round(ink.PAGE_H * PDF_SCALE);
    const ctx = c.getContext("2d")!;
    const out = [];
    for (const [i, page] of pages.entries()) {
      onPage(i + 1);
      await new Promise((r) => setTimeout(r)); // let the progress bar paint
      ctx.setTransform(PDF_SCALE, 0, 0, PDF_SCALE, 0, 0);
      drawPage(ctx, opts.withBg ? page : { ...page, bg: "blank" }, css);
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("แปลงหน้าเป็นภาพไม่ได้");
      out.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height });
    }
    return jpegPdf(out);
  } finally {
    light.remove();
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

function ExportDialog({ nb, subjectName, onClose, onDone }: { nb: Notebook; subjectName: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [scope, setScope] = useState<"all" | "current">("all");
  const [withBg, setWithBg] = useState(true);
  const [white, setWhite] = useState(true);
  const [name, setName] = useState(() => pdfFileName(subjectName, nb.title));
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ msg: string; pdf: File | null } | null>(null); // after export, when sharing is possible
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
      const bytes = await renderPdf(pages, { withBg, white }, (i) => setProgress([i, pages.length]));
      const where = await savePdf(bytes, `${file}.pdf`);
      const msg = where ? `ส่งออก PDF สำเร็จ — ${where}` : "ยกเลิกการบันทึก — ยังไม่ได้เขียนไฟล์";
      const pdf = new File([bytes], `${file}.pdf`, { type: "application/pdf" });
      const shareable = !!navigator.canShare?.({ files: [pdf] }); // hidden when unsupported
      setProgress(null);
      setExported(true);
      if (where && !shareable) return onDone(msg);
      setDone({ msg, pdf: shareable ? pdf : null });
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
            <button type="button" className="primary-btn" onClick={() => (setError(""), navigator.share({ files: [done.pdf!] })).catch((e: Error) => {
              if (e.name !== "AbortError") setError(`แชร์ไม่สำเร็จ: ${e.message}`); // AbortError = user closed the sheet
            })}><Icon name="share" />แชร์</button>
          )}
          <button className={done?.pdf ? "secondary-btn" : "primary-btn"} disabled={!ok}>{exported ? "ส่งออกอีกครั้ง" : "ส่งออก PDF"}</button>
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

type NbForm = { title: string; subjectId: string | null; bg: Bg };
function NotebookDialog({ nb, subjects, defaultSubject, onSave, onClose }: {
  nb?: Notebook; subjects: Subject[]; defaultSubject: string | null; onSave: (f: NbForm) => void; onClose: () => void;
}) {
  const [title, setTitle] = useState(nb?.title ?? "");
  const [subjectId, setSubjectId] = useState(nb ? (subjects.some((s) => s.id === nb.subjectId) ? nb.subjectId : null) : defaultSubject);
  const [bg, setBg] = useState<Bg>("grid");
  const ok = ink.validName(title, 60);
  return (
    <Dialog onClose={onClose}>
      <form method="dialog" onSubmit={(e) => (ok ? onSave({ title: title.trim(), subjectId, bg }) : e.preventDefault())}>
        <h2>{nb ? "เปลี่ยนชื่อ / ย้ายวิชา" : "สร้างสมุดใหม่"}</h2>
        <label className="field">ชื่อสมุด
          <input autoFocus value={title} maxLength={60} placeholder="เช่น Week 05: Double Integrals" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">รายวิชา
          <select value={subjectId ?? ""} onChange={(e) => setSubjectId(e.target.value || null)}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="">ทั่วไป</option>
          </select>
        </label>
        {!nb && (
          <div className="field">พื้นหลังกระดาษเริ่มต้น
            <div className="choices" role="radiogroup" aria-label="พื้นหลังกระดาษ">
              {(Object.keys(BG_LABEL) as Bg[]).map((b) => (
                <button key={b} type="button" className="secondary-btn" role="radio" aria-checked={bg === b} onClick={() => setBg(b)}>{BG_LABEL[b]}</button>
              ))}
            </div>
          </div>
        )}
        <div className="actions">
          <button type="button" className="secondary-btn" onClick={onClose}>ยกเลิก</button>
          <button className="primary-btn" disabled={!ok}>{nb ? "บันทึก" : "สร้างสมุด"}</button>
        </div>
      </form>
    </Dialog>
  );
}

type Modal =
  | { kind: "subject"; subject?: Subject }
  | { kind: "notebook"; nb?: Notebook }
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
  const [toast, setToast] = useState("");

  useEffect(() => {
    db.load().then(setData, (e) => setLoadError(String(e)));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2800);
    return () => clearTimeout(t);
  }, [toast]);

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
  const saveNotebook = (nb: Notebook | undefined, f: NbForm) => {
    if (!nb) {
      const created = ink.newNotebook(crypto.randomUUID(), f.title, f.subjectId, f.bg);
      return persist([[db.nbKey(created.id), created]], [], () => {
        notebooks.push(created);
        setOpenId(created.id);
      });
    }
    const updated = { ...nb, title: f.title, subjectId: f.subjectId, updatedAt: Date.now() };
    persist([[db.nbKey(nb.id), updated]], [], () => Object.assign(nb, updated)); // same object the editor holds
  };
  const deleteNotebook = (nb: Notebook) =>
    setModal({
      kind: "confirm",
      text: `ลบสมุด "${nb.title}" (${nb.pages.length} หน้า)? ย้อนกลับไม่ได้`,
      ok: "ลบสมุด",
      run: () => persist([], [db.nbKey(nb.id)], () => {
        notebooks.splice(notebooks.indexOf(nb), 1);
        db.dropPending(nb.id); // a stale unload stash must not bring it back
      }),
    });

  const open = notebooks.find((n) => n.id === openId);
  const closeModal = () => setModal(null);

  return (
    <>
      {open ? (
        <Editor key={open.id} nb={open} subject={subjects.find((s) => s.id === open.subjectId)} theme={theme} toggleTheme={toggleTheme}
          save={db.saveNotebook} stash={db.stashPending}
          onBack={() => { setOpenId(null); setData({ subjects, notebooks: [...notebooks] }); }}
          onRename={() => setModal({ kind: "notebook", nb: open })}
          onExport={() => setModal({ kind: "export", nb: open })} />
      ) : (
        <Library subjects={subjects} notebooks={notebooks} filter={filter} setFilter={setFilter} theme={theme} toggleTheme={toggleTheme}
          onOpen={setOpenId}
          onNewNotebook={() => setModal({ kind: "notebook" })}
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
        <NotebookDialog nb={modal.nb} subjects={subjects} onClose={closeModal} onSave={(f) => saveNotebook(modal.nb, f)}
          defaultSubject={subjects.some((s) => s.id === filter) ? filter : null} />
      )}
      {modal?.kind === "export" && (
        <ExportDialog nb={modal.nb} subjectName={subjects.find((s) => s.id === modal.nb.subjectId)?.name ?? "ทั่วไป"}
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
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
