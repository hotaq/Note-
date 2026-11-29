# CEDT Notes บน iPad (iOS)

## สิ่งที่ต้องมี
- macOS + Xcode (ทดสอบกับ Xcode 27.2, iOS 27.2 SDK + simulator runtime) และ `xcode-select -p` ต้องชี้ไปที่ `/Applications/Xcode.app/...`
- Rust targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`
- CocoaPods, xcodegen (`tauri ios init` ติดตั้ง libimobiledevice ผ่าน Homebrew ให้เองถ้ายังไม่มี)
- Node + `npm install`
- เวอร์ชันของ crate `tauri` (src-tauri/Cargo.lock) กับ `@tauri-apps/api` (package.json) ต้องอยู่ major/minor เดียวกัน (ตอนนี้ 2.12) — `tauri ios build` จะหยุดถ้าไม่ตรง

## ค่าที่ตั้งไว้
- `src-tauri/gen/apple/` คือโปรเจกต์ Xcode ที่ `tauri ios init` สร้าง (commit ไว้แล้ว ไม่ต้อง init ซ้ำ)
- iPad อย่างเดียว: `TARGETED_DEVICE_FAMILY: "2"` ใน `gen/apple/project.yml` และรองรับทั้ง 4 ทิศ (แนวตั้ง/แนวนอน) ใน `Info.plist`
- iOS ขั้นต่ำ **18.0** (`bundle.iOS.minimumSystemVersion` ใน `tauri.conf.json`, `deploymentTarget` ใน `project.yml` และ `IPHONEOS_DEPLOYMENT_TARGET` ใน `project.pbxproj`): ตัวอ่าน PDF (`pdfjs-dist` legacy build, ฟีเจอร์นำเข้า PDF) รองรับ Safari 18+ ตาม FAQ ของ pdf.js — เวอร์ชันต่ำกว่านั้นมี syntax/API ที่ pdf.js ใช้ไม่ครบ (เจ้าของเลือกขยับจาก 15.0 ใน PR #16, BUG-31); ผลคือรองรับ iPad ที่อัปเดตเป็น iPadOS 18 ได้ (ประมาณรุ่นปี 2018 ขึ้นไป)
- Bundle identifier: `com.goffuytt.tauriipad` (เดียวกับ desktop) ชื่อที่แสดง: `CEDT Notes`
- `src-tauri/Info.ios.plist` (`UIFileSharingEnabled`, `LSSupportsOpeningDocumentsInPlace`) ถูก merge เข้า Info.plist ตอน `tauri ios build/dev` — ถ้าเปิด Xcode แล้วกด Run เองจะไม่ผ่านขั้นนี้ ให้สั่งผ่าน CLI เสมอ
- ถ้าแก้ `project.yml` ให้รัน `xcodegen generate` ใน `src-tauri/gen/apple`

## รันบน iPad simulator
```bash
npm run tauri ios build -- --debug --target aarch64-sim     # build ครั้งแรกนาน (ดูเวลาใน PR)
APP="$(find src-tauri/gen/apple/build -name 'CEDT Notes.app' -path '*iphonesimulator*' | head -1)"
xcrun simctl boot "iPad Pro 11-inch (M5)"
open /Applications/Xcode.app/Contents/Applications/DeviceHub.app   # Xcode 27: "Device Hub" แทนแอป Simulator
xcrun simctl install booted "$APP"
xcrun simctl launch booted com.goffuytt.tauriipad
# ไฟล์ PDF ที่ส่งออก (Documents ของแอป)
open "$(xcrun simctl get_app_container booted com.goffuytt.tauriipad data)/Documents"
xcrun simctl shutdown all                                  # ปิดเมื่อเสร็จ
```
หรือ `npm run tauri ios dev "iPad Pro 11-inch (M5)"` (เปิด Vite + live reload; ปิดด้วย Ctrl+C)

**ใช้งานใน simulator (Device Hub)**
- คลิกเมาส์ = แตะนิ้ว (`pointerType="touch"`, กว้าง 40×40px) จึงโดน palm rejection — เปิด ⋯ → "อนุญาตวาดด้วยนิ้ว" ก่อนวาด (บน iPad จริงใช้ Apple Pencil ได้เลย)
- ถ้าคลิกแล้วไม่ติด ให้คลิกที่แถบหัวหน้าต่าง Device Hub หนึ่งครั้งก่อน (ต้องได้ focus)
- `xcrun simctl io booted screenshot` ไม่ติด Share Sheet (เป็น remote UI) ให้แคปจากหน้าต่าง Device Hub แทน
- ปุ่มหมุนจออยู่แถบล่างของ Device Hub

## ผลทดสอบบน simulator (iPad Pro 11-inch (M5), iPadOS 27.2)
| รายการ | ผล |
|---|---|
| เปิดแอป / หน้าไลบรารี แนวตั้ง + แนวนอน | ✓ |
| แตะครั้งเดียวสร้างสมุด (Quick Create) | ✓ |
| วาด (โหมดนิ้ว) / ยางลบ | ✓ หลังแก้เกณฑ์ palm (ดูด้านล่าง) |
| บันทึก → ปิดแล้วเปิดแอปใหม่ → สมุดและเส้นยังอยู่ (IndexedDB) | ✓ |
| ส่งออก PDF → ไฟล์ใน Documents ของแอป (`%PDF-` 1 หน้า) | ✓ |
| ปุ่มแชร์ (`navigator.canShare` = true) → Share Sheet ของระบบ (Save to Files / Print / Markup) | ✓ (sheet เกาะมุมซ้ายบน ไม่ชี้ที่ปุ่ม) |
| Apple Pencil แรงกด / palm rejection จริง | ยังไม่ได้ทดสอบ (ต้องเครื่องจริง) |

**แก้เพราะ iOS:** WebKit บน iOS รายงานปลายนิ้วกว้าง ~40px แต่เดิมโค้ด (สเปก §4.2) ตัดทุกจุดสัมผัสที่ > 30px ว่าเป็นฝ่ามือ ทำให้นิ้วใช้ไม่ได้เลย (ลากเลื่อน, ซูมสองนิ้ว, วาดด้วยนิ้ว) จึงยกเกณฑ์เป็น 80px (`PALM_PX` ใน `src/Editor.tsx`) — ควรปรับค่าอีกครั้งบนเครื่องจริง

## ลงเครื่อง iPad จริง (ยังไม่ได้ทำ)
1. เพิ่ม Apple ID ใน Xcode → Settings → Accounts (บัญชีฟรีใช้ได้ แต่แอปหมดอายุใน 7 วัน; ส่ง TestFlight/App Store ต้องมี Apple Developer Program)
2. ตั้ง signing team: `APPLE_DEVELOPMENT_TEAM=<Team ID> npm run tauri ios init` หรือใส่ `bundle.iOS.developmentTeam` ใน `tauri.conf.json` (อย่า commit ข้อมูลบัญชีส่วนตัว)
3. ถ้า bundle id `com.goffuytt.tauriipad` ถูกใช้แล้วใน Apple ID อื่น ให้เปลี่ยนเป็น id ของทีมเอง (การเปลี่ยน id = แอปใหม่ ข้อมูลในเครื่องไม่ย้ายตาม)
4. เสียบ iPad, กด Trust, เปิด Developer Mode (Settings → Privacy & Security → Developer Mode)
5. `npm run tauri ios dev --open` (เลือกเครื่อง) หรือ `npm run tauri ios build` แล้วติดตั้งผ่าน Xcode
6. บน iPad: Settings → General → VPN & Device Management → เชื่อถือ developer (กรณีบัญชีฟรี)
7. ตรวจบนเครื่องจริง: Apple Pencil แรงกด/palm rejection, Share Sheet (`navigator.share`), ไฟล์ PDF ใน Files › On My iPad › CEDT Notes (issue #4)
