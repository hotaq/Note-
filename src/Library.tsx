import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import type { Notebook, Subject } from "./ink";
import { Icon, Thumb } from "./Editor";

const GENERAL: Subject = { id: "none", name: "ทั่วไป", color: "slate" }; // notebooks with no (or a deleted) subject
const rtf = new Intl.RelativeTimeFormat("th", { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
function ago(t: number) {
  const s = (t - Date.now()) / 1000;
  for (const [unit, sec] of UNITS) if (Math.abs(s) >= sec) return rtf.format(Math.round(s / sec), unit);
  return "เมื่อสักครู่";
}

// Native file picker (iPad: Files, Mac: Open dialog). The real <input> covers the button, so a tap opens it directly;
// cancelling the picker fires nothing (no error, AC-PDF-IMP-07)
export function PickPdf({ className, label, onFile, children }: { className: string; label?: string; onFile: (files: File[]) => void; children: ReactNode }) {
  return (
    <span className={`${className} pick`}>
      {children}
      <input type="file" accept="application/pdf,.pdf" aria-label={label}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // the same file can be picked again
          if (files.length) onFile(files);
        }} />
    </span>
  );
}

type Props = {
  subjects: Subject[];
  notebooks: Notebook[];
  filter: string;
  setFilter: (id: string) => void;
  theme: string;
  toggleTheme: () => void;
  onOpen: (id: string) => void;
  onNewNotebook: () => void;
  onImport: (files: File[]) => void;
  onEditNotebook: (nb: Notebook) => void;
  onExportNotebook: (nb: Notebook) => void;
  onDeleteNotebook: (nb: Notebook) => void;
  onNewSubject: () => void;
  onEditSubject: (s: Subject) => void;
  onDeleteSubject: (s: Subject) => void;
};

export default function Library(p: Props) {
  const [menu, setMenu] = useState<string | null>(null); // notebook id whose ⋯ menu is open
  const [drop, setDrop] = useState(false); // a file is dragged over the library
  useEffect(() => {
    const close = (e: PointerEvent) => !(e.target as Element).closest("[data-pop]") && setMenu(null);
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, []);

  const subjectOf = (n: Notebook) => p.subjects.find((s) => s.id === n.subjectId) ?? GENERAL;
  const count = (id: string) => p.notebooks.filter((n) => id === "all" || subjectOf(n).id === id).length;
  const filters = [{ id: "all", name: "สมุดทั้งหมด", color: "" }, ...p.subjects, ...(count("none") ? [GENERAL] : [])];
  const current = filters.find((f) => f.id === p.filter) ?? filters[0];
  const editable = p.subjects.find((s) => s.id === current.id);
  const visible = p.notebooks.filter((n) => current.id === "all" || subjectOf(n).id === current.id).sort((a, b) => b.updatedAt - a.updatedAt);
  const dot = (color: string) => <i className="dot" style={{ background: color ? `var(--subject-${color})` : "var(--text-secondary)" }} />;
  const totalPages = p.notebooks.reduce((sum, n) => sum + n.pages.length, 0);
  const themeBtn = (
    <button className="icon-btn" onClick={p.toggleTheme} aria-label={p.theme === "dark" ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด"}>
      <Icon name={p.theme === "dark" ? "sun" : "moon"} />
    </button>
  );
  const subjectActions = editable && (
    <>
      <button className="icon-btn" aria-label={`แก้ไขวิชา ${editable.name}`} onClick={() => p.onEditSubject(editable)}><Icon name="edit" /></button>
      <button className="icon-btn danger" aria-label={`ลบวิชา ${editable.name}`} onClick={() => p.onDeleteSubject(editable)}><Icon name="trash" /></button>
    </>
  );
  const newBtn = <button className="cta-btn" onClick={p.onNewNotebook}><Icon name="plus" />สมุดใหม่</button>;
  const importBtn = <PickPdf className="import-btn" label="นำเข้าไฟล์ PDF" onFile={p.onImport}><Icon name="import" /><span className="only-land">นำเข้า</span>PDF</PickPdf>;
  const files = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  const brand = <div className="brand"><span className="logo"><Icon name="pencil" /></span>CEDT Notes</div>;
  const meta = (n: Notebook) => {
    const s = subjectOf(n);
    return <p className="meta"><span className="subj">{dot(s.color)}{s.name}</span><span className="time"><span className="mid-dot">· </span>แก้ไข {ago(n.updatedAt)}</span></p>;
  };

  return (
    <div className="library">
      <aside className="sidebar only-land">
        {brand}
        <nav className="side-list" aria-label="รายวิชา">
          <p className="side-label">รายวิชา</p>
          {filters.map((f) => (
            <button key={f.id} className="side-item" aria-pressed={current.id === f.id} onClick={() => p.setFilter(f.id)}>
              {dot(f.color)}<span className="name">{f.name}</span><span className="count mono">{count(f.id)}</span>
            </button>
          ))}
          <button className="side-item add-subject" onClick={p.onNewSubject}><Icon name="plus" />เพิ่มรายวิชา</button>
        </nav>
        <div className="side-foot"><span>บันทึกบนเครื่อง · {totalPages} หน้า</span>{themeBtn}</div>
      </aside>

      <div className="lib-main"
        onDragOver={(e) => files(e) && (e.preventDefault(), setDrop(true))}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(false)}
        onDrop={(e) => files(e) && (e.preventDefault(), setDrop(false), p.onImport([...e.dataTransfer.files]))}>
        {drop && <div className="drop-zone">วางไฟล์ PDF เพื่อนำเข้า</div>}
        <header className="lib-top">
          <span className="only-port">{brand}</span>
          <h1 className="only-land">{current.id !== "all" && dot(current.color)}{current.name}<small>{visible.length} เล่ม · เรียงตามล่าสุด</small></h1>
          <div className="lib-actions">
            <span className="only-land">{subjectActions}</span>
            <span className="only-port">{themeBtn}</span>
            {importBtn}
            {newBtn}
          </div>
        </header>
        <nav className="chips only-port" aria-label="รายวิชา">
          {filters.map((f) => (
            <button key={f.id} className="chip" aria-pressed={current.id === f.id} onClick={() => p.setFilter(f.id)}>
              {dot(f.color)}{f.id === "all" ? "ทั้งหมด" : f.name} ({count(f.id)})
            </button>
          ))}
          <button className="chip add" onClick={p.onNewSubject}>+ วิชา</button>
          {subjectActions}
        </nav>

        {visible.length ? (
          <>
            <section aria-label="ทบทวนต่อล่าสุด">
              <h2 className="section-label">ทบทวนต่อล่าสุด</h2>
              <div className="continue">
                {visible.slice(0, 2).map((n) => (
                  <button key={n.id} className="continue-card" onClick={() => p.onOpen(n.id)} aria-label={`ทบทวนต่อ ${n.title} หน้า ${n.current + 1}`}>
                    <span className="mini"><Thumb page={n.pages[n.current]} ver={`${n.updatedAt}-${p.theme}`} width={54} /></span>
                    <span className="continue-text"><strong>{n.title}</strong>{meta(n)}</span>
                    <span className="page-tag mono">หน้า {n.current + 1}/{n.pages.length}</span>
                  </button>
                ))}
              </div>
            </section>
            <section aria-label="สมุดในคลัง">
              <h2 className="section-label">สมุดในคลัง</h2>
              <ul className="grid">
                {visible.map((n) => (
                  <li key={n.id} className="card" onClick={() => p.onOpen(n.id)}>
                    <button className="cover" aria-label={`เปิดสมุด ${n.title}`}>
                      <Thumb page={n.pages[0]} ver={`${n.updatedAt}-${p.theme}`} width={240} />
                      {n.pages.some((pg) => pg.pdf)
                        ? <span className="count-tag pdf mono">PDF · {n.pages.length} หน้า</span>
                        : <span className="count-tag mono">{n.pages.length} หน้า</span>}
                    </button>
                    <div className="card-meta">
                      <div className="card-text"><h3>{n.title}</h3>{meta(n)}</div>
                      <span className="anchor" data-pop onClick={(e) => e.stopPropagation()}>
                        <button className="icon-btn" aria-label={`เมนูสมุด ${n.title}`} onClick={() => setMenu(menu === n.id ? null : n.id)}><Icon name="more" /></button>
                        {menu === n.id && (
                          <div className="popover menu right up" role="menu">
                            <button className="menu-item" onClick={() => { setMenu(null); p.onEditNotebook(n); }}>เปลี่ยนชื่อ / ย้ายวิชา</button>
                            <button className="menu-item" onClick={() => { setMenu(null); p.onExportNotebook(n); }}>ส่งออก PDF</button>
                            <button className="menu-item danger" onClick={() => { setMenu(null); p.onDeleteNotebook(n); }}>ลบสมุด</button>
                          </div>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <div className="empty">
            <span className="empty-icon"><Icon name="book" /></span>
            <p>{current.id === "all" ? "ยังไม่มีสมุดโน้ต" : "ยังไม่มีสมุดโน้ตในวิชานี้"}</p>
            <div className="empty-actions">
              {importBtn}
              <button className="cta-btn" onClick={p.onNewNotebook}><Icon name="plus" />สร้างสมุดเล่มแรก</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
