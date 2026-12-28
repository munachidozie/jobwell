// Bring-your-own-cloud sync file I/O. The app writes an encrypted backup to a
// folder the user controls (e.g. inside their Dropbox/Drive); their other
// devices read it from the same synced folder. No creator server is involved —
// these are plain reads/writes to a user-chosen path.
use serde::Serialize;
use std::path::Path;

const SYNC_FILE: &str = "jobwell-sync.jobwell";

fn sync_path(folder: &str) -> std::path::PathBuf {
    Path::new(folder).join(SYNC_FILE)
}

#[derive(Serialize)]
pub struct SyncFileInfo {
    pub exists: bool,
    // Last-modified as epoch millis (0 when absent), for a quick change check.
    pub modified_ms: u64,
}

// Write the (already-encrypted or plain JSON) contents to the sync file.
pub fn write(folder: &str, contents: &str) -> Result<(), String> {
    if folder.trim().is_empty() {
        return Err("No sync folder set.".into());
    }
    let dir = Path::new(folder);
    if !dir.is_dir() {
        return Err(format!("Sync folder doesn't exist: {}", folder));
    }
    std::fs::write(sync_path(folder), contents).map_err(|e| e.to_string())
}

// Read the sync file's contents, or None if it doesn't exist.
pub fn read(folder: &str) -> Result<Option<String>, String> {
    let p = sync_path(folder);
    if !p.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&p).map(Some).map_err(|e| e.to_string())
}

pub fn info(folder: &str) -> SyncFileInfo {
    let p = sync_path(folder);
    match std::fs::metadata(&p) {
        Ok(m) => {
            let modified_ms = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            SyncFileInfo { exists: true, modified_ms }
        }
        Err(_) => SyncFileInfo { exists: false, modified_ms: 0 },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_info_read_roundtrip() {
        let dir = std::env::temp_dir().join(format!("jobwell-sync-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folder = dir.to_str().unwrap();

        // Absent before writing.
        assert!(!info(folder).exists);
        assert!(read(folder).unwrap().is_none());

        write(folder, "{\"exportedAt\":\"2026-01-01\"}").unwrap();
        assert!(info(folder).exists);
        assert_eq!(read(folder).unwrap().unwrap(), "{\"exportedAt\":\"2026-01-01\"}");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_rejects_missing_folder() {
        assert!(write("/no/such/folder/xyz123", "data").is_err());
        assert!(write("", "data").is_err());
    }
}
