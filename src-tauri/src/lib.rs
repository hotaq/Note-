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
        .invoke_handler(tauri::generate_handler![save_pdf])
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
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("cedt-pdf-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.pdf"), b"x").unwrap();
        assert_eq!(unused_path(&dir, "a.pdf"), dir.join("a (2).pdf"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
