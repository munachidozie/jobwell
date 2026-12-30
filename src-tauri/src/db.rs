// SQLite setup: open the database under the app's data directory, create the
// schema, and run additive migrations. Mirrors the previous sql.js schema
// exactly so existing concepts (JSON columns, single-row profile/resume/config)
// carry over unchanged.
use rusqlite::Connection;
use std::path::Path;

pub fn open(db_path: &Path) -> rusqlite::Result<Connection> {
    if let Some(dir) = db_path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let conn = Connection::open(db_path)?;
    conn.pragma_update(None, "journal_mode", "WAL").ok();
    conn.pragma_update(None, "foreign_keys", "ON").ok();
    migrate(&conn)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS profile (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          jobFunction TEXT NOT NULL,
          level TEXT NOT NULL,
          location TEXT NOT NULL,
          skills TEXT NOT NULL,
          industries TEXT NOT NULL,
          yearsExperience INTEGER NOT NULL,
          baseCountry TEXT NOT NULL DEFAULT '',
          workAuthorizations TEXT NOT NULL DEFAULT '[]',
          supplementaryFacts TEXT NOT NULL DEFAULT '[]',
          fullName TEXT NOT NULL DEFAULT '',
          linkedinUrl TEXT NOT NULL DEFAULT '',
          education TEXT NOT NULL DEFAULT '[]',
          workExperience TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          board TEXT NOT NULL,
          company TEXT NOT NULL,
          title TEXT NOT NULL,
          location TEXT NOT NULL,
          workModel TEXT NOT NULL,
          url TEXT NOT NULL,
          postedAt TEXT,
          description TEXT NOT NULL,
          fetchedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS applications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jobId TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          updatedAt TEXT NOT NULL,
          reminderAt TEXT
        );

        CREATE TABLE IF NOT EXISTS saved_searches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          filter TEXT NOT NULL,
          alert INTEGER NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL,
          lastSeenJobIds TEXT NOT NULL DEFAULT '[]'
        );

        -- Multiple resumes: their text is pooled to form a richer picture of
        -- the user (truth gate, cover letters, matching, assistant all read the
        -- combined text). The legacy single-row table (id=1) is migrated into
        -- this one on first run.
        CREATE TABLE IF NOT EXISTS resumes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fileName TEXT NOT NULL,
          text TEXT NOT NULL,
          importedAt TEXT NOT NULL
        );

        -- Kept for migration only (old single-row resume). New code uses
        -- `resumes`. Safe to leave in place; migrate() copies it over once.
        CREATE TABLE IF NOT EXISTS resume (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          fileName TEXT NOT NULL,
          text TEXT NOT NULL,
          importedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          provider TEXT NOT NULL DEFAULT 'none',
          model TEXT,
          baseUrl TEXT
        );

        CREATE TABLE IF NOT EXISTS job_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          provider TEXT NOT NULL,
          board TEXT NOT NULL,
          label TEXT,
          enabled INTEGER NOT NULL DEFAULT 1,
          custom TEXT,
          UNIQUE(provider, board)
        );

        CREATE TABLE IF NOT EXISTS fx_rates (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          base TEXT NOT NULL,
          rates TEXT NOT NULL,
          fetchedAt TEXT NOT NULL,
          date TEXT
        );

        CREATE TABLE IF NOT EXISTS status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jobId TEXT NOT NULL,
          status TEXT NOT NULL,
          changedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS contacts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          firstName TEXT NOT NULL DEFAULT '',
          lastName TEXT NOT NULL DEFAULT '',
          company TEXT NOT NULL DEFAULT '',
          position TEXT NOT NULL DEFAULT '',
          profileUrl TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          connectedOn TEXT NOT NULL DEFAULT '',
          importedAt TEXT NOT NULL,
          dedupeKey TEXT NOT NULL UNIQUE
        );

        -- Small key/value table for app settings (e.g. the cloud sync folder
        -- path and the last-synced timestamp). Kept separate from user data.
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        "#,
    )?;

    // One-time migration: fold a legacy single resume into the new multi-row
    // table, then clear the old row so it isn't copied again.
    let legacy_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM resume", [], |r| r.get(0))
        .unwrap_or(0);
    let new_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM resumes", [], |r| r.get(0))
        .unwrap_or(0);
    if legacy_count > 0 && new_count == 0 {
        conn.execute(
            "INSERT INTO resumes (fileName, text, importedAt)
             SELECT fileName, text, importedAt FROM resume WHERE id = 1",
            [],
        )
        .ok();
        conn.execute("DELETE FROM resume", []).ok();
    }

    // Additive columns for the structured profile (older DBs created the
    // profile table before these existed).
    add_column_if_missing(conn, "profile", "fullName", "TEXT NOT NULL DEFAULT ''");
    add_column_if_missing(conn, "profile", "linkedinUrl", "TEXT NOT NULL DEFAULT ''");
    add_column_if_missing(conn, "profile", "education", "TEXT NOT NULL DEFAULT '[]'");
    add_column_if_missing(conn, "profile", "workExperience", "TEXT NOT NULL DEFAULT '[]'");

    Ok(())
}

// Add a column only if it doesn't already exist (SQLite has no IF NOT EXISTS
// for ADD COLUMN). Safe to call on every startup.
fn add_column_if_missing(conn: &Connection, table: &str, column: &str, decl: &str) {
    let exists: bool = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .and_then(|mut stmt| {
            let cols: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .filter_map(|c| c.ok())
                .collect();
            Ok(cols.iter().any(|c| c == column))
        })
        .unwrap_or(false);
    if !exists {
        let _ = conn.execute(
            &format!("ALTER TABLE {} ADD COLUMN {} {}", table, column, decl),
            [],
        );
    }
}
