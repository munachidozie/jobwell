// Tauri commands = the backend surface the frontend calls via invoke(). Phase 1
// covers storage; each takes/returns serde_json::Value matching the TS types.
// The DB connection lives in Tauri-managed state behind a Mutex.
use crate::storage;
use crate::AppState;
use serde_json::Value;
use tauri::State;

type R<T> = Result<T, String>;

// Lock the connection, yielding a MutexGuard bound to `$g`. Callers pass
// `&*$g` (deref to &Connection) to storage functions.
macro_rules! lock_conn {
    ($state:expr, $g:ident) => {
        let $g = $state
            .db
            .lock()
            .map_err(|_| "database lock poisoned".to_string())?;
    };
}

#[tauri::command]
pub fn ping() -> String {
    "pong".to_string()
}

// Guarded HTTP GET: the network layer for scrapers, FX, and job-by-link. Runs
// in a blocking thread so it doesn't stall the UI. The frontend applies
// robots/politeness before calling; this also hard-refuses never-contact hosts.
#[tauri::command]
pub async fn http_get(url: String) -> crate::http::HttpResponse {
    tauri::async_runtime::spawn_blocking(move || crate::http::get(&url))
        .await
        .unwrap_or_else(|e| crate::http::HttpResponse {
            ok: false,
            status: 0,
            body: String::new(),
            error: Some(format!("task join error: {}", e)),
        })
}

// ---- Profile ----
#[tauri::command]
pub fn get_profile(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::get_profile(&g)
}

#[tauri::command]
pub fn save_profile(state: State<AppState>, profile: Value) -> R<Value> {
    lock_conn!(state, g);
    storage::save_profile(&g, &profile)
}

// ---- Jobs ----
#[tauri::command]
pub fn list_jobs(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_jobs(&g)
}

#[tauri::command]
pub fn upsert_jobs(state: State<AppState>, jobs: Value) -> R<i64> {
    lock_conn!(state, g);
    storage::upsert_jobs(&g, &jobs)
}

#[tauri::command]
pub fn delete_jobs(state: State<AppState>, ids: Value) -> R<()> {
    lock_conn!(state, g);
    storage::delete_jobs(&g, &ids)
}

// ---- Applications ----
#[tauri::command]
pub fn list_applications(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_applications(&g)
}

#[tauri::command]
pub fn set_application_status(
    state: State<AppState>,
    job_id: String,
    status: String,
    notes: Option<String>,
) -> R<Value> {
    lock_conn!(state, g);
    storage::set_application_status(&g, &job_id, &status, notes.as_deref().unwrap_or(""))
}

#[tauri::command]
pub fn set_reminder(state: State<AppState>, job_id: String, reminder_at: Option<String>) -> R<Value> {
    lock_conn!(state, g);
    storage::set_reminder(&g, &job_id, reminder_at.as_deref())
}

#[tauri::command]
pub fn delete_application(state: State<AppState>, job_id: String) -> R<()> {
    lock_conn!(state, g);
    storage::delete_application(&g, &job_id)
}

#[tauri::command]
pub fn list_status_history(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_status_history(&g)
}

// ---- Saved searches ----
#[tauri::command]
pub fn list_saved_searches(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_saved_searches(&g)
}

#[tauri::command]
pub fn create_saved_search(
    state: State<AppState>,
    name: String,
    filter: Value,
    alert: bool,
) -> R<Value> {
    lock_conn!(state, g);
    storage::create_saved_search(&g, &name, &filter, alert)
}

#[tauri::command]
pub fn delete_saved_search(state: State<AppState>, id: i64) -> R<()> {
    lock_conn!(state, g);
    storage::delete_saved_search(&g, id)
}

#[tauri::command]
pub fn update_saved_search_seen(state: State<AppState>, id: i64, job_ids: Value) -> R<()> {
    lock_conn!(state, g);
    storage::update_saved_search_seen(&g, id, &job_ids)
}

// ---- Resumes (multiple) ----
#[tauri::command]
pub fn get_resume(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::get_resume(&g)
}

#[tauri::command]
pub fn list_resumes(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_resumes(&g)
}

// Adds a resume to the library (import flow + the import-all restore path).
#[tauri::command]
pub fn save_resume(state: State<AppState>, file_name: String, text: String) -> R<Value> {
    lock_conn!(state, g);
    storage::add_resume(&g, &file_name, &text)
}

#[tauri::command]
pub fn delete_resume(state: State<AppState>, id: i64) -> R<()> {
    lock_conn!(state, g);
    storage::delete_resume(&g, id)
}

#[tauri::command]
pub fn combined_resume_text(state: State<AppState>) -> R<String> {
    lock_conn!(state, g);
    storage::combined_resume_text(&g)
}

// ---- AI config ----
#[tauri::command]
pub fn get_ai_config(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::get_ai_config(&g)
}

#[tauri::command]
pub fn save_ai_config(
    state: State<AppState>,
    provider: String,
    model: Option<String>,
    base_url: Option<String>,
) -> R<()> {
    lock_conn!(state, g);
    storage::save_ai_config(&g, &provider, model.as_deref(), base_url.as_deref())
}

// ---- Job sources ----
#[tauri::command]
pub fn list_job_sources(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_job_sources(&g)
}

#[tauri::command]
pub fn add_job_source(state: State<AppState>, source: Value) -> R<Value> {
    lock_conn!(state, g);
    storage::add_job_source(&g, &source)
}

#[tauri::command]
pub fn delete_job_source(state: State<AppState>, id: i64) -> R<()> {
    lock_conn!(state, g);
    storage::delete_job_source(&g, id)
}

// ---- FX ----
#[tauri::command]
pub fn get_fx_rates(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::get_fx_rates(&g)
}

#[tauri::command]
pub fn save_fx_rates(state: State<AppState>, fx: Value) -> R<()> {
    lock_conn!(state, g);
    storage::save_fx_rates(&g, &fx)
}

// ---- Contacts ----
#[tauri::command]
pub fn list_contacts(state: State<AppState>) -> R<Value> {
    lock_conn!(state, g);
    storage::list_contacts(&g)
}

#[tauri::command]
pub fn add_contacts(state: State<AppState>, contacts: Value) -> R<i64> {
    lock_conn!(state, g);
    storage::add_contacts(&g, &contacts)
}

#[tauri::command]
pub fn replace_contacts(state: State<AppState>, contacts: Value) -> R<i64> {
    lock_conn!(state, g);
    storage::replace_contacts(&g, &contacts)
}

#[tauri::command]
pub fn delete_contact(state: State<AppState>, id: i64) -> R<()> {
    lock_conn!(state, g);
    storage::delete_contact(&g, id)
}

#[tauri::command]
pub fn clear_contacts(state: State<AppState>) -> R<()> {
    lock_conn!(state, g);
    storage::clear_contacts(&g)
}

// ---- Whole-DB wipe ----
#[tauri::command]
pub fn wipe_all(state: State<AppState>) -> R<()> {
    lock_conn!(state, g);
    storage::wipe_all(&g)
}

// ---- AI: secure key storage + chat ----
// Whether a key is stored (never reveals it).
#[tauri::command]
pub fn ai_has_key() -> bool {
    crate::ai::has_api_key()
}

#[tauri::command]
pub fn ai_store_key(key: String) -> R<()> {
    crate::ai::store_api_key(&key)
}

#[tauri::command]
pub fn ai_clear_key() -> R<()> {
    crate::ai::clear_api_key()
}

// Make a chat call. The key is read from the OS vault inside Rust and attached
// server-side; it never crosses into the webview. Runs off the UI thread.
#[tauri::command]
pub async fn ai_chat(
    provider: String,
    model: Option<String>,
    base_url: Option<String>,
    system: String,
    user: String,
) -> crate::ai::AiResult {
    tauri::async_runtime::spawn_blocking(move || {
        crate::ai::chat(&provider, model.as_deref(), base_url.as_deref(), &system, &user)
    })
    .await
    .unwrap_or_else(|e| crate::ai::AiResult {
        ok: false,
        text: format!("task join error: {}", e),
        used_provider: "none".to_string(),
    })
}

// ---- Encrypted backup crypto ----
// Encrypt a JSON string into an envelope (returned as JSON) for an encrypted
// .jobwell backup. The frontend writes it to the user-chosen file.
#[tauri::command]
pub fn backup_encrypt(data: String, passphrase: String) -> R<Value> {
    let env = crate::crypto_backup::encrypt(&data, &passphrase)?;
    serde_json::to_value(env).map_err(|e| e.to_string())
}

// Decrypt an envelope (parsed from a file) back to the original JSON string.
#[tauri::command]
pub fn backup_decrypt(envelope: Value, passphrase: String) -> R<String> {
    let env: crate::crypto_backup::EncryptedEnvelope =
        serde_json::from_value(envelope).map_err(|_| "Not a valid encrypted backup.".to_string())?;
    crate::crypto_backup::decrypt(&env, &passphrase)
}

// Whether a parsed JSON value looks like an encrypted JobWell envelope.
#[tauri::command]
pub fn backup_is_encrypted(value: Value) -> bool {
    crate::crypto_backup::is_encrypted_envelope(&value)
}

// ---- App settings (key/value: sync folder, last-synced marker, …) ----
#[tauri::command]
pub fn get_setting(state: State<AppState>, key: String) -> R<Value> {
    lock_conn!(state, g);
    storage::get_setting(&g, &key)
}

#[tauri::command]
pub fn set_setting(state: State<AppState>, key: String, value: String) -> R<()> {
    lock_conn!(state, g);
    storage::set_setting(&g, &key, &value)
}

// ---- Bring-your-own-cloud sync file I/O ----
#[tauri::command]
pub fn sync_write(folder: String, contents: String) -> R<()> {
    crate::sync::write(&folder, &contents)
}

#[tauri::command]
pub fn sync_read(folder: String) -> R<Option<String>> {
    crate::sync::read(&folder)
}

#[tauri::command]
pub fn sync_info(folder: String) -> crate::sync::SyncFileInfo {
    crate::sync::info(&folder)
}

// Sync passphrase, stored in the OS vault so sync can run without re-prompting
// each launch. Never returned to the webview; encryption/decryption happens in
// Rust via backup_encrypt/decrypt which read it is NOT — the frontend passes it
// explicitly, so we only persist/retrieve it here for convenience.
#[tauri::command]
pub fn sync_has_passphrase() -> bool {
    crate::ai::secret_exists("sync-passphrase")
}

#[tauri::command]
pub fn sync_store_passphrase(passphrase: String) -> R<()> {
    crate::ai::secret_store("sync-passphrase", &passphrase)
}

#[tauri::command]
pub fn sync_get_passphrase() -> Option<String> {
    crate::ai::secret_get("sync-passphrase")
}

#[tauri::command]
pub fn sync_clear_passphrase() -> R<()> {
    crate::ai::secret_delete("sync-passphrase")
}

// ---- Resume text extraction (PDF/DOCX/TXT) ----
// Runs off the UI thread; PDF parsing can be heavy for large files.
#[tauri::command]
pub async fn extract_resume_text(path: String) -> R<String> {
    tauri::async_runtime::spawn_blocking(move || crate::resume::extract_text(&path))
        .await
        .map_err(|e| format!("task join error: {}", e))?
}
