// JobWell Tauri application entry point.
//
// Phase 1: native SQLite storage. The DB connection lives in Tauri-managed
// state behind a Mutex; storage commands expose the same surface the TS
// `Storage` interface expects. HTTP fetching, AI, and sync arrive in later
// phases as more commands.
mod ai;
mod commands;
mod crypto_backup;
mod db;
mod http;
mod resume;
mod storage;
mod sync;

use std::sync::Mutex;
use tauri::Manager;

// App-wide state: the single SQLite connection, guarded by a Mutex (SQLite is
// fine single-connection for a local, single-user app).
pub struct AppState {
    pub db: Mutex<rusqlite::Connection>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Store the DB under the OS app-data dir (e.g. %APPDATA%/com.jobwell.app).
            let dir = app
                .path()
                .app_data_dir()
                .expect("no app data dir");
            std::fs::create_dir_all(&dir).ok();
            let db_path = dir.join("jobwell.db");
            let conn = db::open(&db_path).expect("failed to open database");
            app.manage(AppState { db: Mutex::new(conn) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::http_get,
            commands::get_profile,
            commands::save_profile,
            commands::list_jobs,
            commands::upsert_jobs,
            commands::delete_jobs,
            commands::list_applications,
            commands::set_application_status,
            commands::set_reminder,
            commands::delete_application,
            commands::list_status_history,
            commands::list_saved_searches,
            commands::create_saved_search,
            commands::delete_saved_search,
            commands::update_saved_search_seen,
            commands::get_resume,
            commands::list_resumes,
            commands::save_resume,
            commands::delete_resume,
            commands::combined_resume_text,
            commands::get_ai_config,
            commands::save_ai_config,
            commands::list_job_sources,
            commands::add_job_source,
            commands::delete_job_source,
            commands::get_fx_rates,
            commands::save_fx_rates,
            commands::list_contacts,
            commands::add_contacts,
            commands::replace_contacts,
            commands::delete_contact,
            commands::clear_contacts,
            commands::wipe_all,
            commands::ai_has_key,
            commands::ai_store_key,
            commands::ai_clear_key,
            commands::ai_chat,
            commands::backup_encrypt,
            commands::backup_decrypt,
            commands::backup_is_encrypted,
            commands::get_setting,
            commands::set_setting,
            commands::sync_write,
            commands::sync_read,
            commands::sync_info,
            commands::sync_has_passphrase,
            commands::sync_store_passphrase,
            commands::sync_get_passphrase,
            commands::sync_clear_passphrase,
            commands::extract_resume_text,
        ])
        .run(tauri::generate_context!())
        .expect("error while running JobWell");
}
