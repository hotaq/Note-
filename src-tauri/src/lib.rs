use std::path::{Path, PathBuf};
#[cfg(mobile)]
use tauri::Manager;

/// Writes an exported PDF (raw request body) and returns where it went (desktop: the path, iPad: the file name),
/// or None if the user cancelled.
/// Desktop: a native Save dialog opened here in Rust, so the path always comes from the dialog — the webview
/// never sends a path and needs no dialog permission. Cancel writes nothing.
/// iOS: the app's Documents folder, shown in the Files app
/// (Info.ios.plist turns on UIFileSharingEnabled + LSSupportsOpeningDocumentsInPlace).
/// The file name arrives percent-encoded in the `x-file-name` header (Thai titles are not valid header bytes).
/// async: runs off the main thread, which the blocking dialog requires.
#[tauri::command]
async fn save_pdf(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw PDF bytes".into());
    };
    if !bytes.starts_with(b"%PDF-") {
        return Err("not a PDF".into());
    }
    let encoded = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing file name")?;
    let name = percent_decode(encoded).filter(|n| valid_name(n)).ok_or("bad file name")?;

    #[cfg(desktop)]
    let path = {
        use tauri_plugin_dialog::DialogExt;
        let Some(picked) = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|e| e.to_string())?;
        if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
            return Err("ต้องบันทึกเป็นไฟล์ .pdf".into());
        }
        path // the Save panel already asked before replacing an existing file
    };
    #[cfg(mobile)]
    let path = {
        let dir = app.path().document_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        unused_path(&dir, &name)
    };
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    // iPad: just the file name; the web view needs no sandbox path (shown as Files › On My iPad › CEDT Notes)
    #[cfg(mobile)]
    return Ok(path.file_name().and_then(|n| n.to_str()).map(String::from));
    #[cfg(desktop)]
    Ok(Some(path.display().to_string()))
}

/// iPad: the system Share Sheet as a popover pointing at the share button (#13); navigator.share in WKWebView has
/// no anchor, so iPadOS showed it in the top-left corner. The web view sends only a file name: Rust takes the
/// one-sheet reservation first, then shares a private copy of Documents/<name> (see share::Ticket), so a second
/// tap can't touch the first sheet's file and Documents can be changed from the Files app without effect.
/// `rect` = the share button in CSS px (= web view points); anything odd falls back to the view centre.
/// async: waits for the main thread, which presents the sheet.
#[tauri::command]
async fn share_pdf(window: tauri::WebviewWindow, name: String, rect: [f64; 4]) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let doc = window.path().document_dir().map_err(|e| e.to_string())?;
        share::request(&doc, &name, &share::base(), |ticket, copy| ios::present_share_sheet(&window, ticket, copy, rect))
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (window, name, rect);
        Err("share_pdf: iPad only".into())
    }
}

/// The popover anchor: the button's rect when it is finite, non-empty and inside the view; else the view centre
#[cfg(any(target_os = "ios", test))]
fn anchor(rect: [f64; 4], view: [f64; 4]) -> [f64; 4] {
    let ([x, y, w, h], [vx, vy, vw, vh]) = (rect, view);
    let ok = rect.iter().all(|v| v.is_finite()) && w > 0.0 && h > 0.0 && x >= vx && y >= vy && x + w <= vx + vw && y + h <= vy + vh;
    if ok { rect } else { [vx + vw / 2.0, vy + vh / 2.0, 1.0, 1.0] }
}

// Private copies for the Share Sheet. Unix only (iOS; tests on the Mac).
#[cfg(any(target_os = "ios", all(test, unix)))]
mod share {
    use std::io::Read;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

    static OPEN: AtomicBool = AtomicBool::new(false); // one sheet at a time, reserved before anything else
    static SEQ: AtomicU64 = AtomicU64::new(0);
    /// Largest file shared (#22): a 150-page export (the PDF import limit) at ~1.3 MB per 2× JPEG page. Bigger ones
    /// stay in Files; the cap bounds the temporary copy and how long it holds the one-sheet reservation.
    /// Decimal (200,000,000 bytes) so the "200 MB" users read is the real limit.
    pub const MAX_BYTES: u64 = 200_000_000;
    pub fn too_big(max: u64) -> String {
        format!("ไฟล์ใหญ่เกิน {} MB แชร์จากแอปไม่ได้ — เปิดจาก Files › On My iPad › CEDT Notes แทน", max / 1_000_000)
    }
    /// Copy at most `max` bytes, counted while copying (a file that grows after it was checked is caught too)
    pub fn capped(src: &mut impl Read, dst: &mut impl std::io::Write, max: u64) -> Result<(), String> {
        match std::io::copy(&mut src.take(max + 1), dst) {
            Ok(n) if n > max => Err(too_big(max)),
            Ok(_) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// <app tmp>/share: only this app's copies live here
    #[cfg_attr(test, allow(dead_code))]
    pub fn base() -> PathBuf {
        std::env::temp_dir().join("share")
    }
    /// App start: copies left by a crash or a kill
    #[cfg_attr(test, allow(dead_code))]
    pub fn sweep(base: &Path) {
        let _ = std::fs::remove_dir_all(base);
    }

    /// One share tap. A sheet already open (a second tap) → Ok and nothing else: no copy, no second sheet, and no
    /// error for the user to see (BUG-38). Otherwise the copy goes to `present`, which owns the ticket from then on.
    pub fn request(doc: &Path, name: &str, base: &Path, present: impl FnOnce(Ticket, &Path) -> Result<(), String>) -> Result<(), String> {
        let Some(mut ticket) = Ticket::reserve() else { return Ok(()) };
        let copy = ticket.copy(doc, name, base, MAX_BYTES)?;
        present(ticket, &copy)
    }

    /// The sheet reservation plus this request's copy. Dropping it (sheet closed, cancel, any failure) removes
    /// the copy, half-written or not, and frees the reservation.
    pub struct Ticket {
        dir: Option<PathBuf>,
    }
    impl Ticket {
        pub fn reserve() -> Option<Ticket> {
            (!OPEN.swap(true, Ordering::AcqRel)).then(|| Ticket { dir: None }) // lazy: a refused one must not drop (and free) anything
        }
        /// Copy Documents/<name> into a new 0700 folder of its own as a 0600 file. Only a plain, visible .pdf name
        /// (no folders, no ".."); the source must be a regular file: a symlink fails at open (O_NOFOLLOW),
        /// O_NONBLOCK keeps a FIFO from hanging, and the type is read from the open descriptor (no swap in between).
        /// At most `max` bytes: a file already bigger is refused from its size before anything is written (fast), and
        /// the copy itself stops past `max` (the size can change after it was read).
        pub fn copy(&mut self, doc: &Path, name: &str, base: &Path, max: u64) -> Result<PathBuf, String> {
            if !super::valid_name(name) {
                return Err("share_pdf: bad file name".into());
            }
            let mut src = std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(doc.join(name))
                .map_err(|_| "share_pdf: not an exported PDF")?;
            let meta = src.metadata().map_err(|e| e.to_string())?;
            if !meta.is_file() {
                return Err("share_pdf: not a regular file".into());
            }
            if meta.len() > max {
                return Err(too_big(max));
            }
            let err = |e: std::io::Error| e.to_string();
            std::fs::DirBuilder::new().recursive(true).mode(0o700).create(base).map_err(err)?;
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
            let dir = base.join(format!("{stamp}-{}", SEQ.fetch_add(1, Ordering::Relaxed)));
            std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(err)?; // fails if it exists: always a new one
            self.dir = Some(dir.clone());
            let path = dir.join(name);
            let mut dst = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path).map_err(err)?;
            capped(&mut src, &mut dst, max)?; // over the cap: the partial copy goes with the ticket
            Ok(path)
        }
    }
    impl Drop for Ticket {
        fn drop(&mut self) {
            if let Some(dir) = self.dir.take() {
                let _ = std::fs::remove_dir_all(dir);
            }
            OPEN.store(false, Ordering::Release);
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use crate::share::Ticket;
    use block2::RcBlock;
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use std::cell::Cell;
    use std::ffi::{CStr, CString};
    use std::path::Path;
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::sync::{Arc, Mutex};

    const WAITING: u8 = 0;
    const STARTED: u8 = 1; // the main thread took the request
    const GAVE_UP: u8 = 2; // timed out first: the main thread must not present it any more

    pub fn present_share_sheet(window: &tauri::WebviewWindow, ticket: Ticket, file: &Path, rect: [f64; 4]) -> Result<(), String> {
        let file = CString::new(file.to_str().ok_or("bad path")?).map_err(|e| e.to_string())?;
        let state = Arc::new(AtomicU8::new(WAITING));
        let slot = Arc::new(Mutex::new(Some(ticket))); // whoever wins `state` takes the ticket
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let (state2, slot2) = (state.clone(), slot.clone());
        let queued = window.with_webview(move |wv| {
            if state2.compare_exchange(WAITING, STARTED, Ordering::AcqRel, Ordering::Acquire).is_err() {
                return;
            }
            let ticket = slot2.lock().ok().and_then(|mut t| t.take());
            let _ = tx.send(unsafe { present(wv.inner().cast(), wv.view_controller().cast(), &file, rect, ticket) });
        });
        let give_up = |why: String| {
            drop(slot.lock().ok().and_then(|mut t| t.take())); // removes the copy, frees the reservation
            Err(why)
        };
        if let Err(e) = queued {
            return give_up(e.to_string());
        }
        match rx.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(result) => result,
            Err(_) if state.compare_exchange(WAITING, GAVE_UP, Ordering::AcqRel, Ordering::Acquire).is_ok() => {
                give_up("share_pdf: no answer from the UI".into())
            }
            Err(_) => rx.recv().unwrap_or_else(|_| Err("share_pdf: the UI stopped".into())), // already presenting: wait for it
        }
    }

    // Main thread. UIActivityViewController with the copy, a popover on the button, presented from the web view's
    // controller; the ticket (copy + reservation) is dropped when the sheet closes, or right away on any failure.
    unsafe fn present(view: *mut AnyObject, presenter: *mut AnyObject, file: &CStr, rect: [f64; 4], ticket: Option<Ticket>) -> Result<(), String> {
        let ticket = ticket.ok_or("share_pdf: request lost")?;
        let (Some(view), Some(presenter)) = (unsafe { view.as_ref() }, unsafe { presenter.as_ref() }) else {
            return Err("share_pdf: nothing to present from".into());
        };
        let open: Option<Retained<AnyObject>> = unsafe { msg_send![presenter, presentedViewController] };
        if open.is_some() {
            return Err("share_pdf: something else is presented".into());
        }
        let path: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSString), stringWithUTF8String: file.as_ptr()] };
        let url: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSURL), fileURLWithPath: &*path.ok_or("bad path")?] };
        let items: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSArray), arrayWithObject: &*url.ok_or("bad url")?] };
        let sheet: Allocated<AnyObject> = unsafe { msg_send![class!(UIActivityViewController), alloc] };
        let sheet: Option<Retained<AnyObject>> =
            unsafe { msg_send![sheet, initWithActivityItems: &*items.ok_or("bad items")?, applicationActivities: None::<&AnyObject>] };
        let sheet = sheet.ok_or("share_pdf: could not create the Share Sheet")?;
        let b: CGRect = unsafe { msg_send![view, bounds] };
        let [x, y, w, h] = super::anchor(rect, [b.origin.x, b.origin.y, b.size.width, b.size.height]);
        let popover: Option<Retained<AnyObject>> = unsafe { msg_send![&*sheet, popoverPresentationController] };
        if let Some(p) = popover {
            let _: () = unsafe { msg_send![&*p, setSourceView: view] };
            let _: () = unsafe { msg_send![&*p, setSourceRect: CGRect::new(CGPoint::new(x, y), CGSize::new(w, h))] };
        }
        // completionWithItemsHandler(activityType, completed, returnedItems, error): runs once the sheet is gone
        let held = Cell::new(Some(ticket));
        let closed = RcBlock::new(move |_: *mut AnyObject, _: Bool, _: *mut AnyObject, _: *mut AnyObject| drop(held.take()));
        let _: () = unsafe { msg_send![&*sheet, setCompletionWithItemsHandler: &*closed] };
        let done: Option<&block2::Block<dyn Fn()>> = None;
        let _: () = unsafe { msg_send![presenter, presentViewController: &*sheet, animated: Bool::YES, completion: done] };
        Ok(())
    }
}

/// A plain, visible .pdf file name. Folders and ".." are rejected, not stripped silently.
fn valid_name(name: &str) -> bool {
    !name.contains(['/', '\\'])
        && !name.contains("..")
        && !name.starts_with('.')
        && name.len() > 4
        && name.to_lowercase().ends_with(".pdf")
}

/// "a.pdf" → "a (2).pdf" … so an export never overwrites an earlier file (iOS has no Save dialog)
#[cfg_attr(desktop, allow(dead_code))]
fn unused_path(dir: &Path, name: &str) -> PathBuf {
    let stem = &name[..name.len() - 4];
    let mut path = dir.join(name);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}).pdf"));
        n += 1;
    }
    path
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            out.push(u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|_app| {
            #[cfg(target_os = "ios")]
            share::sweep(&share::base()); // Share Sheet copies left by a crash or a kill
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_pdf, share_pdf])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_thai_names() {
        assert_eq!(percent_decode("%E0%B8%A7%E0%B8%B4%E0%B8%8A%E0%B8%B2.pdf").as_deref(), Some("วิชา.pdf"));
        assert_eq!(percent_decode("%ZZ"), None);
        assert_eq!(percent_decode("%E0"), None);
    }

    #[test]
    fn rejects_paths_and_hidden_names() {
        assert!(valid_name("Math_II_สัปดาห์_5.pdf") && valid_name("A.PDF"));
        for bad in ["../x.pdf", "/tmp/x.pdf", "a/b.pdf", "a\\b.pdf", "x..pdf", ".hidden.pdf", ".pdf", "x.txt", ""] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    // One test: the reservation is process-wide, parallel tests would race for it
    #[cfg(unix)]
    #[test]
    fn share_copies_are_private_reserved_and_cleaned_up() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("cedt-share-test-{}", std::process::id()));
        let (doc, base) = (root.join("Documents"), root.join("tmp/share"));
        std::fs::create_dir_all(doc.join("sub")).unwrap();
        std::fs::create_dir_all(doc.join("dir.pdf")).unwrap();
        std::fs::write(doc.join("a.pdf"), b"%PDF-a").unwrap();
        std::fs::write(doc.join("sub/b.pdf"), b"%PDF-b").unwrap();
        std::fs::write(doc.join("c.txt"), b"x").unwrap();
        std::fs::write(root.join("secret.pdf"), b"outside").unwrap();
        std::os::unix::fs::symlink(root.join("secret.pdf"), doc.join("link.pdf")).unwrap();
        std::os::unix::fs::symlink(doc.join("a.pdf"), doc.join("inner-link.pdf")).unwrap();
        let fifo = std::ffi::CString::new(doc.join("pipe.pdf").to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;

        // a private copy: own 0700 folder, 0600 file, same bytes
        let mut first = share::Ticket::reserve().expect("free");
        let copy = first.copy(&doc, "a.pdf", &base, share::MAX_BYTES).unwrap();
        assert_eq!(std::fs::read(&copy).unwrap(), b"%PDF-a");
        assert_eq!((mode(copy.parent().unwrap()), mode(&copy)), (0o700, 0o600));
        // a second request while the first sheet is up is refused before touching anything
        assert!(share::Ticket::reserve().is_none());
        assert!(copy.exists());
        // BUG-38: a second tap while the sheet is up is quietly ignored: Ok, nothing presented, no new copy
        let before = std::fs::read_dir(&base).unwrap().count();
        assert_eq!(share::request(&doc, "a.pdf", &base, |_, _| panic!("a second sheet")), Ok(()));
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), before);
        assert!(copy.exists() && share::Ticket::reserve().is_none());
        // sheet closed → copy gone, reservation free; the next request gets a new folder
        drop(first);
        assert!(!copy.parent().unwrap().exists());
        let mut next = share::Ticket::reserve().expect("free again");
        let copy2 = next.copy(&doc, "a.pdf", &base, share::MAX_BYTES).unwrap();
        assert_ne!(copy2.parent(), copy.parent());
        drop(next);
        // a free request copies and hands the ticket to the sheet; errors still reach the caller
        let mut shown = None;
        assert_eq!(share::request(&doc, "a.pdf", &base, |t, c| { shown = Some((t, c.to_path_buf())); Ok(()) }), Ok(()));
        let (t, c) = shown.take().unwrap();
        assert!(c.exists() && share::Ticket::reserve().is_none());
        drop(t);
        assert!(!c.exists());
        assert_eq!(share::request(&doc, "link.pdf", &base, |_, _| panic!("no sheet")), Err("share_pdf: not an exported PDF".into()));
        assert!(share::Ticket::reserve().is_some()); // freed again (dropped right away)
        // refused sources leave nothing behind
        for bad in ["link.pdf", "inner-link.pdf", "dir.pdf", "pipe.pdf", "missing.pdf", "sub/b.pdf", "../secret.pdf", ".a.pdf", "c.txt", ""] {
            let mut t = share::Ticket::reserve().unwrap();
            assert!(t.copy(&doc, bad, &base, share::MAX_BYTES).is_err(), "{bad}");
        }
        // #22 size cap: exactly at the cap is fine; one byte over is refused from the file size before any folder or
        // copy is made (checked while the ticket is still held), and the reservation is freed
        let mut t = share::Ticket::reserve().unwrap();
        assert_eq!(std::fs::read(t.copy(&doc, "a.pdf", &base, 6).unwrap()).unwrap(), b"%PDF-a");
        drop(t);
        let mut t = share::Ticket::reserve().unwrap();
        let big = t.copy(&doc, "a.pdf", &base, 5).unwrap_err();
        assert!(big.starts_with("ไฟล์ใหญ่เกิน"), "{big}");
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 0);
        drop(t);
        assert!(share::Ticket::reserve().is_some());
        // ...and the copy itself stops past the cap (a file that grew after its size was read)
        let mut out = Vec::new();
        assert!(share::capped(&mut &b"%PDF-abcdef"[..], &mut out, 6).unwrap_err().starts_with("ไฟล์ใหญ่เกิน"));
        assert_eq!(out.len(), 7); // 11 bytes offered: reading stopped at cap + 1, never more
        out.clear();
        assert_eq!(share::capped(&mut &b"%PDF-a"[..], &mut out, 6), Ok(()));
        assert_eq!(out, b"%PDF-a");
        // the limit users read is the real one: "200 MB" for a 200,000,000-byte cap (one byte more is refused)
        assert!(share::too_big(share::MAX_BYTES).contains("ใหญ่เกิน 200 MB") && share::MAX_BYTES == 200_000_000);
        // copy failure (folder can't be written) → error, nothing left, reservation freed
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o500)).unwrap();
        let mut t = share::Ticket::reserve().unwrap();
        assert!(t.copy(&doc, "a.pdf", &base, share::MAX_BYTES).is_err());
        drop(t);
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 0);
        // app start sweeps copies left by a crash
        std::fs::create_dir_all(base.join("stale")).unwrap();
        std::fs::write(base.join("stale/old.pdf"), b"x").unwrap();
        share::sweep(&base);
        assert!(!base.exists() && doc.join("a.pdf").exists());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn anchors_on_a_real_button_rect_only() {
        let view = [0.0, 0.0, 1024.0, 768.0];
        assert_eq!(anchor([500.0, 600.0, 88.0, 44.0], view), [500.0, 600.0, 88.0, 44.0]);
        for bad in [[f64::NAN, 0.0, 10.0, 10.0], [0.0, 0.0, f64::INFINITY, 10.0], [10.0, 10.0, 0.0, 44.0], [10.0, 10.0, -5.0, 44.0], [1000.0, 10.0, 88.0, 44.0], [-1.0, 10.0, 88.0, 44.0]] {
            assert_eq!(anchor(bad, view), [512.0, 384.0, 1.0, 1.0], "{bad:?}");
        }
    }

    #[test]
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("cedt-pdf-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.pdf"), b"x").unwrap();
        assert_eq!(unused_path(&dir, "a.pdf"), dir.join("a (2).pdf"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
