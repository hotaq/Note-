import { useEffect, useRef, useState, type ReactNode } from "react";
import * as ink from "./ink";
import type { Bg, Notebook, Subject } from "./ink";
import * as db from "./db";
import Editor from "./Editor";
import Library from "./Library";
import "./App.css";

const THEME_KEY = "cedt-notes:theme";
export const SUBJECT_COLOR_LABEL: Record<string, string> = {
  blue: "ฟ้า", orange: "ส้ม", pink: "ชมพูจุฬา", green: "เขียว", purple: "ม่วง", slate: "เทา",
};
const BG_LABEL: Record<Bg, string> = { blank: "เปล่า", ruled: "เส้นบรรทัด", grid: "ตารางกริด" };

// Native <dialog>: opens on mount, Esc / form method="dialog" close it
function Dialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return <dialog ref={ref} className="confirm" onClose={onClose}>{children}</dialog>;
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
          onRename={() => setModal({ kind: "notebook", nb: open })} />
      ) : (
        <Library subjects={subjects} notebooks={notebooks} filter={filter} setFilter={setFilter} theme={theme} toggleTheme={toggleTheme}
          onOpen={setOpenId}
          onNewNotebook={() => setModal({ kind: "notebook" })}
          onEditNotebook={(nb) => setModal({ kind: "notebook", nb })}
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
