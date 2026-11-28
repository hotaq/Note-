import { useEffect, useState } from "react";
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

type Props = {
  subjects: Subject[];
  notebooks: Notebook[];
  filter: string;
  setFilter: (id: string) => void;
  theme: string;
  toggleTheme: () => void;
  onOpen: (id: string) => void;
  onNewNotebook: () => void;
  onEditNotebook: (nb: Notebook) => void;
  onExportNotebook: (nb: Notebook) => void;
  onDeleteNotebook: (nb: Notebook) => void;
  onNewSubject: () => void;
  onEditSubject: (s: Subject) => void;
  onDeleteSubject: (s: Subject) => void;
};

export default function Library(p: Props) {
  const [menu, setMenu] = useState<string | null>(null); // notebook id whose ⋯ menu is open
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
  const themeBtn = (label: boolean) => (
    <button className="ghost-btn" onClick={p.toggleTheme} aria-label={p.theme === "dark" ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด"}>
      <Icon name={p.theme === "dark" ? "sun" : "moon"} />{label && (p.theme === "dark" ? "โหมดสว่าง" : "โหมดมืด")}
    </button>
  );
  const subjectActions = editable && (
    <>
      <button className="icon-btn" aria-label={`แก้ไขวิชา ${editable.name}`} onClick={() => p.onEditSubject(editable)}><Icon name="edit" /></button>
      <button className="icon-btn danger" aria-label={`ลบวิชา ${editable.name}`} onClick={() => p.onDeleteSubject(editable)}><Icon name="trash" /></button>
    </>
  );
  const newBtn = <button className="primary-btn" onClick={p.onNewNotebook}><Icon name="plus" />สมุดใหม่</button>;

  return (
    <div className="library">
      <aside className="sidebar only-land">
        <div className="brand"><span className="logo"><Icon name="pen" /></span>CEDT Notes</div>
        <nav className="side-list" aria-label="รายวิชา">
          {filters.map((f) => (
            <button key={f.id} className="side-item" aria-pressed={current.id === f.id} onClick={() => p.setFilter(f.id)}>
              {dot(f.color)}<span className="name">{f.name}</span><span className="count mono">{count(f.id)}</span>
            </button>
          ))}
        </nav>
        <button className="secondary-btn add-subject" onClick={p.onNewSubject}><Icon name="plus" />เพิ่มวิชา</button>
        <div className="side-foot">{themeBtn(true)}</div>
      </aside>

      <div className="lib-main">
        <header className="lib-top">
          <div className="brand only-port"><span className="logo"><Icon name="pen" /></span>CEDT Notes</div>
          <h1 className="only-land">{current.id !== "all" && dot(current.color)}{current.name}<span className="badge">{visible.length} สมุด</span></h1>
          <div className="lib-actions">
            <span className="only-land">{subjectActions}</span>
            <span className="only-port">{themeBtn(false)}</span>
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
        </nav>
        <div className="section-head only-port">
          <h2>{current.id === "all" ? "ทั้งหมด" : current.name} · {visible.length} สมุด</h2>
          <span>{subjectActions}</span>
        </div>

        {visible.length ? (
          <ul className="grid">
            {visible.map((n) => {
              const s = subjectOf(n);
              return (
                <li key={n.id} className="card" onClick={() => p.onOpen(n.id)}>
                  <button className="cover" aria-label={`เปิดสมุด ${n.title}`}>
                    <i className="spine" style={{ background: `var(--subject-${s.color})` }} />
                    <Thumb page={n.pages[0]} ver={`${n.updatedAt}-${p.theme}`} width={240} />
                  </button>
                  <div className="card-meta">
                    <div className="card-text">
                      <h3>{n.title}</h3>
                      <p><span className="subj">{dot(s.color)}{s.name}</span><span>{n.pages.length} หน้า</span><span>แก้ไข {ago(n.updatedAt)}</span></p>
                    </div>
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
              );
            })}
          </ul>
        ) : (
          <div className="empty">
            <span className="empty-icon"><Icon name="book" /></span>
            <p>{current.id === "all" ? "ยังไม่มีสมุดโน้ต" : "ยังไม่มีสมุดโน้ตในวิชานี้"}</p>
            <button className="primary-btn" onClick={p.onNewNotebook}><Icon name="plus" />สร้างสมุดเล่มแรก</button>
          </div>
        )}
      </div>
    </div>
  );
}
