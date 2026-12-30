// Storage operations over SQLite, returning/accepting serde_json::Value shaped
// exactly like the TypeScript domain types (Profile, Job, Application, etc.),
// so the frontend's existing Storage contract is unchanged. JSON columns
// (skills, industries, filter, rates, …) are (de)serialized here, mirroring the
// previous sql.js implementation.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

type R<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn now_iso() -> String {
    // RFC3339/ISO-8601 UTC with millis, matching JS new Date().toISOString().
    use std::time::{SystemTime, UNIX_EPOCH};
    let dur = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = dur.as_secs();
    let millis = dur.subsec_millis();
    // Convert epoch seconds to a civil UTC timestamp.
    let days = secs / 86400;
    let rem = secs % 86400;
    let (h, mi, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let (y, mo, d) = civil_from_days(days as i64);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y, mo, d, h, mi, s, millis
    )
}

// Howard Hinnant's days->civil algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

// Parse a JSON-array text column into a Value array; tolerate blanks.
fn parse_json_array(s: &str) -> Value {
    if s.trim().is_empty() {
        return json!([]);
    }
    serde_json::from_str(s).unwrap_or_else(|_| json!([]))
}

fn as_str(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn as_i64(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}

// jobFunction migrated from a single TEXT string to a JSON string[]. Tolerate
// both: a legacy plain value like "Engineer" -> ["Engineer"]; a JSON array
// parses straight through.
fn parse_job_function(raw: &str) -> Value {
    let s = raw.trim();
    if s.is_empty() {
        return json!([]);
    }
    if s.starts_with('[') {
        if let Ok(v) = serde_json::from_str::<Value>(s) {
            if v.is_array() {
                return v;
            }
        }
    }
    json!([s])
}

// ---- Profile ----------------------------------------------------------

pub fn get_profile(conn: &Connection) -> R<Value> {
    let row = conn
        .query_row("SELECT * FROM profile WHERE id = 1", [], |r| {
            Ok(json!({
                "id": 1,
                "jobFunction": parse_job_function(&r.get::<_, String>("jobFunction")?),
                "level": r.get::<_, String>("level")?,
                "location": r.get::<_, String>("location")?,
                "skills": parse_json_array(&r.get::<_, String>("skills")?),
                "industries": parse_json_array(&r.get::<_, String>("industries")?),
                "yearsExperience": r.get::<_, i64>("yearsExperience")?,
                "baseCountry": r.get::<_, String>("baseCountry").unwrap_or_default(),
                "workAuthorizations": parse_json_array(&r.get::<_, String>("workAuthorizations").unwrap_or_default()),
                "supplementaryFacts": parse_json_array(&r.get::<_, String>("supplementaryFacts").unwrap_or_default()),
                "fullName": r.get::<_, String>("fullName").unwrap_or_default(),
                "linkedinUrl": r.get::<_, String>("linkedinUrl").unwrap_or_default(),
                "education": parse_json_array(&r.get::<_, String>("education").unwrap_or_default()),
                "workExperience": parse_json_array(&r.get::<_, String>("workExperience").unwrap_or_default()),
            }))
        })
        .optional()
        .map_err(err)?;
    Ok(row.unwrap_or(Value::Null))
}

pub fn save_profile(conn: &Connection, p: &Value) -> R<Value> {
    let job_function = serde_json::to_string(p.get("jobFunction").unwrap_or(&json!([]))).map_err(err)?;
    let skills = serde_json::to_string(p.get("skills").unwrap_or(&json!([]))).map_err(err)?;
    let industries = serde_json::to_string(p.get("industries").unwrap_or(&json!([]))).map_err(err)?;
    let work_auth = serde_json::to_string(p.get("workAuthorizations").unwrap_or(&json!([]))).map_err(err)?;
    let supp = serde_json::to_string(p.get("supplementaryFacts").unwrap_or(&json!([]))).map_err(err)?;
    let education = serde_json::to_string(p.get("education").unwrap_or(&json!([]))).map_err(err)?;
    let work_exp = serde_json::to_string(p.get("workExperience").unwrap_or(&json!([]))).map_err(err)?;
    conn.execute(
        "INSERT INTO profile (id, jobFunction, level, location, skills, industries, yearsExperience, baseCountry, workAuthorizations, supplementaryFacts, fullName, linkedinUrl, education, workExperience)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
           jobFunction=?1, level=?2, location=?3, skills=?4, industries=?5,
           yearsExperience=?6, baseCountry=?7, workAuthorizations=?8, supplementaryFacts=?9,
           fullName=?10, linkedinUrl=?11, education=?12, workExperience=?13",
        params![
            job_function,
            as_str(p, "level"),
            as_str(p, "location"),
            skills,
            industries,
            as_i64(p, "yearsExperience"),
            as_str(p, "baseCountry"),
            work_auth,
            supp,
            as_str(p, "fullName"),
            as_str(p, "linkedinUrl"),
            education,
            work_exp,
        ],
    )
    .map_err(err)?;
    get_profile(conn)
}

// ---- Jobs -------------------------------------------------------------

fn row_to_job(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>("id")?,
        "provider": r.get::<_, String>("provider")?,
        "board": r.get::<_, String>("board")?,
        "company": r.get::<_, String>("company")?,
        "title": r.get::<_, String>("title")?,
        "location": r.get::<_, String>("location")?,
        "workModel": r.get::<_, String>("workModel")?,
        "url": r.get::<_, String>("url")?,
        "postedAt": r.get::<_, Option<String>>("postedAt")?,
        "description": r.get::<_, String>("description")?,
        "fetchedAt": r.get::<_, String>("fetchedAt")?,
    }))
}

pub fn list_jobs(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM jobs ORDER BY fetchedAt DESC")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_job(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

pub fn upsert_jobs(conn: &Connection, jobs: &Value) -> R<i64> {
    let arr = jobs.as_array().cloned().unwrap_or_default();
    let mut added = 0i64;
    for j in &arr {
        let id = as_str(j, "id");
        let exists: bool = conn
            .query_row("SELECT 1 FROM jobs WHERE id = ?1", params![id], |_| Ok(true))
            .optional()
            .map_err(err)?
            .unwrap_or(false);
        conn.execute(
            "INSERT INTO jobs (id, provider, board, company, title, location, workModel, url, postedAt, description, fetchedAt)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(id) DO NOTHING",
            params![
                id,
                as_str(j, "provider"),
                as_str(j, "board"),
                as_str(j, "company"),
                as_str(j, "title"),
                as_str(j, "location"),
                as_str(j, "workModel"),
                as_str(j, "url"),
                j.get("postedAt").and_then(|x| x.as_str()),
                as_str(j, "description"),
                as_str(j, "fetchedAt"),
            ],
        )
        .map_err(err)?;
        if !exists {
            added += 1;
        }
    }
    Ok(added)
}

pub fn delete_jobs(conn: &Connection, ids: &Value) -> R<()> {
    if let Some(arr) = ids.as_array() {
        for id in arr {
            if let Some(s) = id.as_str() {
                conn.execute("DELETE FROM jobs WHERE id = ?1", params![s])
                    .map_err(err)?;
            }
        }
    }
    Ok(())
}

// ---- Applications + status history ------------------------------------

fn row_to_app(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "jobId": r.get::<_, String>("jobId")?,
        "status": r.get::<_, String>("status")?,
        "notes": r.get::<_, String>("notes")?,
        "updatedAt": r.get::<_, String>("updatedAt")?,
        "reminderAt": r.get::<_, Option<String>>("reminderAt")?,
    }))
}

pub fn list_applications(conn: &Connection) -> R<Value> {
    let mut stmt = conn.prepare("SELECT * FROM applications").map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_app(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

pub fn set_application_status(
    conn: &Connection,
    job_id: &str,
    status: &str,
    notes: &str,
) -> R<Value> {
    let updated_at = now_iso();
    // Log a transition only when the status actually changes (or first track).
    let prev: Option<String> = conn
        .query_row(
            "SELECT status FROM applications WHERE jobId = ?1",
            params![job_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let status_changed = prev.as_deref() != Some(status);
    conn.execute(
        "INSERT INTO applications (jobId, status, notes, updatedAt)
         VALUES (?1,?2,?3,?4)
         ON CONFLICT(jobId) DO UPDATE SET status=?2, notes=?3, updatedAt=?4",
        params![job_id, status, notes, updated_at],
    )
    .map_err(err)?;
    if status_changed {
        conn.execute(
            "INSERT INTO status_history (jobId, status, changedAt) VALUES (?1,?2,?3)",
            params![job_id, status, updated_at],
        )
        .map_err(err)?;
    }
    conn.query_row(
        "SELECT * FROM applications WHERE jobId = ?1",
        params![job_id],
        |r| row_to_app(r),
    )
    .map_err(err)
}

pub fn set_reminder(conn: &Connection, job_id: &str, reminder_at: Option<&str>) -> R<Value> {
    conn.execute(
        "UPDATE applications SET reminderAt = ?1 WHERE jobId = ?2",
        params![reminder_at, job_id],
    )
    .map_err(err)?;
    conn.query_row(
        "SELECT * FROM applications WHERE jobId = ?1",
        params![job_id],
        |r| row_to_app(r),
    )
    .map_err(err)
}

pub fn delete_application(conn: &Connection, job_id: &str) -> R<()> {
    conn.execute("DELETE FROM applications WHERE jobId = ?1", params![job_id])
        .map_err(err)?;
    conn.execute("DELETE FROM status_history WHERE jobId = ?1", params![job_id])
        .map_err(err)?;
    Ok(())
}

pub fn list_status_history(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT jobId, status, changedAt FROM status_history ORDER BY changedAt, id")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "jobId": r.get::<_, String>("jobId")?,
                "status": r.get::<_, String>("status")?,
                "changedAt": r.get::<_, String>("changedAt")?,
            }))
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

// ---- Saved searches ---------------------------------------------------

fn row_to_saved_search(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "name": r.get::<_, String>("name")?,
        "filter": serde_json::from_str::<Value>(&r.get::<_, String>("filter")?).unwrap_or(json!({})),
        "alert": r.get::<_, i64>("alert")? == 1,
        "createdAt": r.get::<_, String>("createdAt")?,
        "lastSeenJobIds": parse_json_array(&r.get::<_, String>("lastSeenJobIds")?),
    }))
}

pub fn list_saved_searches(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM saved_searches ORDER BY createdAt DESC")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_saved_search(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

pub fn create_saved_search(conn: &Connection, name: &str, filter: &Value, alert: bool) -> R<Value> {
    let created_at = now_iso();
    let filter_str = serde_json::to_string(filter).map_err(err)?;
    conn.execute(
        "INSERT INTO saved_searches (name, filter, alert, createdAt, lastSeenJobIds)
         VALUES (?1,?2,?3,?4,'[]')",
        params![name, filter_str, if alert { 1 } else { 0 }, created_at],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    Ok(json!({
        "id": id,
        "name": name,
        "filter": filter,
        "alert": alert,
        "createdAt": created_at,
        "lastSeenJobIds": [],
    }))
}

pub fn delete_saved_search(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM saved_searches WHERE id = ?1", params![id])
        .map_err(err)?;
    Ok(())
}

pub fn update_saved_search_seen(conn: &Connection, id: i64, job_ids: &Value) -> R<()> {
    let ids = serde_json::to_string(job_ids).map_err(err)?;
    conn.execute(
        "UPDATE saved_searches SET lastSeenJobIds = ?1 WHERE id = ?2",
        params![ids, id],
    )
    .map_err(err)?;
    Ok(())
}

// ---- Resumes (multiple; text pooled into one profile picture) ---------

fn row_to_resume(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "fileName": r.get::<_, String>("fileName")?,
        "text": r.get::<_, String>("text")?,
        "importedAt": r.get::<_, String>("importedAt")?,
    }))
}

pub fn list_resumes(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM resumes ORDER BY importedAt DESC, id DESC")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_resume(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

// Back-compat: the single "resume" the rest of the app reads is now the most
// recently imported one. Returns null when none exist.
pub fn get_resume(conn: &Connection) -> R<Value> {
    let row = conn
        .query_row(
            "SELECT * FROM resumes ORDER BY importedAt DESC, id DESC LIMIT 1",
            [],
            |r| row_to_resume(r),
        )
        .optional()
        .map_err(err)?;
    Ok(row.unwrap_or(Value::Null))
}

// Add a resume to the library. Returns the created row.
pub fn add_resume(conn: &Connection, file_name: &str, text: &str) -> R<Value> {
    let imported_at = now_iso();
    conn.execute(
        "INSERT INTO resumes (fileName, text, importedAt) VALUES (?1, ?2, ?3)",
        params![file_name, text, imported_at],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    Ok(json!({ "id": id, "fileName": file_name, "text": text, "importedAt": imported_at }))
}

pub fn delete_resume(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM resumes WHERE id = ?1", params![id])
        .map_err(err)?;
    Ok(())
}

// The combined text of ALL resumes, separated by blank lines. This is the
// "collated profile" the truth gate / cover letters / matching read from.
pub fn combined_resume_text(conn: &Connection) -> R<String> {
    let mut stmt = conn
        .prepare("SELECT text FROM resumes ORDER BY importedAt, id")
        .map_err(err)?;
    let texts = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(texts.join("\n\n"))
}

// ---- AI config --------------------------------------------------------

pub fn get_ai_config(conn: &Connection) -> R<Value> {
    let row = conn
        .query_row("SELECT * FROM ai_config WHERE id = 1", [], |r| {
            Ok(json!({
                "provider": r.get::<_, String>("provider")?,
                "model": r.get::<_, Option<String>>("model")?,
                "baseUrl": r.get::<_, Option<String>>("baseUrl")?,
            }))
        })
        .optional()
        .map_err(err)?;
    Ok(row.unwrap_or(json!({ "provider": "none", "model": null, "baseUrl": null })))
}

pub fn save_ai_config(
    conn: &Connection,
    provider: &str,
    model: Option<&str>,
    base_url: Option<&str>,
) -> R<()> {
    conn.execute(
        "INSERT INTO ai_config (id, provider, model, baseUrl) VALUES (1, ?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET provider=?1, model=?2, baseUrl=?3",
        params![provider, model, base_url],
    )
    .map_err(err)?;
    Ok(())
}

// ---- Job sources ------------------------------------------------------

fn row_to_source(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let custom: Option<String> = r.get("custom")?;
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "provider": r.get::<_, String>("provider")?,
        "board": r.get::<_, String>("board")?,
        "label": r.get::<_, Option<String>>("label")?,
        "enabled": r.get::<_, i64>("enabled")? == 1,
        "custom": custom.and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(Value::Null),
    }))
}

pub fn list_job_sources(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM job_sources ORDER BY id")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_source(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

pub fn add_job_source(conn: &Connection, s: &Value) -> R<Value> {
    let custom = s.get("custom").filter(|c| !c.is_null());
    let custom_str = custom.map(|c| serde_json::to_string(c).unwrap_or_default());
    let provider = as_str(s, "provider");
    let board = as_str(s, "board");
    conn.execute(
        "INSERT INTO job_sources (provider, board, label, enabled, custom)
         VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(provider, board) DO UPDATE SET label=?3, enabled=?4, custom=?5",
        params![
            provider,
            board,
            s.get("label").and_then(|x| x.as_str()),
            if s.get("enabled").and_then(|x| x.as_bool()).unwrap_or(true) { 1 } else { 0 },
            custom_str,
        ],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM job_sources WHERE provider = ?1 AND board = ?2",
            params![provider, board],
            |r| r.get(0),
        )
        .map_err(err)?;
    let mut out = s.clone();
    out["id"] = json!(id);
    if out.get("custom").is_none() {
        out["custom"] = Value::Null;
    }
    Ok(out)
}

pub fn delete_job_source(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM job_sources WHERE id = ?1", params![id])
        .map_err(err)?;
    Ok(())
}

// ---- FX rates ---------------------------------------------------------

pub fn get_fx_rates(conn: &Connection) -> R<Value> {
    let row = conn
        .query_row("SELECT * FROM fx_rates WHERE id = 1", [], |r| {
            Ok(json!({
                "base": "USD",
                "rates": serde_json::from_str::<Value>(&r.get::<_, String>("rates")?).unwrap_or(json!({})),
                "fetchedAt": r.get::<_, String>("fetchedAt")?,
                "date": r.get::<_, Option<String>>("date")?,
            }))
        })
        .optional()
        .map_err(err)?;
    Ok(row.unwrap_or(Value::Null))
}

pub fn save_fx_rates(conn: &Connection, fx: &Value) -> R<()> {
    let rates = serde_json::to_string(fx.get("rates").unwrap_or(&json!({}))).map_err(err)?;
    conn.execute(
        "INSERT INTO fx_rates (id, base, rates, fetchedAt, date) VALUES (1, ?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET base=?1, rates=?2, fetchedAt=?3, date=?4",
        params![
            as_str(fx, "base"),
            rates,
            as_str(fx, "fetchedAt"),
            fx.get("date").and_then(|x| x.as_str()),
        ],
    )
    .map_err(err)?;
    Ok(())
}

// ---- Contacts ---------------------------------------------------------

fn dedupe_key_for(c: &Value) -> String {
    let url = as_str(c, "profileUrl").trim().to_lowercase();
    let url = url.trim_end_matches('/').to_string();
    if !url.is_empty() {
        return format!("url:{}", url);
    }
    format!(
        "nc:{} {}@{}",
        as_str(c, "firstName").trim().to_lowercase(),
        as_str(c, "lastName").trim().to_lowercase(),
        as_str(c, "company").trim().to_lowercase()
    )
}

fn row_to_contact(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>("id")?,
        "firstName": r.get::<_, String>("firstName")?,
        "lastName": r.get::<_, String>("lastName")?,
        "company": r.get::<_, String>("company")?,
        "position": r.get::<_, String>("position")?,
        "profileUrl": r.get::<_, String>("profileUrl")?,
        "email": r.get::<_, String>("email")?,
        "connectedOn": r.get::<_, String>("connectedOn")?,
        "importedAt": r.get::<_, String>("importedAt")?,
    }))
}

pub fn list_contacts(conn: &Connection) -> R<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM contacts ORDER BY connectedOn DESC, lastName, firstName")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| row_to_contact(r))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(Value::Array(rows))
}

pub fn add_contacts(conn: &Connection, contacts: &Value) -> R<i64> {
    let arr = contacts.as_array().cloned().unwrap_or_default();
    let imported_at = now_iso();
    let mut added = 0i64;
    for c in &arr {
        let key = dedupe_key_for(c);
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM contacts WHERE dedupeKey = ?1",
                params![key],
                |_| Ok(true),
            )
            .optional()
            .map_err(err)?
            .unwrap_or(false);
        conn.execute(
            "INSERT INTO contacts (firstName, lastName, company, position, profileUrl, email, connectedOn, importedAt, dedupeKey)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(dedupeKey) DO UPDATE SET
               firstName=?1, lastName=?2, company=?3, position=?4, profileUrl=?5, email=?6, connectedOn=?7",
            params![
                as_str(c, "firstName"),
                as_str(c, "lastName"),
                as_str(c, "company"),
                as_str(c, "position"),
                as_str(c, "profileUrl"),
                as_str(c, "email"),
                as_str(c, "connectedOn"),
                imported_at,
                key,
            ],
        )
        .map_err(err)?;
        if !exists {
            added += 1;
        }
    }
    Ok(added)
}

pub fn replace_contacts(conn: &Connection, contacts: &Value) -> R<i64> {
    conn.execute("DELETE FROM contacts", []).map_err(err)?;
    add_contacts(conn, contacts)
}

pub fn delete_contact(conn: &Connection, id: i64) -> R<()> {
    conn.execute("DELETE FROM contacts WHERE id = ?1", params![id])
        .map_err(err)?;
    Ok(())
}

pub fn clear_contacts(conn: &Connection) -> R<()> {
    conn.execute("DELETE FROM contacts", []).map_err(err)?;
    Ok(())
}

// ---- Whole-DB wipe (for delete-all / import replace) ------------------

pub fn wipe_all(conn: &Connection) -> R<()> {
    for t in [
        "profile",
        "jobs",
        "applications",
        "status_history",
        "saved_searches",
        "resumes",
        "resume",
        "ai_config",
        "job_sources",
        "contacts",
    ] {
        conn.execute(&format!("DELETE FROM {}", t), []).map_err(err)?;
    }
    Ok(())
}

// ---- App settings (key/value) -----------------------------------------

pub fn get_setting(conn: &Connection, key: &str) -> R<Value> {
    let v: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    Ok(match v {
        Some(s) => Value::String(s),
        None => Value::Null,
    })
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> R<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = ?2",
        params![key, value],
    )
    .map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn profile_roundtrip_and_jobfunction_migration() {
        let c = db::open_in_memory().unwrap();
        assert!(get_profile(&c).unwrap().is_null());

        let p = json!({
            "jobFunction": ["Engineer", "Backend Engineer"],
            "level": "senior",
            "location": "Remote",
            "skills": ["typescript"],
            "industries": ["fintech"],
            "yearsExperience": 6,
            "baseCountry": "nigeria",
            "workAuthorizations": [],
            "supplementaryFacts": ["Led a migration."]
        });
        let saved = save_profile(&c, &p).unwrap();
        assert_eq!(saved["jobFunction"], json!(["Engineer", "Backend Engineer"]));
        assert_eq!(saved["baseCountry"], "nigeria");
        assert_eq!(saved["supplementaryFacts"], json!(["Led a migration."]));

        // Legacy single-string jobFunction migrates to a one-element array.
        c.execute("UPDATE profile SET jobFunction = 'Data Analyst' WHERE id = 1", [])
            .unwrap();
        assert_eq!(get_profile(&c).unwrap()["jobFunction"], json!(["Data Analyst"]));
    }

    fn job(id: &str) -> Value {
        json!({
            "id": id, "provider": "greenhouse", "board": "acme", "company": "Acme",
            "title": "Engineer", "location": "Remote", "workModel": "remote",
            "url": "https://x", "postedAt": null, "description": "ts react",
            "fetchedAt": "2026-01-01T00:00:00.000Z"
        })
    }

    #[test]
    fn upsert_jobs_dedupes_by_id() {
        let c = db::open_in_memory().unwrap();
        assert_eq!(upsert_jobs(&c, &json!([job("a"), job("b")])).unwrap(), 2);
        assert_eq!(upsert_jobs(&c, &json!([job("a"), job("c")])).unwrap(), 1);
        assert_eq!(list_jobs(&c).unwrap().as_array().unwrap().len(), 3);
    }

    #[test]
    fn status_history_logs_changes_not_notes_edits() {
        let c = db::open_in_memory().unwrap();
        upsert_jobs(&c, &json!([job("a")])).unwrap();
        set_application_status(&c, "a", "Applied", "").unwrap();
        set_application_status(&c, "a", "Applied", "note only").unwrap(); // no log
        set_application_status(&c, "a", "Interviewing", "").unwrap();
        set_application_status(&c, "a", "Offer", "").unwrap();
        let hist = list_status_history(&c).unwrap();
        let statuses: Vec<&str> = hist
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h["status"].as_str().unwrap())
            .collect();
        assert_eq!(statuses, vec!["Applied", "Interviewing", "Offer"]);

        delete_application(&c, "a").unwrap();
        assert_eq!(list_status_history(&c).unwrap().as_array().unwrap().len(), 0);
    }

    #[test]
    fn contacts_dedupe_by_url_and_clear() {
        let c = db::open_in_memory().unwrap();
        let stored = replace_contacts(
            &c,
            &json!([
                {"firstName":"Ada","lastName":"Lovelace","company":"Acme","position":"Eng","profileUrl":"https://linkedin.com/in/ada","email":"","connectedOn":"2023-01-15"}
            ]),
        )
        .unwrap();
        assert_eq!(stored, 1);
        // Re-adding same URL (trailing slash) updates, not duplicates.
        let added = add_contacts(
            &c,
            &json!([
                {"firstName":"Ada","lastName":"Lovelace","company":"Acme","position":"Lead Eng","profileUrl":"https://linkedin.com/in/ada/","email":"","connectedOn":"2023-01-15"}
            ]),
        )
        .unwrap();
        assert_eq!(added, 0);
        let all = list_contacts(&c).unwrap();
        assert_eq!(all.as_array().unwrap().len(), 1);
        assert_eq!(all[0]["position"], "Lead Eng");
    }

    #[test]
    fn saved_search_roundtrip() {
        let c = db::open_in_memory().unwrap();
        let s = create_saved_search(&c, "Remote TS", &json!({"text":"typescript"}), true).unwrap();
        assert_eq!(s["name"], "Remote TS");
        assert_eq!(s["alert"], true);
        let list = list_saved_searches(&c).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["filter"]["text"], "typescript");
    }

    #[test]
    fn structured_profile_roundtrip() {
        let c = db::open_in_memory().unwrap();
        let p = json!({
            "jobFunction": ["Security Engineer"],
            "level": "mid", "location": "Lagos", "skills": ["sql"],
            "industries": [], "yearsExperience": 4, "baseCountry": "nigeria",
            "workAuthorizations": [], "supplementaryFacts": [],
            "fullName": "Munachi U.",
            "linkedinUrl": "https://www.linkedin.com/in/muna",
            "education": [{"school":"Ahmadu Bello University","degree":"B.Sc. CS","startDate":"2019","endDate":""}],
            "workExperience": [{"company":"Parkway","title":"IT Support Specialist","startDate":"2022-10","endDate":"2024-07","description":"Supported staff."}]
        });
        let saved = save_profile(&c, &p).unwrap();
        assert_eq!(saved["fullName"], "Munachi U.");
        assert_eq!(saved["linkedinUrl"], "https://www.linkedin.com/in/muna");
        assert_eq!(saved["education"][0]["school"], "Ahmadu Bello University");
        assert_eq!(saved["workExperience"][0]["title"], "IT Support Specialist");

        // Re-read is identical.
        let got = get_profile(&c).unwrap();
        assert_eq!(got["education"].as_array().unwrap().len(), 1);
        assert_eq!(got["workExperience"][0]["company"], "Parkway");
    }

    #[test]
    fn multiple_resumes_pool_and_delete() {
        let c = db::open_in_memory().unwrap();
        assert!(get_resume(&c).unwrap().is_null());
        assert_eq!(combined_resume_text(&c).unwrap(), "");

        let a = add_resume(&c, "backend.pdf", "Built Rust services.").unwrap();
        add_resume(&c, "security.pdf", "SOC analyst at Acme.").unwrap();

        // Both present; combined text pools them.
        assert_eq!(list_resumes(&c).unwrap().as_array().unwrap().len(), 2);
        let combined = combined_resume_text(&c).unwrap();
        assert!(combined.contains("Built Rust services."));
        assert!(combined.contains("SOC analyst at Acme."));

        // Back-compat get_resume returns the most recent (security.pdf).
        assert_eq!(get_resume(&c).unwrap()["fileName"], "security.pdf");

        // Delete one; combined reflects it.
        delete_resume(&c, a["id"].as_i64().unwrap()).unwrap();
        let after = combined_resume_text(&c).unwrap();
        assert!(!after.contains("Built Rust services."));
        assert!(after.contains("SOC analyst at Acme."));
    }
}
