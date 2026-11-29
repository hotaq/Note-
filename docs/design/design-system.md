# ระบบการออกแบบ CEDT Notes v2 — ทิศทาง A "Ink Canvas" (Design System)

> มาตรฐานสี ฟอนต์ ระยะห่าง และคอมโพเนนต์ในรูปแบบ **CSS Variables** (Plain CSS, ไม่มี UI library) สำหรับ `Dev`  
> อัปเดตจาก v1 → **v2 (Ink Canvas)**: โทนขาวเย็น-Indigo / Obsidian Dark, ลด Chrome เหลือแถวเดียวในแนวนอน, ไอคอนหัวปากกาแบบ Visual Nib, การ์ดกระดาษไร้สันแข็ง

---

## 1. หลักการออกแบบ (Design Principles — Ink Canvas + Ponytail Ultra)

1. **Paper First, Chrome Minimal**: ลดความสูงแถบด้านบนจาก 2 ชั้นเหลือ **1 แถวเดียว (`58px`)** ในแนวนอน เพื่อให้กระดาษ A4 กางใหญ่เต็มตาและสงบที่สุด
2. **Quiet Ambient Status**: สถานะปกติอย่าง "บันทึกแล้ว" ต้องเงียบสงบเป็นไอคอนติ๊กถูกเล็ก ๆ ข้างชื่อสมุด ไม่แย่งสายตา ค่อยเด่นชัดเฉพาะตอนกำลังบันทึกหรือเกิดข้อผิดพลาด
3. **Instant Tool Affordance**: ไอคอนเครื่องมือเป็น **Visual Nib** (หัวปากกาแสดงสีหมึกจริง, หัวตัดไฮไลต์แสดงสีไฮไลต์, ก้อนยางลบขอบชัด) แยกได้ในเสี้ยววินาที
4. **Thumb & Pencil Ergonomics**: ปุ่มและตัวควบคุมทุกตัวมี Touch Target **≥ 44×44px** เสมอ แม้ตัว capsule จะดูเพรียวบาง
5. **Beauty Through Subtraction**: ใช้ CSS Variables, เงาบางนุ่ม และระบบสี Monochrome + Indigo accent โดยไม่เพิ่ม dependency หรือภาพตกแต่งหนัก

---

## 2. สิ่งที่เปลี่ยนจาก v1 (Token & Visual Diff สำหรับ Dev)

| ส่วนประกอบ | v1 เดิม | v2 "Ink Canvas" |
|---|---|---|
| **Accent & CTA** | ฟ้า `#2563eb` ทุกปุ่ม | Accent เป็น Indigo `#3b5bdb` (Dark: `#748ffc`); ปุ่ม CTA หลัก `+ สมุดใหม่` เป็น **Monochrome Charcoal `#14151a`** (Dark: `#f1f3f7`) |
| **พื้นหลัง Light / Dark** | `#f5f5f7` / `#0f1117` (กระดาษ `#fffefb` / `#1c1e26`) | ขาวเย็นสะอาด `#f7f8fa` / **Obsidian Dark `#0f1116`** (กระดาษ `#ffffff` / `#171a21`) |
| **Sidebar Width** | `260px` | เพรียวลงเป็น **`236px`** พร้อมสรุป `บันทึกบนเครื่อง · N หน้า` + ปุ่มสลับธีมด้านล่าง |
| **Editor Top Chrome (Landscape)** | Top Bar `54px` + Floating Toolbar `56px` ซ้อน 2 ชั้น | **Unified Single Top Bar `58px`** รวม Embedded Tool Capsule ไว้กึ่งกลาง (ลบแถบที่ 2 ทิ้ง) |
| **Active Tool State** | กรอบสี่เหลี่ยมเส้นน้ำเงินแข็ง `1.5px solid #2563eb` | **Soft Elevated Pill** พื้นหลัง `--bg-surface` + เงาบาง `--shadow-pill-active` ขอบมน `9999px` |
| **Notebook Card** | กรอบการ์ดขาว + สันแถบสีด้านซ้าย `10px` | **Borderless Paper Sheet**: แผ่นกระดาษโค้ง `12px` มีเงาบาง + ป้ายจำนวนหน้ามุมขวาล่าง (`12 หน้า`) + จุดสีวิชาตรงบรรทัดเมตาใต้ชื่อ |
| **Bottom Controls** | แยก 2 ก้อนมุมขวาล่าง (`100%` และ `< 3/12 > +`) | **Unified Minimal Bottom Capsule** เม็ดเดียวกึ่งกลางด้านล่าง (`Pencil · 100% · < 3 / 12 > +`) |

---

## 3. Design Tokens (CSS Variables — `src/tokens.css`)

`Dev` สามารถอัปเดต `src/tokens.css` ด้วยค่าด้านล่างได้ทันที (คงชื่อ token เดิมส่วนใหญ่และเพิ่ม token ใหม่ของ v2 เพื่อไม่ให้โค้ดเดิมพัง)

```css
:root {
  /* ===== Brand, Accent & Primary CTA (Ink Canvas Light) ===== */
  --color-accent: #3b5bdb;                 /* Deep Indigo */
  --color-accent-hover: #364fc7;
  --color-accent-soft: rgba(59, 91, 219, 0.10);
  --color-accent-contrast: #ffffff;

  --cta-bg: #14151a;                       /* Monochrome Charcoal CTA (+ สมุดใหม่) */
  --cta-bg-hover: #272933;
  --cta-text: #ffffff;

  /* ===== Semantic Status ===== */
  --color-success: #16a34a;
  --color-success-soft: rgba(22, 163, 74, 0.10);
  --color-warning: #d97706;
  --color-warning-soft: rgba(217, 119, 6, 0.12);
  --color-danger: #e03131;
  --color-danger-hover: #c92a2a;
  --color-danger-soft: rgba(224, 49, 49, 0.11);

  /* ===== Surfaces (Light Mode) ===== */
  --bg-app: #f7f8fa;                       /* พื้นหลังหลักหน้าไลบรารี */
  --bg-sidebar: #f1f2f5;                   /* Sidebar ด้านซ้าย */
  --bg-surface: #ffffff;                   /* การ์ด, Modal, Popover, Active Nib Pill */
  --bg-surface-elevated: rgba(255, 255, 255, 0.86); /* Unified Top Bar & Bottom Dock */
  --bg-capsule: #f3f4f7;                   /* พื้นหลัง Embedded Tool Capsule */
  --bg-surface-hover: #eaecf0;
  --bg-canvas-backdrop: #eeeff3;           /* พื้นหลังรอบแผ่นกระดาษ */

  /* ===== Paper & Templates (Light Mode) ===== */
  --paper-bg: #ffffff;
  --paper-shadow: 0 2px 14px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
  --paper-sheet-shadow: 0 6px 18px rgba(20, 21, 26, 0.06), 0 1px 2px rgba(20, 21, 26, 0.04);
  --paper-rule-line: #e2e8f0;
  --paper-margin-line: #f3c6c6;
  --paper-grid-line: #eceff4;
  --paper-grid-major: #dce2ec;

  /* ===== Text & Borders (Light Mode) ===== */
  --text-primary: #14151a;
  --text-secondary: #5c6270;
  --text-tertiary: #8d94a3;
  --border-subtle: rgba(20, 21, 26, 0.07);
  --border-strong: rgba(20, 21, 26, 0.16);

  /* ===== Ink Palette: Pen (Light Mode) ===== */
  --ink-primary: #181a20;                  /* ดำถ่าน (สลับเป็นขาวนวลใน Dark Mode) */
  --ink-blue: #3b5bdb;                     /* Indigo Ink */
  --ink-red: #e03131;                      /* Crimson */
  --ink-green: #099268;                    /* Emerald */
  --ink-purple: #7950f2;                   /* Violet */

  /* ===== Ink Palette: Highlighter (ใช้คู่กับ opacity 0.32) ===== */
  --hl-yellow: #ffe066;
  --hl-green: #63e6be;
  --hl-pink: #f783ac;
  --hl-cyan: #74c0fc;

  /* ===== Subject Accent Colors (จุดสีวิชา) ===== */
  --subject-blue: #3b5bdb;                 /* Math II */
  --subject-orange: #e8590c;               /* Signals & Systems */
  --subject-pink: #c2255c;                 /* CEDT Lab */
  --subject-green: #099268;                /* Discrete Math */
  --subject-purple: #7950f2;               /* Data Structures */
  --subject-slate: #495057;                /* ทั่วไป */

  /* ===== Typography ===== */
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Thai", "Helvetica Neue", "Noto Sans Thai", sans-serif;
  --font-display: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Thai", "Noto Sans Thai", sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, monospace;

  --text-xs: 12px;
  --text-sm: 14px;
  --text-md: 15px;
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
  --shadow-sm: 0 1px 2px rgba(20, 21, 26, 0.05);
  --shadow-pill-active: 0 2px 6px rgba(15, 23, 42, 0.12), 0 0 0 1px rgba(20, 21, 26, 0.07);
  --shadow-md: 0 4px 16px rgba(15, 23, 42, 0.08);
  --shadow-lg: 0 16px 40px rgba(15, 23, 42, 0.16);
  --blur-glass: blur(18px);

  /* ===== Layout & Touch Targets ===== */
  --touch-min: 44px;                       /* ขั้นต่ำของ iPadOS HIG */
  --topbar-height-landscape: 58px;         /* Unified Single Bar */
  --topbar-height-portrait: 50px;
  --toolstrip-height-portrait: 54px;
  --sidebar-width: 236px;
  --drawer-width: 280px;
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);

  /* ===== Z-Index Layers ===== */
  --z-canvas: 1;
  --z-floating-pill: 20;
  --z-topbar: 30;
  --z-toolbar: 35;
  --z-drawer: 50;
  --z-popover: 60;
  --z-modal: 70;
  --z-toast: 80;

  /* ===== Motion ===== */
  --ease-standard: cubic-bezier(0.2, 0.8, 0.2, 1);
  --dur-fast: 140ms;
  --dur-normal: 220ms;
}

/* ===== Obsidian Dark Mode Tokens ===== */
[data-theme="dark"] {
  --color-accent: #748ffc;
  --color-accent-hover: #5c7cfa;
  --color-accent-soft: rgba(116, 143, 252, 0.16);
  --color-accent-contrast: #0f1116;

  --cta-bg: #f1f3f7;
  --cta-bg-hover: #dce1eb;
  --cta-text: #0f1116;

  --color-success: #4ade80;
  --color-success-soft: rgba(74, 222, 128, 0.15);
  --color-warning: #fbbf24;
  --color-warning-soft: rgba(251, 191, 36, 0.16);
  --color-danger: #ff8787;
  --color-danger-hover: #fa5252;
  --color-danger-soft: rgba(255, 135, 135, 0.16);

  --bg-app: #0f1116;                       /* Obsidian */
  --bg-sidebar: #14171f;
  --bg-surface: #191c25;
  --bg-surface-elevated: rgba(21, 24, 32, 0.88);
  --bg-capsule: #1e222e;
  --bg-surface-hover: #252a38;
  --bg-canvas-backdrop: #0c0e13;

  --paper-bg: #171a21;                     /* Obsidian Slate Paper */
  --paper-shadow: 0 8px 28px rgba(0, 0, 0, 0.50);
  --paper-sheet-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  --paper-rule-line: #252a38;
  --paper-margin-line: #59333b;
  --paper-grid-line: #212530;
  --paper-grid-major: #2d3343;

  --text-primary: #f1f3f7;
  --text-secondary: #98a0b2;
  --text-tertiary: #676f82;
  --border-subtle: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.18);

  /* Ink adapted for Obsidian Paper */
  --ink-primary: #eef1f6;
  --ink-blue: #748ffc;
  --ink-red: #ff8787;
  --ink-green: #63e6be;
  --ink-purple: #b197fc;

  --hl-yellow: #ffe066;
  --hl-green: #63e6be;
  --hl-pink: #f783ac;
  --hl-cyan: #74c0fc;

  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
  --shadow-pill-active: 0 2px 8px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.10);
  --shadow-md: 0 6px 22px rgba(0, 0, 0, 0.48);
  --shadow-lg: 0 20px 48px rgba(0, 0, 0, 0.65);
}
```

---

## 4. สเปกคอมโพเนนต์ v2 (Ink Canvas Components)

### 4.1 ปุ่มและขนาดสัมผัส (Buttons — กฎ `≥ 44×44px`)
- **กฎเหล็กทุกคอมโพเนนต์ที่กดได้**: `min-width: var(--touch-min)` (`44px`) และ `min-height: var(--touch-min)` (`44px`) เสมอ (รวมปุ่มสี, ปุ่มขนาดเส้น, ปุ่ม Nib, ปุ่ม `⋯`, ปุ่มใน Bottom Dock)
- **Primary CTA Button (`+ สมุดใหม่`)**: พื้นหลัง `--cta-bg` (`#14151a` Light / `#f1f3f7` Dark), ข้อความ `--cta-text`, `border-radius: var(--radius-pill)`, padding `0 18px`, font-weight `600`
- **Accent Action Button (ปุ่มยืนยันใน Modal เช่น `บันทึก`, `ส่งออก PDF`, `แชร์`)**: พื้นหลัง `--color-accent`, ข้อความ `--color-accent-contrast`, `border-radius: var(--radius-md)`
- **Icon Button**: `min-width: 44px; height: 44px`, `border-radius: var(--radius-pill)` ในแถบ Editor หรือ `10px` ใน Library, สีไอคอน `--text-secondary` (hover `--text-primary` + พื้นหลัง `--bg-surface-hover`)

### 4.2 Unified Top Bar & Embedded Tool Capsule (หน้าเขียน)
- **Landscape (`≥ 900px`)**:
  - Container: `display: grid; grid-template-columns: 1fr auto 1fr; height: calc(var(--topbar-height-landscape) + var(--safe-top)); padding-top: var(--safe-top);`
  - พื้นหลัง `--bg-surface-elevated` + `backdrop-filter: var(--blur-glass)` + `border-bottom: 1px solid var(--border-subtle)`
  - **Embedded Tool Capsule (คอลัมน์กลาง)**: `height: 48px`, `padding: 2px 6px`, พื้นหลัง `--bg-capsule`, ขอบ `1px solid var(--border-subtle)`, `border-radius: var(--radius-pill)`
- **Portrait (`< 900px`)**:
  - Top Bar สูง `50px + safe-top` (`grid-template-columns: 1fr auto`) ซ่อน Tool Capsule ด้านบน
  - Tool Strip สูง `54px` วางชิดใต้ Top Bar ทันที (`width: 100%`, พื้นหลัง `--bg-surface-elevated`, ขอบล่าง `1px solid var(--border-subtle)`) เพื่อเปิดพื้นที่ครึ่งล่างให้วางฝ่ามือเขียนได้เต็มที่

### 4.3 Visual Nib Tool Buttons & Swatches (ไอคอนเครื่องมือแยกง่าย)
- **ปุ่มเครื่องมือ (`Pen`, `Highlighter`, `Eraser`)**:
  - Hitbox: `width: 44px; height: 44px; border-radius: var(--radius-pill);`
  - **Visual Nib SVG (22×22px)**:
    - **ปากกา (Pen)**: รูปหัวปากกาปลายแหลม โดยส่วนปลายหัวปากกา (`tip`) **ระบายด้วยสีหมึกที่เลือกอยู่จริง** (`var(--active-pen-color)`)
    - **ไฮไลต์ (Highlighter)**: รูปหัวตัดเฉียง (chisel tip) โดยปลายหัวตัด **ระบายด้วยสีไฮไลต์ที่เลือกอยู่จริง** (`var(--active-hl-color)`)
    - **ยางลบ (Eraser)**: รูปก้อนยางลบเอียงสองส่วน แยกทรวดทรงชัดจากปากกาและไฮไลต์
  - **Active State (`[aria-pressed="true"]`)**: พื้นหลัง `--bg-surface`, เงา `--shadow-pill-active` (ไม่ใช้กรอบเส้นน้ำเงินสี่เหลี่ยมแข็งแบบ v1)
- **ปุ่มสีหมึก (Ink Color Swatch)**:
  - Hitbox: `min-width: 44px; height: 44px;` (จัดวางแบบ flex center)
  - จุดสีด้านใน: `20×20px`, ขอบ `1.5px solid var(--border-strong)`
  - Active: ขยายจุดสีเป็น `22×22px`, วงแหวน `box-shadow: 0 0 0 2px var(--bg-capsule), 0 0 0 3.8px var(--color-accent)`
- **ปุ่มขนาดเส้นด่วน (Size Chip)**:
  - Hitbox: `min-width: 44px; height: 44px; padding: 0 10px; border-radius: var(--radius-pill);`
  - ด้านในแสดงจุดตัวอย่างขนาดเส้น + ตัวเลข monospace (เช่น `● 2.5`) พื้นหลัง `--bg-surface` ขอบ `1px solid var(--border-subtle)`

### 4.4 Quiet Ambient Saved Indicator (สถานะการบันทึกแบบไม่เด่น)
- วางติดด้านขวาของชื่อสมุดใน Top Bar:
  - **สถานะ `บันทึกแล้ว` (Idle/Saved)**: ไอคอนติ๊กถูกสี `--color-success` ขนาด `15px` (`opacity: 0.85`, มี `aria-label="บันทึกแล้ว"`, **ไม่มี**กล่องพื้นหลังสีเขียวขนาดใหญ่)
  - **สถานะ `กำลังบันทึก...`**: จุดเล็กสี `--color-accent` + ข้อความสั้น `กำลังบันทึก...` (`--text-xs`, `--text-secondary`)
  - **สถานะ `บันทึกไม่สำเร็จ`**: ปุ่มกดลองใหม่ขนาด `min-height: 44px`, พื้นหลัง `--color-danger-soft`, ข้อความสี `--color-danger` (`บันทึกไม่สำเร็จ · ลองใหม่`)

### 4.5 Unified Minimal Bottom Capsule (แถบล่างรวม Pencil / Zoom / หน้า)
- วางกึ่งกลางด้านล่าง `position: absolute; left: 50%; transform: translateX(-50%); bottom: calc(14px + var(--safe-bottom));`
- เว้นพื้นที่ล่างของ Stage (`padding-bottom: 68px`) เพื่อไม่ให้เม็ดลอยทับบรรทัดล่างสุดของหน้ากระดาษที่ Fit View
- โครงสร้างภายใน (ความสูง `48px`, `border-radius: var(--radius-pill)`, พื้นหลัง `--bg-surface-elevated` + `--blur-glass`, เงา `--shadow-md`):
  - `[ไอคอน Pencil + "Pencil"]` *(แสดงเฉพาะ Landscape ≥ 900px, บอกสถานะ Palm Rejection)* | เส้นคั่น | `[100%]` (ปุ่มรีเซ็ตซูม, `≥ 44×44`) | เส้นคั่น | `[<]` | `3 / 12` | `[>]` | `[+]` (ปุ่มทั้งหมด `≥ 44×44`)

### 4.6 หน้าไลบรารี v2: Continue Studying & Borderless Paper Sheet
1. **แถว "ทบทวนต่อล่าสุด" (Continue Studying Strip)**:
   - แสดงสูงสุด **2 การ์ดแนวนอน** (`grid-template-columns: repeat(2, 1fr)`, แนวตั้ง `< 640px` เป็น 1 คอลัมน์) ของสมุดที่แก้ไขล่าสุด
   - องค์ประกอบ: พรีวิวขนาดย่อ (`54×68px`) + ชื่อสมุด 1 บรรทัด + จุดสีวิชา/เวลาแก้ไข + ป้ายเลขหน้าล่าสุดแบบ pill (`หน้า 3/12`, สี `--accent-soft` / `--color-accent`)
   - **ซ่อนทั้ง Section อัตโนมัติ** หากยังไม่มีสมุดเลย (Empty State)
2. **การ์ดสมุดแบบ Borderless Paper Sheet**:
   - **ตัดแถบสันสีด้านซ้าย `10px` แบบ v1 ออก**
   - แผ่นกระดาษพรีวิว (`aspect-ratio: 1 / 1.28`): พื้น `--paper-bg`, ขอบ `1px solid var(--border-subtle)`, `border-radius: 12px`, เงา `--paper-sheet-shadow` + ป้ายจำนวนหน้ามุมขวาล่าง (`12 หน้า`, font-mono `11px`, พื้นหลังโปร่งแสง)
   - ส่วนท้ายใต้กระดาษ (ไม่มีกรอบล้อมรอบ): ชื่อสมุด (`14.5px`, 600, max 2 lines) + บรรทัดเมตาเดียว (`[จุดสี 8px] Math II · 10 นาทีที่แล้ว`) + ปุ่ม `⋯` ขนาด `44×44px` ด้านขวา
3. **Sidebar Footer (`236px`)**:
   - ด้านล่างสุดของ Sidebar แสดงสรุป `บันทึกบนเครื่อง · N หน้า` (`--text-xs`, `--text-tertiary`) คู่กับปุ่มไอคอนสลับธีม Light/Dark (`44×44px`)

### 4.7 พื้นหลังกระดาษ (Canvas Paper Templates — Logical A4 `794×1123`)
1. **เปล่า (Blank)**: พื้น `--paper-bg` ล้วน
2. **เส้นบรรทัด (Ruled)**: ระยะห่าง `36px`, เริ่มที่ `y = 84px`, เส้น `--paper-rule-line` (`1.1px`), เส้นกั้นหน้า `--paper-margin-line` ที่ `x = 76px` (`1.3px`)
3. **ตารางกริด (Grid)**: ช่องย่อย `24×24px` (`--paper-grid-line`, `1px`), เส้นหลักทุก 5 ช่อง `120px` (`--paper-grid-major`, `1.2px`)

---

## 5. Breakpoints & Orientation Map สำหรับ iPad

| โหมดหน้าจอ | ความกว้างหน้าต่าง (CSS px) | Library Layout | Editor Chrome | Page Drawer |
|---|---|---|---|---|
| **Portrait** (แนวตั้ง / Split View) | `< 900px` | Top Header + Horizontal Subject Chips + Continue Studying + Grid 2–3 คอลัมน์ | Slim Top Bar (`50px`) + Tool Strip ใต้ Top Bar (`54px`) + Unified Bottom Dock | Overlay Drawer (`300px`) พร้อม Backdrop |
| **Landscape** (แนวนอนเต็มจอ) | `≥ 900px` | Sidebar ซ้าย (`236px`) + Continue Studying (2 การ์ด) + Grid 3–4 คอลัมน์ | **Unified Single Top Bar (`58px`)** รวม Tool Capsule กึ่งกลาง + Unified Bottom Dock | Slide-in Drawer (`280px`) |

---

## 6. ไฟล์ Mockup และภาพอ้างอิง v2 (Direction A: Ink Canvas)

- HTML Mockups:
  - `docs/design/v2/mockups/dirA-library.html`
  - `docs/design/v2/mockups/dirA-editor.html`
- High-Res PNG Screenshots:
  - `docs/screenshots/v2-dirA-library-landscape.png`
  - `docs/screenshots/v2-dirA-editor-landscape.png`
  - `docs/screenshots/v2-dirA-editor-portrait-dark.png`
- บันทึกการวิเคราะห์ UX: `docs/design/v2/redesign-notes.md`
