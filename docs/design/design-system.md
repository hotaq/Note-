# ระบบการออกแบบ CEDT Notes (Design System)

> มาตรฐานสี ฟอนต์ ระยะห่าง และคอมโพเนนต์ในรูปแบบ **CSS Variables** สำหรับ `Dev` นำไปใช้ตรงใน React + Plain CSS (ไม่ต้องลง UI library เพิ่ม)

---

## 1. หลักการออกแบบ (Design Principles)

1. **Paper First, Chrome Quiet**: UI รอบนอกใช้โทนกลางนุ่มตา (Warm Neutral ใน Light Mode, Deep Slate ใน Dark Mode) เพื่อให้ "กระดาษและลายมือ" เด่นที่สุดขณะเรียนหรือทำโจทย์
2. **Thumb & Pencil Ergonomics**: ทุกปุ่มแตะต้องมีพื้นที่สัมผัส **≥ 44×44px**, จัดวางเครื่องมือด้านบนเพื่อเปิดพื้นที่ด้านล่างและขอบขวาให้วางข้อมือได้สบาย
3. **Academic Clarity**: รองรับการแยกวิชาด้วยสีประจำวิชา (Subject Accent) ที่แยกแยะได้ไว และใช้สีหมึกที่ปรับตัวอัตโนมัติระหว่าง Light/Dark Mode
4. **Native iPadOS Feel on Web Tech**: ใช้ System Font (`-apple-system`), frosted glass (`backdrop-filter: blur(16px)`), ขอบโค้งนุ่มนวล และ transition สั้นกระชับ (`150ms–220ms`)

---

## 2. Design Tokens (CSS Variables)

`Dev` สามารถคัดลอกบล็อกนี้ไปวางใน `src/styles/tokens.css` และ import ที่ `main.tsx` ได้ทันที

```css
:root {
  /* ===== Brand & Accent ===== */
  --color-accent: #2563eb;           /* Primary Blue */
  --color-accent-hover: #1d4ed8;
  --color-accent-soft: rgba(37, 99, 235, 0.12);
  --color-accent-contrast: #ffffff;

  /* ===== Semantic Status ===== */
  --color-success: #16a34a;
  --color-success-soft: rgba(22, 163, 74, 0.12);
  --color-warning: #d97706;
  --color-warning-soft: rgba(217, 119, 6, 0.12);
  --color-danger: #dc2626;
  --color-danger-hover: #b91c1c;
  --color-danger-soft: rgba(220, 38, 38, 0.12);

  /* ===== Surfaces (Light Mode) ===== */
  --bg-app: #f5f5f7;                 /* พื้นหลังหลักหน้าไลบรารี */
  --bg-sidebar: #eceef2;             /* Sidebar ด้านซ้าย */
  --bg-surface: #ffffff;             /* การ์ด, Modal, Popover */
  --bg-surface-elevated: rgba(255, 255, 255, 0.88); /* Top bar / Floating toolbar */
  --bg-surface-hover: #f0f2f5;
  --bg-canvas-backdrop: #e5e7ec;     /* พื้นหลังรอบแผ่นกระดาษ */

  /* ===== Paper & Templates (Light Mode) ===== */
  --paper-bg: #fffefb;               /* กระดาษขาวนวลลดแสงจ้า */
  --paper-shadow: 0 4px 20px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.05);
  --paper-rule-line: #d8e1ec;        /* เส้นบรรทัด (Ruled) */
  --paper-margin-line: #f3c4c4;      /* เส้นกั้นหน้า (Margin สีแดงอ่อน) */
  --paper-grid-line: #e2e7ef;        /* เส้นตารางย่อย (Grid) */
  --paper-grid-major: #cbd5e1;       /* เส้นตารางหลักทุก 5 ช่อง */

  /* ===== Text & Borders (Light Mode) ===== */
  --text-primary: #111827;
  --text-secondary: #4b5563;
  --text-tertiary: #848d9c;
  --border-subtle: rgba(15, 23, 42, 0.08);
  --border-strong: rgba(15, 23, 42, 0.16);

  /* ===== Ink Palette: Pen (Light Mode) ===== */
  --ink-primary: #1a1d24;            /* ดำถ่าน (สลับเป็นขาวใน Dark Mode) */
  --ink-blue: #1d4ed8;               /* น้ำเงินปากกาลูกลื่น */
  --ink-red: #dc2626;                /* แดงตรวจคำตอบ/เน้นสูตร */
  --ink-green: #15803d;              /* เขียวโน้ตเสริม */
  --ink-purple: #7c3aed;             /* ม่วงอธิบายกราฟ/สัญญาณ */

  /* ===== Ink Palette: Highlighter (ใช้คู่กับ opacity 0.32) ===== */
  --hl-yellow: #facc15;
  --hl-green: #4ade80;
  --hl-pink: #f472b6;
  --hl-cyan: #38bdf8;

  /* ===== Subject Accent Colors (ปกสมุด & จุดสีวิชา) ===== */
  --subject-blue: #2563eb;           /* เช่น Math II */
  --subject-orange: #ea580c;         /* เช่น Signals & Systems */
  --subject-pink: #db2777;           /* เช่น CEDT / Chula Pink */
  --subject-green: #059669;          /* เช่น Discrete Math */
  --subject-purple: #7c3aed;         /* เช่น Data Structures */
  --subject-slate: #475569;          /* เช่น ทั่วไป / อื่น ๆ */

  /* ===== Typography ===== */
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Thai", "Helvetica Neue", "Noto Sans Thai", sans-serif;
  --font-display: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Thai", "Noto Sans Thai", sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, monospace;

  --text-xs: 12px;
  --text-sm: 14px;
  --text-md: 16px;
  --text-lg: 18px;
  --text-xl: 22px;
  --text-2xl: 26px;

  --leading-tight: 1.25;
  --leading-normal: 1.45;

  /* ===== Spacing (4px base grid) ===== */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;

  /* ===== Border Radius ===== */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-xl: 20px;
  --radius-pill: 9999px;

  /* ===== Shadows & Blur ===== */
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
  --shadow-md: 0 6px 20px rgba(15, 23, 42, 0.10);
  --shadow-lg: 0 16px 40px rgba(15, 23, 42, 0.18);
  --blur-glass: blur(16px);

  /* ===== Layout & Touch Targets ===== */
  --touch-min: 44px;                 /* ขั้นต่ำของ iPadOS HIG */
  --topbar-height: 56px;
  --toolbar-height: 56px;
  --sidebar-width: 260px;
  --drawer-width: 280px;
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);

  /* ===== Z-Index Layers ===== */
  --z-canvas: 1;
  --z-floating-pill: 20;
  --z-topbar: 30;
  --z-toolbar: 40;
  --z-drawer: 50;
  --z-popover: 60;
  --z-modal: 70;
  --z-toast: 80;

  /* ===== Motion ===== */
  --ease-standard: cubic-bezier(0.2, 0.8, 0.2, 1);
  --dur-fast: 140ms;
  --dur-normal: 220ms;
}

/* ===== Dark Mode Tokens ===== */
[data-theme="dark"] {
  --color-accent: #60a5fa;
  --color-accent-hover: #3b82f6;
  --color-accent-soft: rgba(96, 165, 250, 0.18);
  --color-accent-contrast: #0b1120;

  --color-success: #4ade80;
  --color-success-soft: rgba(74, 222, 128, 0.16);
  --color-warning: #fbbf24;
  --color-warning-soft: rgba(251, 191, 36, 0.16);
  --color-danger: #f87171;
  --color-danger-hover: #ef4444;
  --color-danger-soft: rgba(248, 113, 113, 0.16);

  --bg-app: #0f1117;
  --bg-sidebar: #161922;
  --bg-surface: #1d212d;
  --bg-surface-elevated: rgba(29, 33, 45, 0.88);
  --bg-surface-hover: #262b3a;
  --bg-canvas-backdrop: #0b0d13;

  --paper-bg: #1c1e26;               /* กระดาษมืดสบายตา ไม่ดำสนิท */
  --paper-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  --paper-rule-line: #2c3140;
  --paper-margin-line: #5b313a;
  --paper-grid-line: #272b38;
  --paper-grid-major: #373d50;

  --text-primary: #f3f4f6;
  --text-secondary: #a1a8b8;
  --text-tertiary: #6d7588;
  --border-subtle: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.16);

  /* Ink adapted for Dark Paper */
  --ink-primary: #f1f3f7;            /* สลับจากดำเป็นขาวนวลอัตโนมัติ */
  --ink-blue: #60a5fa;
  --ink-red: #f87171;
  --ink-green: #4ade80;
  --ink-purple: #c084fc;

  --hl-yellow: #fde047;
  --hl-green: #4ade80;
  --hl-pink: #f472b6;
  --hl-cyan: #38bdf8;

  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3);
  --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.45);
  --shadow-lg: 0 20px 48px rgba(0, 0, 0, 0.6);
}
```

---

## 3. สเปกฟอนต์และลำดับชั้นข้อมูล (Typography Scale)

| บทบาท | Token | น้ำหนัก | ตัวอย่างการใช้งาน |
|---|---|---|---|
| Page Title | `--text-2xl` (26px) | 700 | ชื่อวิชาบนหัวหน้าไลบรารี (`Math II`) |
| Section / Modal Title | `--text-xl` (22px) | 600 | หัวข้อ Modal (`สร้างสมุดใหม่`, `ส่งออก PDF`) |
| Notebook Title (Editor) | `--text-lg` (18px) | 600 | ชื่อสมุดบน Top Bar หน้าเขียน |
| Card Title / Sidebar Item | `--text-md` (16px) | 500–600 | ชื่อสมุดในการ์ด, ชื่อวิชาใน Sidebar |
| Body / Button / Control | `--text-sm` (14px) | 500 | ป้ายปุ่ม, เมนู Popover, ป้ายสถานะ |
| Meta / Caption | `--text-xs` (12px) | 400–500 | จำนวนหน้า, เวลาแก้ไขล่าสุด, เลขหน้าใน Drawer |
| Numeric / Zoom | `--font-mono` (`13px`) | 500 | `100%`, `3 / 12`, `tabular-nums` |

---

## 4. สเปกคอมโพเนนต์ (Component Specifications)

### 4.1 ปุ่ม (Buttons)
- **กฎเหล็ก**: ปุ่มทุกชนิดต้องมี `min-height: var(--touch-min)` (`44px`) และ `min-width: var(--touch-min)` (`44px`) เสมอ พร้อมระยะห่างระหว่างปุ่มที่ติดกันอย่างน้อย `var(--space-2)` (`8px`)
- **Primary Button**: พื้นหลัง `--color-accent`, ข้อความ `--color-accent-contrast`, padding `0 18px`, radius `--radius-md` (`12px`), font-weight `600`
- **Secondary / Ghost Button**: พื้นหลังโปร่งใส (hover/active `--bg-surface-hover`), ขอบ `1px solid var(--border-subtle)` (สำหรับ Secondary), ข้อความ `--text-primary`
- **Destructive Button**: พื้นหลัง `--color-danger`, ข้อความ `#ffffff` (ใน Dialog ยืนยันลบ) หรือข้อความ `--color-danger` บนพื้นหลังโปร่งใส (ในเมนู Popover)
- **Icon Button**: ขนาด `44×44px`, ไอคอน SVG ภายในขนาด `20–22px` (`stroke-width: 1.8`, `stroke-linecap: round`), radius `--radius-sm` (`8px`)
- **States**:
  - `:active` → `transform: scale(0.96)`, เปลี่ยนพื้นหลังเป็น `--bg-surface-hover`
  - `[aria-pressed="true"]` / `.is-active` → พื้นหลัง `--color-accent-soft`, สีไอคอน `--color-accent`, ขอบ `1.5px solid var(--color-accent)`
  - `:disabled` → `opacity: 0.38`, `pointer-events: none`

### 4.2 ปุ่มสีหมึก (Ink Color Swatch)
- พื้นที่แตะ (`button`): `44×44px`, flex center
- จุดสีด้านใน: วงกลม `24×24px`, ขอบ `1.5px solid var(--border-strong)`
- สถานะเลือกอยู่ (`.is-active`): ขยายวงกลมเป็น `28×28px` + แหวนรอบนอก `box-shadow: 0 0 0 2px var(--bg-surface), 0 0 0 4px var(--color-accent)`

### 4.3 การ์ดสมุดโน้ต (Notebook Card)
- Container: พื้นหลัง `--bg-surface`, ขอบ `1px solid var(--border-subtle)`, radius `--radius-lg` (`16px`), shadow `--shadow-sm`, `overflow: hidden`
- Cover Spine (สันสมุดด้านซ้าย): กว้าง `10px` เต็มความสูงส่วนพรีวิว ใช้สี `--subject-*` ของสมุด
- Preview Area: อัตราส่วน `4 : 5` (หรือ `1 : 1.35`), พื้นหลัง `--paper-bg`, แสดงลายเส้น/ตารางตาม template หน้าแรก + miniature preview ของเส้นวาด
- Meta Footer: padding `12px 12px 12px 14px`
  - ชื่อสมุด (`--text-md`, 600, max 2 lines)
  - แถวล่าง: Badge วิชา (จุดสี `8px` + ชื่อวิชา) + จำนวนหน้า & เวลาแก้ไข (`--text-xs`, `--text-secondary`) + ปุ่ม `⋯` (`44×44px`)

### 4.4 แถบเครื่องมือหน้าเขียน (Drawing Toolbar)
- พื้นหลัง `--bg-surface-elevated` + `backdrop-filter: var(--blur-glass)` + ขอบ `1px solid var(--border-subtle)` + shadow `--shadow-md`
- **Landscape**: Floating pill, `height: 56px`, `padding: 6px 10px`, `border-radius: var(--radius-lg)`, จัดกลางแนวนอน ห่างจาก Top Bar `10px`
- **Portrait**: Docked bar เต็มความกว้าง, `height: 56px`, `padding: 6px 12px`, `border-bottom: 1px solid var(--border-subtle)`
- **Tool Popover** (ขนาดเส้น, ความทึบ, พื้นหลังกระดาษ):
  - พื้นหลัง `--bg-surface`, ขอบ `1px solid var(--border-subtle)`, radius `--radius-lg`, shadow `--shadow-lg`, padding `12px`
  - แสดงใต้ปุ่มที่แตะ (ระยะห่าง `8px`) และปิดอัตโนมัติเมื่อแตะนอก Popover หรือเริ่มวาง Apple Pencil ลงบนกระดาษ (`pointerdown` ที่ canvas)

### 4.5 พื้นหลังกระดาษ (Canvas Paper Templates — หน่วย Logical px บนหน้า A4 `794×1123`)
1. **เปล่า (Blank)**: พื้น `--paper-bg` ล้วน ไม่มีเส้น
2. **เส้นบรรทัด (Ruled)**:
   - ระยะห่างบรรทัด `36px`, เริ่มหัวกระดาษที่ `y = 88px` (เว้นหัวกระดาษสำหรับเขียนหัวข้อวิชา/วันที่)
   - เส้นแนวนอนสี `--paper-rule-line` ความหนา `1px`
   - เส้นกั้นหน้าแนวตั้งสี `--paper-margin-line` ที่ `x = 76px` ความหนา `1.2px`
3. **ตารางกริด (Grid)**:
   - ช่องตารางย่อย `24 × 24px` สี `--paper-grid-line` ความหนา `1px`
   - เส้นตารางหลักทุก 5 ช่อง (`120px`) สี `--paper-grid-major` ความหนา `1.2px` (ช่วยให้เขียนกราฟ Signal / แกนพิกัด Math II ได้ตรงและกะสเกลได้ง่าย)

### 4.6 Modal, Confirm Dialog และ Toast
- **Backdrop**: `rgba(15, 23, 42, 0.45)` + `backdrop-filter: blur(4px)`
- **Modal Card**: `max-width: 460px`, `width: calc(100% - 32px)`, พื้นหลัง `--bg-surface`, radius `--radius-xl` (`20px`), padding `24px`, shadow `--shadow-lg`
- **Form Inputs**: `height: 44px`, padding `0 14px`, radius `--radius-sm`, ขอบ `1.5px solid var(--border-strong)`, focus ring `0 0 0 3px var(--color-accent-soft)` + `border-color: var(--color-accent)`
- **Toast Notification**: วางกลางด้านล่างเหนือ `safe-bottom + 16px`, พื้นหลัง `#111827` (Light) / `#f3f4f6` (Dark), ข้อความสีตัดกัน, radius `--radius-pill`, หายอัตโนมัติใน `2.8s`

---

## 5. Breakpoints & Orientation Map สำหรับ iPad

| โหมดหน้าจอ | ความกว้างหน้าต่าง (CSS px) | Library Layout | Editor Toolbar | Page Drawer |
|---|---|---|---|---|
| **Portrait** (แนวตั้ง / Split View) | `< 900px` | Top Bar + Horizontal Subject Chips + Grid 2–3 คอลัมน์ | Docked Sub-bar เต็มความกว้างใต้ Top Bar | Overlay Drawer (`300px`) พร้อม Backdrop |
| **Landscape** (แนวนอนเต็มจอ) | `≥ 900px` | Sidebar ซ้าย (`260px`) + Grid 3–4 คอลัมน์ | Floating Pill กึ่งกลางใต้ Top Bar | Slide-in Drawer (`280px`) |

---

## 6. รายการไฟล์ Wireframe อ้างอิง

ดูโครงร่างหน้าจอจริง (Responsive ทั้งแนวนอน 1180×820 และแนวตั้ง 820×1180 พร้อมปุ่มสลับ Light/Dark Mode และโหมดตรวจขนาดปุ่ม `≥ 44pt`) ได้ที่โฟลเดอร์ `docs/design/wireframes/`:
- `library.html` — หน้าไลบรารี (รองรับทั้ง Landscape / Portrait และ Light / Dark ผ่านปุ่มสลับหรือ query string `?theme=dark`)
- `editor.html` — หน้าเขียน Canvas (รองรับทั้ง Landscape / Portrait, Light / Dark, สลับพื้นหลัง เปล่า/เส้น/ตาราง, และเปิดปิด Page Drawer)
