use std::path::{Path, PathBuf};
#[cfg(mobile)]
use tauri::Manager;

/// Writes an exported PDF (raw request body) and returns where it went, or None if the user cancelled.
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
    Ok(Some(path.display().to_string()))
}

/// iPad: the system Share Sheet as a popover pointing at the share button (#13). navigator.share in WKWebView
/// has no anchor, so iPadOS showed it in the top-left corner. `rect` = the button in CSS px (= web view points).
/// Only files this app exported (Documents/<valid name>.pdf) can be shared.
#[tauri::command]
fn share_pdf(window: tauri::WebviewWindow, path: String, rect: [f64; 4]) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let doc = window.path().document_dir().map_err(|e| e.to_string())?;
        let path = PathBuf::from(path);
        if !shareable(&doc, &path) {
            return Err("share_pdf: not an exported PDF".into());
        }
        return ios::present_share_sheet(&window, &path, rect);
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (window, path, rect);
        Err("share_pdf: iPad only".into())
    }
}

/// An exported PDF that exists, directly in the app's Documents folder
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn shareable(doc: &Path, path: &Path) -> bool {
    path.parent() == Some(doc)
        && path.file_name().and_then(|n| n.to_str()).is_some_and(valid_name)
        && path.is_file()
}

#[cfg(target_os = "ios")]
mod ios {
    use objc2::encode::{Encode, Encoding};
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use std::path::Path;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGRect([f64; 4]); // origin.x, origin.y, size.width, size.height
    unsafe impl Encode for CGRect {
        const ENCODING: Encoding = Encoding::Struct(
            "CGRect",
            &[Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]), Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING])],
        );
    }

    // UIActivityViewController with the file, presented from the web view's controller as a popover anchored on rect
    pub fn present_share_sheet(window: &tauri::WebviewWindow, path: &Path, rect: [f64; 4]) -> Result<(), String> {
        let file = std::ffi::CString::new(path.to_str().ok_or("bad path")?).map_err(|e| e.to_string())?;
        window
            .with_webview(move |wv| unsafe {
                let path: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: file.as_ptr()];
                let url: *mut AnyObject = msg_send![class!(NSURL), fileURLWithPath: path];
                let items: *mut AnyObject = msg_send![class!(NSArray), arrayWithObject: url];
                let sheet: *mut AnyObject = msg_send![class!(UIActivityViewController), alloc];
                let sheet: *mut AnyObject =
                    msg_send![sheet, initWithActivityItems: items, applicationActivities: std::ptr::null_mut::<AnyObject>()];
                let popover: *mut AnyObject = msg_send![sheet, popoverPresentationController];
                if !popover.is_null() {
                    let _: () = msg_send![popover, setSourceView: wv.inner() as *mut AnyObject];
                    let _: () = msg_send![popover, setSourceRect: CGRect(rect)];
                }
                let done: Option<&block2::Block<dyn Fn()>> = None;
                let _: () = msg_send![wv.view_controller() as *mut AnyObject, presentViewController: sheet, animated: Bool::YES, completion: done];
                let _: () = msg_send![sheet, release]; // alloc/init owned it; presenting keeps its own reference
            })
            .map_err(|e| e.to_string())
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
    fn shares_only_exported_pdfs() {
        let doc = std::env::temp_dir().join(format!("cedt-share-test-{}", std::process::id()));
        std::fs::create_dir_all(doc.join("sub")).unwrap();
        for f in ["a.pdf", "sub/b.pdf", "c.txt"] {
            std::fs::write(doc.join(f), b"%PDF-").unwrap();
        }
        assert!(shareable(&doc, &doc.join("a.pdf")));
        for bad in [doc.join("sub/b.pdf"), doc.join("c.txt"), doc.join("missing.pdf"), doc.join("../a.pdf"), PathBuf::from("/etc/hosts")] {
            assert!(!shareable(&doc, &bad), "{}", bad.display());
        }
        std::fs::remove_dir_all(&doc).unwrap();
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
