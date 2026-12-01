// Shared mockup data + icons for the three v2 directions (a-ledger, b-highlighter, c-nib).
// Every direction renders its own markup and CSS; only the sample data, the query params and the icon
// geometry live here. All data below is SAMPLE data for the mockup (R-38): titles come from earlier
// app screenshots, subjects from the app's own seed list.
const q = new URLSearchParams(location.search);
const M = {
  screen: q.get("screen") || "library",
  state: q.get("state") || "ok", // ok | empty | loading | error
  dark: q.get("theme") === "dark",
  subjects: [
    { id: "math", name: "Math II", color: "#3b5bdb" },
    { id: "sig", name: "Signals & Systems", color: "#e8590c" },
    { id: "lab", name: "CEDT Lab", color: "#c2255c" },
    { id: "disc", name: "Discrete Math", color: "#099268" },
  ],
  books: [
    { title: "Week 05: Double Integrals & Polar", subj: "math", pages: 3, at: 2, when: "แก้ไข 10 นาทีที่แล้ว", paper: "ruled" },
    { title: "Lecture 7 Fourier Series", subj: "sig", pages: 24, at: 7, when: "แก้ไขเมื่อวาน", pdf: true },
    { title: "โจทย์ทบทวน Midterm: Partial Derivatives", subj: "math", pages: 5, at: 1, when: "แก้ไข 2 วันก่อน", paper: "grid" },
    { title: "Graph Theory สรุปบทที่ 3", subj: "disc", pages: 2, at: 1, when: "แก้ไข 28 พ.ย.", paper: "ruled" },
    { title: "Lab 3: Sampling", subj: "lab", pages: 4, at: 1, when: "แก้ไข 27 พ.ย.", paper: "blank" },
    { title: "สมุดจดทั่วไป", subj: null, pages: 1, at: 1, when: "แก้ไข 20 พ.ย.", paper: "ruled" },
  ],
  // copy for states: says what happened and the next action (R-27), no em dash (R-02)
  copy: {
    loading: "กำลังเปิดคลังสมุด…",
    emptyTitle: "ยังไม่มีสมุดโน้ต",
    emptyBody: "สร้างสมุดเปล่าเพื่อเริ่มจด หรือนำเข้าสไลด์ PDF แล้วเขียนทับได้เลย",
    errorTitle: "เปิดคลังสมุดไม่ได้",
    errorBody: "แอปอ่านที่เก็บข้อมูลในเครื่องไม่สำเร็จ กด “ลองใหม่” ก่อน ถ้ายังไม่ได้ ให้ปิดแอปแล้วเปิดใหม่",
    errorDetail: "[ตัวอย่างข้อความ error จากระบบ]",
    pageLoading: "กำลังโหลดหน้า 2…",
    pageError: "โหลดหน้า 2 ของ PDF ไม่สำเร็จ",
    pageErrorBody: "เส้นที่เขียนไว้ยังอยู่ครบ กดลองใหม่เพื่อโหลดสไลด์อีกครั้ง",
    saveError: "บันทึกไม่สำเร็จ · ลองใหม่",
  },
};
M.subjectOf = (b) => M.subjects.find((s) => s.id === b.subj) || { name: "ทั่วไป", color: "#495057" };
if (M.dark) document.documentElement.dataset.theme = "dark";
if (M.state === "empty") M.books = [];

// Icons are drawn for this app (stationery shapes), not imported from a library (R-04).
// Stroke weight, caps and joins come from each direction's CSS, so one geometry reads three ways.
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  pen: '<path d="M14.5 4.5l5 5L9 20H4v-5z"/><path d="M12.5 6.5l5 5"/>',
  hl: '<path d="M8 21h8"/><path d="M9.5 13.5L8 18h6l-1.5-4.5"/><path d="M9 13.5l6.5-10 3 2-6 9.5"/>',
  eraser: '<path d="M9 20h11"/><path d="M4 15l9-9 6 6-8 8H8z"/><path d="M8.5 10.5l6 6"/>',
  size: '<path d="M5 6.5h14" style="stroke-width:1"/><path d="M5 12h14" style="stroke-width:2.6"/><path d="M5 18h14" style="stroke-width:5;stroke-linecap:butt"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  share: '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M7 11H5v10h14V11h-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pdf: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/><path d="M12 11v6M9.5 14.5L12 17l2.5-2.5"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  retry: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  pencil: '<path d="M14.5 4.5l5 5L9 20H4v-5z"/>',
};
document.body.insertAdjacentHTML("afterbegin",
  `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(ICONS)
    .map(([n, p]) => `<symbol id="i-${n}" viewBox="0 0 24 24">${p}</symbol>`).join("")}</svg>`);
M.ic = (n) => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;

// Sample handwriting on page 1 (content, drawn in the direction's ink colours)
M.ink = (ink, red, blue, hl) => `<svg class="ink" viewBox="0 0 794 1123" aria-hidden="true">
  <path d="M90 150h330" stroke="${hl}" stroke-width="24" stroke-opacity=".55" stroke-linecap="round"/>
  <path d="M92 150q22-22 44 0t44 0 44 0 44 0 44 0 44 0 44 0" stroke="${ink}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <rect x="80" y="205" width="430" height="46" stroke="${red}" stroke-width="2.6" fill="none" rx="3"/>
  <path d="M96 229q24-22 48 0t48 0 48 0 48 0 48 0 48 0 48 0" stroke="${ink}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <path d="M110 380v150M90 455h430" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <path d="M110 455q45-115 90 0t90 0 90 0 90 0" stroke="${blue}" stroke-width="2.6" fill="none"/>
  <path d="M90 620h270M90 664h200" stroke="${ink}" stroke-width="2.6" stroke-linecap="round"/></svg>`;

// Honest label on every shot: this is a static mockup with sample data (R-38, R-35)
M.sampleTag = () => `<footer class="sample-tag">mockup · ข้อมูลตัวอย่าง</footer>`;
