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
/// no anchor, so iPadOS showed it in the top-left corner. The web view sends only a file name: Rust builds the
/// path under Documents, opens it without following symlinks and shares a copy in the app's own tmp folder
/// (Documents can be changed from the Files app; the copy can't be swapped after the check).
/// `rect` = the share button in CSS px (= web view points); anything odd falls back to the view centre.
/// async: waits for the main thread, which presents the sheet.
#[tauri::command]
async fn share_pdf(window: tauri::WebviewWindow, name: String, rect: [f64; 4]) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let doc = window.path().document_dir().map_err(|e| e.to_string())?;
        let copy = share_copy(&doc, &name, &std::env::temp_dir().join("share"))?;
        ios::present_share_sheet(&window, &copy, rect)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (window, name, rect);
        Err("share_pdf: iPad only".into())
    }
}

/// Copy Documents/<name> into out_dir (emptied first) and return the copy. Only a plain, visible .pdf name
/// (no folders, no ".."); the file must be a regular file: a symlink fails at open (O_NOFOLLOW), O_NONBLOCK
/// keeps a FIFO from hanging, and the type is read from the open descriptor, so nothing can be swapped in between.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn share_copy(doc: &Path, name: &str, out_dir: &Path) -> Result<PathBuf, String> {
    use std::os::unix::fs::OpenOptionsExt;
    if !valid_name(name) {
        return Err("share_pdf: bad file name".into());
    }
    let mut src = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(doc.join(name))
        .map_err(|_| "share_pdf: not an exported PDF")?;
    if !src.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("share_pdf: not a regular file".into());
    }
    let _ = std::fs::remove_dir_all(out_dir); // the previous share's copy
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let copy = out_dir.join(name);
    let mut dst = std::fs::File::create(&copy).map_err(|e| e.to_string())?;
    std::io::copy(&mut src, &mut dst).map_err(|e| e.to_string())?;
    Ok(copy)
}

/// The popover anchor: the button's rect when it is finite, non-empty and inside the view; else the view centre
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn anchor(rect: [f64; 4], view: [f64; 4]) -> [f64; 4] {
    let ([x, y, w, h], [vx, vy, vw, vh]) = (rect, view);
    let ok = rect.iter().all(|v| v.is_finite()) && w > 0.0 && h > 0.0 && x >= vx && y >= vy && x + w <= vx + vw && y + h <= vy + vh;
    if ok { rect } else { [vx + vw / 2.0, vy + vh / 2.0, 1.0, 1.0] }
}

#[cfg(target_os = "ios")]
mod ios {
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use std::ffi::{CStr, CString};
    use std::path::Path;

    pub fn present_share_sheet(window: &tauri::WebviewWindow, file: &Path, rect: [f64; 4]) -> Result<(), String> {
        let file = CString::new(file.to_str().ok_or("bad path")?).map_err(|e| e.to_string())?;
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        window
            .with_webview(move |wv| {
                let _ = tx.send(unsafe { present(wv.inner().cast(), wv.view_controller().cast(), &file, rect) });
            })
            .map_err(|e| e.to_string())?;
        rx.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "share_pdf: no answer from the UI".to_string())?
    }

    // Main thread. UIActivityViewController with the file, a popover on the button, presented from the web view's controller
    unsafe fn present(view: *mut AnyObject, presenter: *mut AnyObject, file: &CStr, rect: [f64; 4]) -> Result<(), String> {
        let (Some(view), Some(presenter)) = (unsafe { view.as_ref() }, unsafe { presenter.as_ref() }) else {
            return Err("share_pdf: nothing to present from".into());
        };
        let open: Option<Retained<AnyObject>> = unsafe { msg_send![presenter, presentedViewController] };
        if open.is_some() {
            return Err("share_pdf: a sheet is already open".into()); // a second tap while the sheet is up
        }
        let path: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSString), stringWithUTF8String: file.as_ptr()] };
        let url: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSURL), fileURLWithPath: &*path.ok_or("bad path")?] };
        let items: Retained<AnyObject> = unsafe { msg_send![class!(NSArray), arrayWithObject: &*url.ok_or("bad url")?] };
        let sheet: Allocated<AnyObject> = unsafe { msg_send![class!(UIActivityViewController), alloc] };
        let sheet: Retained<AnyObject> = unsafe { msg_send![sheet, initWithActivityItems: &*items, applicationActivities: None::<&AnyObject>] };
        let b: CGRect = unsafe { msg_send![view, bounds] };
        let [x, y, w, h] = super::anchor(rect, [b.origin.x, b.origin.y, b.size.width, b.size.height]);
        let popover: Option<Retained<AnyObject>> = unsafe { msg_send![&*sheet, popoverPresentationController] };
        if let Some(p) = popover {
            let _: () = unsafe { msg_send![&*p, setSourceView: view] };
            let _: () = unsafe { msg_send![&*p, setSourceRect: CGRect::new(CGPoint::new(x, y), CGSize::new(w, h))] };
        }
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

    #[test]
    fn shares_only_regular_pdfs_in_documents() {
        let root = std::env::temp_dir().join(format!("cedt-share-test-{}", std::process::id()));
        let (doc, out) = (root.join("Documents"), root.join("tmp/share"));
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

        let copy = share_copy(&doc, "a.pdf", &out).unwrap();
        assert_eq!((copy.parent().unwrap(), std::fs::read(&copy).unwrap()), (out.as_path(), b"%PDF-a".to_vec()));
        for bad in ["link.pdf", "inner-link.pdf", "dir.pdf", "pipe.pdf", "missing.pdf", "sub/b.pdf", "../secret.pdf", ".a.pdf", "c.txt", ""] {
            assert!(share_copy(&doc, bad, &out).is_err(), "{bad}");
        }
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
