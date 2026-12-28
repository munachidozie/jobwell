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
          supplementaryFacts TEXT NOT NULL DEFAULT '[]'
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
    Ok(())
}
