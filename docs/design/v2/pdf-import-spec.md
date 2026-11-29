# สเปกการออกแบบฟีเจอร์: นำเข้าไฟล์ PDF (Import PDF — v2.2 "Ink Canvas")

> เอกสารสเปก UX/UI และสถาปัตยกรรมสำหรับ `Dev` และ `Tester`  
> อิงระบบดีไซน์ **v2 "Ink Canvas"** (`docs/design/design-system.md`) และทำงานร่วมกับ **1-Tap Instant Create** (`docs/design/v2/quick-create-spec.md`, PR #10) และ **Export PDF + Share Sheet** (PR #5)  
> แนวทาง: **Ponytail Ultra** — ใช้ native file picker ของระบบ, ไม่มี dialog ถามซ้ำซ้อน, เพิ่ม dependency เท่าที่จำเป็นจริง (เฉพาะ `pdfjs-dist` สำหรับอ่าน/เรนเดอร์ PDF) แต่คง validation, rollback กันข้อมูลค้าง, accessibility (`≥ 44×44px`) และประสิทธิภาพบน iPad ครบถ้วน  
> ภาพและ Mockup อ้างอิง:
> - `docs/design/v2/mockups/pdf-import-library-states.html` → `docs/screenshots/v2-pdf-import-library-states.png`
> - `docs/design/v2/mockups/pdf-import-editor.html` → `docs/screenshots/v2-pdf-import-editor-landscape.png` และ `docs/screenshots/v2-pdf-import-editor-dark.png`

---

## 1. สรุปการตัดสินใจออกแบบหลัก (Key UX & Architecture Decisions)

| หัวข้อ | การตัดสินใจ | เหตุผล (UX + Ponytail Ultra) |
|---|---|---|
| **1. จุดเริ่มนำเข้า** | ปุ่ม Secondary Pill **`นำเข้า PDF`** ข้างปุ่ม `+ สมุดใหม่` บน Header ไลบรารี (และใน Empty State) + รองรับ Drag & Drop `.pdf` บนหน้าไลบรารี | แยกชัดระหว่าง "จดหน้าเปล่าทันที (1-Tap)" กับ "นำชีต/สไลด์เข้า"; ใช้ `<input type="file" accept="application/pdf,.pdf">` ที่เปิด **iOS Files Picker** บน iPad และ **Native Open Dialog** บน macOS โดยไม่ต้องเขียน Rust/Swift bridge เพิ่ม |
| **2. การแชร์จากแอปอื่น** | **Phase 1 (MVP นี้)**: นำเข้าจากแอปผ่าน Files Picker (2 แตะ) · **Phase 2 (แยกทำทีหลัง)**: ลงทะเบียน Document Type `com.adobe.pdf` ("Open In CEDT Notes") ใน `Info.ios.plist` | หลีกเลี่ยงความซับซ้อนของ iOS Share Extension (ต้องสร้าง Xcode target + App Group แยก) ในรอบนี้ เพื่อให้ส่งมอบฟีเจอร์หลักได้เร็วและเสถียรทั้ง iPad/Mac/Web QA |
| **3. ผลลัพธ์การนำเข้า** | **สร้างสมุดใหม่เสมอ (`1 หน้า PDF = 1 หน้าสมุด`)** ชื่อจากชื่อไฟล์, ผูกวิชาที่กรองอยู่ (ยังไม่ทำ "แทรกเข้าสมุดเดิม") | ตรงกับพฤติกรรมนิสิต (1 ไฟล์สไลด์/ชีต = 1 บทเรียน), ไม่ต้องเปิด Modal ถามปลายทาง (เลือกไฟล์ → เปิดหน้าเขียนทันทีเหมือน 1-Tap), และผู้ใช้ยังกด `+` เพิ่มหน้ากระดาษเปล่า/กริดต่อท้ายในสมุด PDF นั้นเพื่อทดโจทย์เพิ่มได้ |
| **4. การเขียนทับและขนาดหน้า** | หน้า PDF เป็นพื้นหลังแบบ Non-destructive (ยางลบและล้างหน้าลบเฉพาะลายมือ), ขนาดหน้าตามสัดส่วน PDF (`longEdge = 1123`), หน้า PDF คงสีต้นฉบับใน Dark Mode พร้อมบังคับหมึก `"primary"` เป็นสีเข้ม | สไลด์ 16:9 / 4:3 / A4 แนวตั้ง-แนวนอน แสดงตรงสัดส่วนและน้ำหนักปากกาเท่ากันทุกขนาด; การไม่ invert สี PDF ช่วยให้กราฟ/รูปไม่เพี้ยน และบังคับหมึก `"primary"` เป็นสีดำกันผู้ใช้เขียนหมึกขาวบนสไลด์ขาวจนมองไม่เห็น |
| **5. เพดานและการจัดการข้อผิดพลาด** | จำกัดขนาด **`≤ 50 MB`** และจำนวนหน้า **`≤ 150 หน้า`**, ตรวจ magic bytes `%PDF-`, จับไฟล์เสีย/ติดรหัสผ่าน/พื้นที่เต็มพร้อม **Rollback** ลบข้อมูลค้างทั้งหมด | ป้องกัน WKWebView OOM และป้องกันสมุดครึ่ง ๆ กลาง ๆ หรือไฟล์ขยะค้างใน IndexedDB |
| **6. ประสิทธิภาพบน iPad** | **Hybrid Storage**: เก็บ `raw` PDF + แคชภาพหน้าแบบ **Lazy** ใน IndexedDB (`pdf:<docId>:p:<i>`), LRU ในหน่วยความจำสูงสุด **5 หน้า** (`bitmap.close()`), Thumbnail ใน Page Drawer โหลดด้วย `IntersectionObserver` | นำเข้าไฟล์ 50–100 หน้าเสร็จในไม่กี่วินาที (เรนเดอร์ทันทีเฉพาะหน้าปก), เปิดหน้าใดก็ลื่น, ไม่ทำให้ `Notebook` JSON โตจน `localStorage` stash พัง |

---

## 2. ลำดับการใช้งาน (User Flow)

```mermaid
flowchart TD
    Lib[หน้าไลบรารี - กรองวิชาปัจจุบัน] -->|แตะปุ่ม นำเข้า PDF หรือวางไฟล์ .pdf| Picker[Native File Picker: iOS Files / macOS Open]
    Picker -->|ผู้ใช้กดยกเลิก| LibSilent[กลับไลบรารีเงียบ ไม่มี Error]
    Picker -->|เลือกไฟล์ .pdf| Validate{ตรวจไฟล์: .pdf / %PDF- / <= 50 MB}
    Validate -->|ไม่ผ่าน| ErrDlg[Import Dialog: แสดงสาเหตุชัดเจน + ปุ่มเลือกไฟล์อื่น/ปิด]
    Validate -->|ผ่าน| Progress[Import Progress Dialog: อ่านไฟล์ + นับหน้า + เตรียมปก + ปุ่มยกเลิก]
    Progress -->|กดยกเลิก| Rollback[หยุดงาน + ลบ key ค้างใน IndexedDB] --> Lib
    Progress -->|ไฟล์เสีย / ติดรหัสผ่าน / > 150 หน้า / QuotaExceeded| RollbackErr[Rollback ลบข้อมูลค้าง] --> ErrDlg
    Progress -->|สำเร็จ| SaveDB[บันทึก raw PDF + ปกหน้า 0 + Notebook ลง IndexedDB]
    SaveDB --> Editor[เปิดหน้าเขียนทันทีที่หน้า 1 ของ PDF]
    Editor --> Annotate[เขียน/ไฮไลต์ทับ + กด + เพิ่มหน้าทดโจทย์ได้]
    Editor --> Export[ส่งออก PDF: รวมภาพ PDF + ลายมือ ตามสัดส่วนจริงของแต่ละหน้า]
```

---

## 3. รายละเอียด UX/UI ในแต่ละหน้าจอ (Ink Canvas v2)

### 3.1 หน้าไลบรารี (Library Screen)
1. **ปุ่ม `นำเข้า PDF` ใน `.lib-actions`**:
   - วาง **ด้านซ้าย** ของปุ่ม `+ สมุดใหม่` (คง `+ สมุดใหม่` เป็น Primary CTA สี Charcoal `#14151a` / Dark `#f1f3f7` อยู่ขวาสุด)
   - **สไตล์ (Secondary Pill Button)**:
     - `min-height: 44px; min-width: 44px; border-radius: var(--radius-pill);`
     - พื้นหลัง `var(--bg-surface)`, ขอบ `1px solid var(--border-strong)`, สีข้อความและไอคอน `var(--text-primary)`, hover `var(--bg-surface-hover)`
     - **Landscape (`≥ 900px`)**: แสดง `[ไอคอน Import] นำเข้า PDF` (`padding: 0 16px`, `font-size: 14px`, `font-weight: 600`)
     - **Portrait (`< 900px`)**: ย่อข้อความเป็น `[ไอคอน Import] PDF` (`padding: 0 12px`, `aria-label="นำเข้าไฟล์ PDF"`) เพื่อไม่เบียดปุ่มธีมและ `+ สมุดใหม่` บนจอแคบ
   - **Empty State**: แสดงปุ่มคู่แนวนอน `[นำเข้า PDF]` (Secondary Pill) และ `[+ สร้างสมุดเล่มแรก]` (Primary CTA) เพื่อให้นิสิตนำเข้าชีตได้ทันทีตั้งแต่วันแรก
2. **Drag & Drop Overlay (iPad Split View / macOS)**:
   - เมื่อผู้ใช้ลากไฟล์เข้ามาเหนือหน้าไลบรารี (`dragenter`/`dragover`) แสดงกรอบโปร่งแสงเต็มพื้นที่หลัก (`border: 2px dashed var(--color-accent)`, พื้นหลัง `var(--color-accent-soft)`) พร้อมป้ายกึ่งกลาง `"วางไฟล์ PDF เพื่อนำเข้า"`
   - หากลากมาหลายไฟล์ในครั้งเดียว ให้นำเข้าเฉพาะไฟล์แรกและแจ้ง toast สั้น ๆ `"นำเข้าทีละ 1 ไฟล์ — กำลังเปิด <ชื่อไฟล์>"` (Ponytail: ไม่ต้องทำคิวนำเข้าหลายไฟล์ใน MVP)
3. **การแสดงผลสมุด PDF บนการ์ดไลบรารี (Borderless Paper Sheet & Continue Studying)**:
   - ใช้การ์ด Borderless Paper Sheet เดิม ไม่เพิ่ม badge ลอยทับกลางปกให้รก
   - **ป้ายมุมขวาล่างของการ์ดสมุด**: เปลี่ยนจาก `24 หน้า` → **`PDF · 24 หน้า`** (font-mono `11px`, แยกให้เห็นชัดว่าเป็นสมุดที่นำเข้าจาก PDF)
   - **พรีวิวหน้าปก (`Thumb`)**: แสดงภาพแคชหน้าแรกของ PDF + ลายมือที่จดทับบนหน้าแรก (ใช้สัดส่วนจริงของหน้าแรกแบบ `object-fit: contain` หรือ center-fit บนกระดาษการ์ด เพื่อไม่ให้สไลด์ 16:9 โดนยืดเสียสัดส่วน!)

### 3.2 Dialog สถานะการนำเข้าและข้อผิดพลาด (`ImportDialog`)
- ใช้ `<dialog className="confirm">` และคลาส `.progress`, `.error`, `.actions` เดียวกับ `ExportDialog`
- **โหมดกำลังนำเข้า (Progress)**:
  - หัวข้อ: `กำลังนำเข้า PDF`
  - แถวข้อมูลไฟล์: ชื่อไฟล์ (truncate 1 บรรทัด) + ขนาดไฟล์ (`MB`/`KB`, font-mono)
  - แถบความคืบหน้า `<progress>` + ข้อความสถานะ (`role="status"`):
    - ขั้น 1: `กำลังตรวจสอบไฟล์ PDF...`
    - ขั้น 2: `กำลังอ่านโครงสร้างหน้า 18 / 48...`
    - ขั้น 3: `กำลังสร้างพรีวิวและบันทึก...`
  - ปุ่มด้านล่างขวา: **`ยกเลิก`** (Secondary, `≥ 44px` สูง) — กดได้ตลอดระหว่างอ่าน/เตรียมหน้า และจะ rollback ลบข้อมูลที่ค้างออกทั้งหมด; ล็อกปิด `Esc` เฉพาะเสี้ยววินาทีที่กำลัง commit ลง IndexedDB
- **โหมดข้อผิดพลาด (Error)**:
  - หัวข้อ: `นำเข้า PDF ไม่สำเร็จ`
  - กล่องข้อความ error (`role="alert"`, สี `--color-danger` / พื้น `--color-danger-soft`) แสดงสาเหตุเฉพาะเจาะจง:

| กรณีข้อผิดพลาด | ข้อความที่ต้องแสดงให้ผู้ใช้ | การจัดการเพิ่มเติม |
|---|---|---|
| ไม่ใช่ไฟล์ PDF / Magic bytes ไม่ใช่ `%PDF-` / ไฟล์เสีย | `ไม่สามารถเปิดไฟล์นี้ได้ — ไฟล์อาจเสียหายหรือไม่ใช่ไฟล์ PDF ที่ถูกต้อง` | ไม่สร้างสมุด, ไม่เขียน DB |
| ไฟล์ติดรหัสผ่าน (`PasswordException`) | `ไฟล์ PDF นี้ติดรหัสผ่าน — กรุณาปลดล็อกรหัสผ่านก่อนนำเข้า` | ไม่สร้างสมุด, ไม่เขียน DB |
| ไฟล์ใหญ่เกิน `50 MB` | `ไฟล์มีขนาด X.X MB เกินขนาดสูงสุดที่รองรับ (50 MB)` | ตรวจก่อนอ่านเข้า RAM |
| จำนวนหน้าเกิน `150 หน้า` | `ไฟล์นี้มี N หน้า เกินจำนวนสูงสุดที่รองรับ (150 หน้าต่อเล่ม) แนะนำให้แบ่งไฟล์ก่อนนำเข้า` | ปิด `pdfDoc` ทันที ไม่บันทึก |
| พื้นที่เก็บในเครื่องเต็ม (`QuotaExceededError`) | `พื้นที่เก็บข้อมูลในเครื่องไม่พอสำหรับไฟล์นี้ — ลองลบสมุดที่ไม่ใช้แล้วลองใหม่` | Rollback ลบ `pdf:<docId>:*` ทั้งหมด |
| ผู้ใช้กดยกเลิกใน File Picker | *(ไม่เปิด Dialog และไม่แสดง Error)* | กลับหน้าไลบรารีตามปกติ |

  - ปุ่มด้านล่าง: **`ปิด`** (Secondary) และ **`เลือกไฟล์อื่น`** (Primary, `≥ 44px` สูง — เปิด File Picker ใหม่ทันทีใน user gesture เดียว)

### 3.3 หน้าเขียน (Editor) บนสมุด PDF
1. **Top Bar & Tool Capsule**: คง Unified Single Top Bar (`58px` Landscape) / Slim Top Bar + Tool Strip (`Portrait`) เหมือนเดิมทุกประการ
2. **ปุ่มพื้นหลังกระดาษ (`paper`) บนหน้า PDF**:
   - เมื่อเปิด **หน้าที่มีพื้นหลัง PDF (`page.pdf != null`)**:
     - แตะปุ่มพื้นหลังกระดาษ → Popover แสดงข้อความอธิบายสั้น ๆ `"หน้านี้ใช้พื้นหลัง PDF ต้นฉบับ"` และแสดงตัวเลือก `เปล่า / เส้นบรรทัด / ตารางกริด` ในสถานะ `disabled` (ไม่ลบปุ่มออกเพื่อคงตำแหน่งปุ่มบน Top Bar ไม่ให้ขยับ)
   - เมื่อผู้ใช้กด **`+` เพิ่มหน้าใหม่** ในสมุด PDF:
     - หน้าใหม่จะเป็น **หน้ากระดาษเปล่า/เส้น/กริดปกติ** (`bg: lastBg`, `w: 794, h: 1123`, `pdf: undefined`) เพื่อให้จดทดโจทย์เพิ่มต่อจากสไลด์ได้ทันที และเปลี่ยนลายกระดาษได้ตามปกติ
3. **การเขียนทับ, ไฮไลต์, ยางลบ และ Dark Mode**:
   - **ลำดับการวาด (Layer Stack)**:
     1. พื้นขาว `#ffffff` ของหน้า PDF
     2. ภาพหน้า PDF (จากแคช/เรนเดอร์) — หากกำลังโหลดแสดง placeholder สีขาวสะอาด + ตัวอักษรจาง `"กำลังโหลดหน้า..."` (ไม่บล็อกการสลับหน้า)
     3. ลายมือ **Highlighter**: ใช้ `ctx.globalCompositeOperation = "multiply"` + `globalAlpha = 0.32` (และคืนเป็น `"source-over"` หลังวาดเสร็จ) เพื่อให้ไฮไลต์โปร่งใสเห็นตัวหนังสือสีดำบนสไลด์คมชัด ไม่ทำให้ตัวอักษรขุ่น
     4. ลายมือ **Pen**: วาดทับบนสุด
   - **Obsidian Dark Mode กับหน้า PDF (สำคัญมาก — อัปเดตจาก BUG-35)**:
     - แผ่น PDF **คงสีต้นฉบับเสมอ** (พื้นหลังสไลด์ไม่ถูก invert) เพื่อไม่ให้รูป กราฟ หรือสีสมการเพี้ยน
     - **บังคับใช้ Light Ink Palette ครบทั้ง 5 สีบนหน้า PDF เสมอ** แม้แอปจะอยู่ใน Dark Mode — ทั้งบน Canvas, ปลายหัวปากกา (Visual Nib), จานสีบน Toolbar และ Export PDF (WYSIWYG ตรงกัน 100%):
       - `primary`: `#181a20` *(17.4:1 บนขาว; บน Toolbar ใน Dark Mode เพิ่มขอบวงแหวน `1.5px solid rgba(255, 255, 255, 0.55)` เพื่อให้จุดสีดำเห็นชัดบน capsule สีมืด)*
       - `blue`: `#3b5bdb` *(6.0:1 บนขาว / 3.5:1 บนดำ)*
       - `red`: `#e03131` *(4.6:1 บนขาว / 4.5:1 บนดำ)*
       - `green`: `#099268` *(3.9:1 บนขาว / 5.4:1 บนดำ)*
       - `purple`: `#7950f2` *(4.7:1 บนขาว / 4.4:1 บนดำ)*
     - **กรณีสไลด์พื้นดำ**: ไม่ใส่เส้นขอบ (halo) ให้เส้นปากกาและไม่ทำ auto-invert พื้นหลัง — หากผู้ใช้เขียนบนสไลด์/แถบสีดำให้แตะเปลี่ยนเป็นสีแดง/เขียว/น้ำเงิน/ม่วง (ซึ่งมี contrast ≥ 3.5:1 ทั้งบนพื้นขาวและพื้นดำ) เหมือนพฤติกรรมมาตรฐานของ GoodNotes/Notability
     - เมื่อสลับไปหน้ากระดาษจดปกติ (ที่กด `+` เพิ่มในสมุดเดียวกัน) ใน Dark Mode → กลับไปใช้กระดาษ `#171a21` และ Dark Mode Ink Palette ตาม `tokens.css` ตามปกติ
   - **ยางลบ & ล้างหน้า**:
     - ยางลบ (Stroke Eraser) ลบเฉพาะ `page.strokes` ไม่แตะพื้นหลัง PDF
     - เมนู `⋯` → `ล้างเส้นทั้งหมดในหน้านี้` ล้างเฉพาะลายมือ (`strokes = []`) พื้นหลัง PDF ยังอยู่ครบ (และ Undo ได้ตามเดิม)
4. **การวางตำแหน่งและซูม (Fit View ตามสัดส่วนหน้า)**:
   - หน้าแนวตั้ง (`h >= w`, เช่น A4): ใช้ fit-width เดิม (`Math.min(860, v.w - 48) / w` บน Landscape, `(v.w - 32) / w` บน Portrait)
   - หน้าแนวนอน (`w > h`, เช่น สไลด์ 16:9 / 4:3): ใช้ **fit-contain** `Math.min((v.w - 48) / w, (v.h - 32) / h)` บน Landscape และ `Math.min((v.w - 32) / w, (v.h - 32) / h)` บน Portrait จัดกึ่งกลางทั้งแกน X และ Y เพื่อเห็นสไลด์ครบทั้งแผ่นทันทีใน `100%` โดยไม่ล้นขอบข้างและไม่โดน Bottom Capsule ทับ
   - การ Pan 1 นิ้ว, Pinch-to-Zoom `50%–400%`, Palm Rejection (`pointerType === "pen"`), และการแตะ `100%` เพื่อรีเซ็ต ทำงานเหมือนเดิมทุกประการ
5. **Page Navigator Drawer**:
   - แสดงสัดส่วน Thumbnail ตรงตามจริงของแต่ละหน้า (สไลด์ 16:9 แสดงเป็นใบแนวนอน, หน้า A4 แสดงเป็นใบแนวตั้ง)
   - ใช้ **`IntersectionObserver`** โหลด/เรนเดอร์ Thumbnail เฉพาะหน้าในหน้าจอ (plus margin `200px`) เพื่อไม่ค้างเมื่อเปิด Drawer ของไฟล์ 100 หน้า
   - ลบหน้า PDF บางหน้าออกได้เหมือนหน้าปกติ (disabled เมื่อเหลือ 1 หน้า)

---

## 4. รายละเอียดเชิงเทคนิคและข้อจำกัดประสิทธิภาพบน iPad (สำหรับ Dev)

### 4.1 การตั้งชื่อสมุดจากไฟล์ PDF (`pdfTitle`)
- รับ `file.name` → ตัด `.pdf` ท้ายชื่อ (case-insensitive) → แทนที่ `_` หรือช่องว่างซ้ำด้วยช่องว่างเดียวแล้ว `trim()`
- ถ้าชื่อหลังทำความสะอาดว่างเปล่า → fallback ใช้ `autoTitle("เอกสาร PDF", existing)`
- ตัดความยาวสูงสุด `60` code points ด้วย `Intl.Segmenter("th", { granularity: "grapheme" })` (กันตัดกลางสระไทย/emoji และเว้นที่ให้ ` (99)` เหมือน `autoTitle`)
- ถ้าชื่อซ้ำกับสมุดที่มีอยู่แล้ว → ต่อ ` (2)`, ` (3)`, ... อัตโนมัติ

### 4.2 Data Model (Backward-Compatible กับ `v: 1`)
ขยาย `Page` ใน `src/ink.ts` โดยใช้ฟิลด์ optional ทั้งหมด (สมุดเก่าที่ไม่มี `w`, `h`, `pdf` ยังอ่านได้ 100%):

```ts
export type PdfPageRef = {
  docId: string;      // UUID ของไฟล์ PDF ใน IndexedDB
  pageIndex: number;  // 0-based page index ใน PDF ต้นฉบับ
};

export type Page = {
  bg: Bg;
  strokes: Stroke[];
  w?: number;         // logical width (ค่าเริ่มต้น PAGE_W = 794)
  h?: number;         // logical height (ค่าเริ่มต้น PAGE_H = 1123)
  pdf?: PdfPageRef;
};
```

- **ฟังก์ชัน Normalize ขนาดหน้าจาก PDF viewport (ที่ `scale = 1`, หน่วย pt)**:
  - `longEdge = 1123` (= `PAGE_H`)
  - `scale = 1123 / Math.max(rawW, rawH)`
  - `w = clamp(Math.round(rawW * scale), 200, 1123)`
  - `h = clamp(Math.round(rawH * scale), 200, 1123)`
  - ตัวอย่างผลลัพธ์: A4 แนวตั้ง → `794×1123`, A4 แนวนอน → `1123×794`, 16:9 → `1123×632`, 4:3 → `1123×842`
- **Helper**: `pageSize(p: Page) => [p.w ?? PAGE_W, p.h ?? PAGE_H]` — นำไปใช้ใน `onPaper`, `addPoint`, `drawPage`, `Thumb`, `fitView` และ `renderPdf` แทนการ hardcode `PAGE_W`/`PAGE_H`
- **Validation ใน `checkNotebook`**: ตรวจ `w`/`h` (ถ้ามีต้องเป็น finite number ในช่วง `200..1123`) และ `pdf` (ถ้ามีต้องมี `docId: string` ไม่ว่าง และ `pageIndex` เป็น integer `>= 0`)

### 4.3 การเก็บข้อมูลและแคชใน IndexedDB (`src/db.ts`)
คง Object Store `"kv"` เดิมในฐานข้อมูล `"cedt-notes"` (ไม่ต้อง migrate version ใหม่ให้เสี่ยง) ด้วย key convention ชัดเจน:
- `pdf:<docId>:raw` → `Blob` (type `"application/pdf"`) ของไฟล์ PDF ต้นฉบับ
- `pdf:<docId>:p:<pageIndex>` → `Blob` (`image/webp` quality `0.86`, fallback `image/jpeg` quality `0.88`) แคชภาพหน้า PDF ที่เรนเดอร์แล้ว
- **ทำไมต้องเก็บทั้ง `raw` + แคช `p:<i>` แบบ Lazy?**:
  - ตอนนำเข้า: ไม่ต้องเรนเดอร์ทั้ง 100 หน้า (เร็ว + ไม่ OOM), เก็บ `raw` + เรนเดอร์แคชทันทีเฉพาะ **หน้า 0** (ใช้เป็นปกไลบรารีและเปิดหน้า 1 ได้ทันที)
  - ระหว่างอ่าน/เขียน: ถ้ามี `pdf:<docId>:p:<i>` ใน IndexedDB → โหลดมาแสดงทันทีโดยไม่ต้องเปิด `pdfjs` worker; ถ้ายังไม่มี → เรนเดอร์จาก `raw` ด้วย `pdfjs-dist` → แสดงบน Canvas → บันทึก `Blob` ลง IndexedDB แบบ async
  - **ห้ามใส่ base64/Blob ลงใน `Notebook` object**: เพื่อให้ `nb:<id>` เบาเท่าเดิม, auto-save เร็ว และ `localStorage` `PENDING` stash (`stashPending`) ไม่พัง
- **Garbage Collection เมื่อลบสมุด (`deleteNotebook`)**:
  - รวบรวม `docId` ทั้งหมดที่ปรากฏใน `nb.pages` (และตรวจว่าไม่มีสมุดอื่นอ้างถึง `docId` เดียวกัน)
  - ลบ `pdf:<docId>:raw` และทุก key ในช่วง `IDBKeyRange.bound(\`pdf:${docId}:\`, \`pdf:${docId}:\uffff\`)` พร้อมกับการลบ `nb:<id>` ใน transaction เดียวกัน

### 4.4 ข้อจำกัดประสิทธิภาพและหน่วยความจำบน iPad (Mandatory Guardrails สำหรับ Dev)
1. **Offline PDF.js Worker**: ใช้ `pdfjs-dist` โดย bundle worker ไว้ในแอปผ่าน Vite (`new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)`) — **ห้ามโหลด worker หรือ CMap จาก CDN ภายนอก** (ต้องทำงานออฟไลน์ 100% บน iPad)
2. **In-Memory LRU Bitmap Cache ≤ 5 หน้า**:
   - เก็บ `ImageBitmap` (หรือ `HTMLImageElement`) ใน RAM สูงสุด **5 หน้า** ต่อสมุด (เช่นหน้าปัจจุบัน ± 2 หน้า)
   - เมื่อมีหน้าใหม่ดันหน้าเก่าออก หรือเมื่อออกจาก Editor → เรียก `bitmap.close()` (หรือ `URL.revokeObjectURL`) ทันทีเพื่อคืน GPU/RAM บน WKWebView
   - Prefetch แบบเบื้องหลังเฉพาะหน้า `current + 1` และ `current - 1` ทีละ 1 หน้า (ยกเลิกคิวเก่าหากผู้ใช้ปัดข้ามเร็ว ๆ)
3. **Render Resolution Cap**:
   - เรนเดอร์หน้า PDF ที่สเกล `renderScale = Math.min(window.devicePixelRatio || 1, 2)` โดยคุมให้ `pixelWidth * pixelHeight ≤ 5_000_000` (5 MP, เช่น ไม่เกิน ~`2246 × 2246`) เพื่อไม่ชน Canvas memory limit ของ iPadOS WKWebView
4. **Release `PDFDocumentProxy`**:
   - เมื่อปิดสมุดกลับไลบรารี (unmount Editor) ต้องเรียก `pdfDoc.destroy()` เพื่อคืนหน่วยความจำของ pdf.js worker
5. **Sequential Export + คงสัดส่วนหน้า (`src/pdf.ts` + `src/App.tsx`)**:
   - ขยาย `jpegPdf` ใน `src/pdf.ts` ให้แต่ละหน้ารับ `ptW?: number; ptH?: number` (ค่าเริ่มต้น `A4_PT`) โดยคำนวณ `ptW = (w / PAGE_W) * 595.28`, `ptH = (h / PAGE_H) * 841.89` เพื่อให้ PDF ส่งออกคงสัดส่วนเดิมของทุกหน้า (เช่น สไลด์ 16:9 ส่งออกได้หน้า 16:9 แนวนอน ไม่โดนบีบเป็น A4 แนวตั้ง)
   - เรนเดอร์ทีละ 1 หน้า (`for ... of`, ห้าม `Promise.all`), ปรับขนาด canvas ชั่วคราวตามหน้า (`Math.round(w * PDF_SCALE) × Math.round(h * PDF_SCALE)`), วาดพื้นหลัง PDF (โหลดจากแคชหรือ `pdfjs-dist`) + ลายมือ (`multiply` สำหรับไฮไลต์, หมึกเข้มสำหรับ `"primary"`), แล้วปล่อย bitmap ทันทีหลังแปลง JPEG ของหน้านั้น
   - คง Native Save Dialog (macOS) และปุ่ม `แชร์` Share Sheet (iPadOS) ของ PR #5 ไว้ครบทุกเงื่อนไข

---

## 5. เกณฑ์การยอมรับสำหรับ Tester (Acceptance Criteria)

- **AC-PDF-IMP-01 (จุดเริ่มและ Touch Target ≥ 44px)**:
  - หน้าไลบรารีทั้งแนวนอน (`1180×820`) และแนวตั้ง (`820×1180`) รวมถึง Empty State แสดงปุ่ม `นำเข้า PDF` (หรือ `PDF` ในแนวตั้ง) คู่กับ `+ สมุดใหม่` โดยไม่ซ้อนทับ ล้นจอ หรือขยับ Primary CTA และมีขนาด `≥ 44×44px` ทั้งใน Light และ Obsidian Dark Mode
- **AC-PDF-IMP-02 (นำเข้าสำเร็จ → สร้างสมุดใหม่ตรงวิชาและชื่อไฟล์)**:
  - ขณะกรองวิชา `Signals & Systems` กด `นำเข้า PDF` เลือกไฟล์ `Week05_Fourier.pdf` (3 หน้า) → แสดง Progress Dialog แล้วเปิดหน้าเขียนทันทีที่หน้า 1 ของสมุดใหม่ชื่อ `Week05 Fourier`, ผูกกับวิชา `Signals & Systems`, มีครบ 3 หน้า และกลับไลบรารีเห็นการ์ดแสดงพรีวิวปก PDF + ป้าย `PDF · 3 หน้า`
  - นำเข้าไฟล์ชื่อเดิมอีกครั้ง → สมุดใหม่ต้องได้ชื่อ `Week05 Fourier (2)` ไม่ทับเล่มเดิม; ขณะอยู่ที่ `สมุดทั้งหมด` สมุดใหม่ผูกหมวด `ทั่วไป`
- **AC-PDF-IMP-03 (สัดส่วนหน้า PDF หลายรูปแบบ — ไม่ยืดเป็น A4 ตายตัว)**:
  - นำเข้า PDF สไลด์แนวนอน `16:9` (หรือไฟล์ที่มีหน้าแนวตั้งผสมแนวนอน) → หน้าเขียนแสดงกระดาษตามสัดส่วนจริงของแต่ละหน้า, สไลด์แนวนอน fit เห็นเต็มแผ่นที่ `100%` ไม่โดน Bottom Capsule บัง, และเขียนปากกาได้ทั่วขอบถึงขอบของหน้า PDF นั้น
- **AC-PDF-IMP-04 (เขียน/ไฮไลต์/ลบแบบ Non-destructive + เพิ่มหน้าทดโจทย์)**:
  - บนหน้า PDF: เขียนปากกา + ลากไฮไลต์ทับตัวอักษร → ตัวอักษร PDF ด้านใต้ยังอ่านคมชัด (ไม่ถูกไฮไลต์กลบขุ่น); ใช้ยางลบลบเส้น หรือใช้ `ล้างเส้นทั้งหมดในหน้านี้` → ลบเฉพาะลายมือ พื้นหลัง PDF ยังอยู่ครบ (Undo ลายมือกลับได้)
  - แตะปุ่มพื้นหลังกระดาษบนหน้า PDF → แจ้งว่าเป็นพื้นหลัง PDF ต้นฉบับ (ตัวเลือกเปล่า/เส้น/กริด disabled); กด `+` เพิ่มหน้า → ได้หน้ากระดาษปกติที่เปลี่ยนพื้นหลังได้
- **AC-PDF-IMP-05 (Obsidian Dark Mode กับหน้า PDF)**:
  - สลับเป็น Obsidian Dark Mode ขณะเปิดหน้า PDF → พื้นหลัง PDF คงสีต้นฉบับ (ไม่ invert) และหมึกปากกาครบทั้ง 5 สี (ทั้งบน Canvas, Visual Nib และจานสี Toolbar) ต้องใช้ Light Ink Palette (`#181a20`, `#3b5bdb`, `#e03131`, `#099268`, `#7950f2`) เพื่อ contrast ≥ 3.9:1 บนพื้นขาว (และสีน้ำเงิน/แดง/เขียว/ม่วง ≥ 3.5:1 บนพื้นดำ); ปุ่มสี `primary` บน Toolbar มืดมีขอบวงแหวนสว่างอ่านชัด; เมื่อสลับไปหน้ากระดาษปกติในสมุดเดียวกัน กลับไปใช้ Dark Mode Ink Palette ตามเดิม
- **AC-PDF-IMP-06 (Persist หลังรีโหลด และเก็บกวาดพื้นที่เมื่อลบสมุด)**:
  - นำเข้า PDF, เขียนลายมือบนหน้า 2, รอสถานะบันทึกเสร็จ แล้วรีโหลดแอป → สมุด PDF, พื้นหลังทุกหน้า และลายมือกลับมาครบตรงตำแหน่ง
  - ลบสมุด PDF นั้น → key `pdf:<docId>:*` ใน IndexedDB ต้องถูกลบออกทั้งหมดไม่เหลือขยะค้าง
- **AC-PDF-IMP-07 (สถานะ Progress และการยกเลิกกลางคัน)**:
  - นำเข้าไฟล์ PDF หลายสิบหน้า (เช่น 30–50 หน้า) → แสดง Progress Dialog พร้อมปุ่ม `ยกเลิก`; เมื่อกดยกเลิกกลางคันต้องหยุดงาน, ปิด Dialog และไม่มีสมุดครึ่ง ๆ กลาง ๆ หรือ `pdf:<docId>:*` ค้างในไลบรารี/IndexedDB
  - กดยกเลิกใน File Picker ของระบบ → ไม่มี Error Dialog หรือ Toast
- **AC-PDF-IMP-08 (จัดการ Error: ไฟล์เสีย / ติดรหัสผ่าน / เกินเพดาน / พื้นที่เต็ม)**:
  - นำเข้าไฟล์ไม่ใช่ PDF (เช่น `.txt` เปลี่ยนชื่อเป็น `.pdf` หรือไฟล์เสีย), ไฟล์ติดรหัสผ่าน, ไฟล์ใหญ่กว่า `50 MB`, หรือไฟล์เกิน `150 หน้า` → แสดง Error Dialog พร้อมข้อความสาเหตุที่ถูกต้องและปุ่ม `เลือกไฟล์อื่น`, ไม่ crash และไม่สร้างสมุดเสียในคลัง
  - เมื่อจำลอง `QuotaExceededError` ระหว่างบันทึก → แจ้งเตือนพื้นที่เต็มและ rollback ไม่มีข้อมูลค้าง
- **AC-PDF-IMP-09 (ส่งออก PDF รวมพื้นหลัง PDF + ลายมือ และคงสัดส่วนหน้า)**:
  - ส่งออก PDF จากสมุดที่นำเข้า PDF และมีลายมือ (ทั้ง `ทั้งสมุด` และ `เฉพาะหน้าปัจจุบัน`) → ไฟล์ PDF ที่ได้แสดงภาพ PDF ต้นฉบับ + ลายมือปากกา/ไฮไลต์ครบตรงตำแหน่ง, คงสัดส่วนหน้าจริง (เช่น 16:9 แนวนอนไม่ถูกยืดเป็น A4 แนวตั้ง), และทำงานร่วมกับ Save Dialog / Share Sheet ของ PR #5 ได้ตามเดิม
- **AC-PDF-IMP-10 (Lazy Loading & ประสิทธิภาพบนไฟล์หลายสิบหน้า)**:
  - นำเข้า PDF 40+ หน้า: ระหว่างนำเข้าต้องไม่เรนเดอร์แคชครบทุกหน้า (แคชหน้าปกทันที, หน้าอื่นเรนเดอร์แบบ Lazy เมื่อเปิดหน้านั้น), เปิด Page Drawer ต้องไม่ค้าง (ใช้ Lazy Thumbnail), และหลังเปิดดูหลายหน้าแล้วกลับไลบรารีต้องคืนแคชในหน่วยความจำ

---

## 6. สิ่งที่ตัดออกตาม Ponytail Ultra (Skipped Intentionally)

- **ไม่ทำ "แทรกหน้า PDF เข้าสมุดเดิม"**: แยก 1 PDF = 1 สมุดใหม่ ตัด Modal เลือกปลายทางออก (เพิ่มเมื่อผู้ใช้ขอรวมหลายชีตในเล่มเดียวจริง ๆ)
- **ไม่ทำ "ปลดล็อก PDF ติดรหัสผ่านในแอป"**: ตรวจจับและแจ้งให้ปลดล็อกก่อนนำเข้า (ลดความซับซ้อน UI และความปลอดภัยรหัสผ่าน)
- **ไม่ทำ "นำเข้าหลายไฟล์พร้อมกัน (Batch Queue)"**: นำเข้าทีละ 1 ไฟล์ให้ flow สะอาดและเปิดหน้าเขียนทันที
- **ไม่ทำ iOS Share Extension ใน Phase 1**: ใช้ native iOS Files Picker ก่อน; ค่อยพิจารณาลงทะเบียน `CFBundleDocumentTypes` ("Open In") ใน Phase 2
