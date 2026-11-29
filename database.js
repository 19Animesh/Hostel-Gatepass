const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

// On Vercel the filesystem is read-only except /tmp (ephemeral between cold starts).
// Locally we keep the DB next to the project for persistence.
const IS_VERCEL = !!process.env.VERCEL;
const DB_PATH = IS_VERCEL
  ? '/tmp/gatepass.db'
  : path.join(__dirname, 'gatepass.db');

let _db = null;
let _ready = null;

/**
 * Wrapper around sql.js database that provides a synchronous-looking API
 * compatible with better-sqlite3 style: db.prepare(sql).run/get/all(params)
 */
class DatabaseWrapper {
  constructor(sqlDb) {
    this._db = sqlDb;
  }

  /**
   * Save the database to disk.
   */
  save() {
    const data = this._db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  }

  /**
   * Execute raw SQL (for DDL / multi-statement).
   */
  exec(sql) {
    this._db.exec(sql);
    this.save();
  }

  /**
   * Prepare a statement. Returns an object with run/get/all methods.
   */
  prepare(sql) {
    const db = this._db;
    const wrapper = this;

    return {
      /**
       * Run a statement (INSERT/UPDATE/DELETE).
       * Returns { changes, lastInsertRowid }.
       */
      run(...params) {
        const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
        db.run(sql, flatParams);
        const changes = db.getRowsModified();
        const lastRow = db.exec('SELECT last_insert_rowid() as id');
        const lastInsertRowid = lastRow.length > 0 ? lastRow[0].values[0][0] : 0;
        wrapper.save();
        return { changes, lastInsertRowid };
      },

      /**
       * Get a single row.
       */
      get(...params) {
        const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
        const stmt = db.prepare(sql);
        stmt.bind(flatParams);
        if (stmt.step()) {
          const cols = stmt.getColumnNames();
          const vals = stmt.get();
          stmt.free();
          const row = {};
          cols.forEach((c, i) => { row[c] = vals[i]; });
          return row;
        }
        stmt.free();
        return undefined;
      },

      /**
       * Get all rows.
       */
      all(...params) {
        const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
        const stmt = db.prepare(sql);
        stmt.bind(flatParams);
        const rows = [];
        while (stmt.step()) {
          const cols = stmt.getColumnNames();
          const vals = stmt.get();
          const row = {};
          cols.forEach((c, i) => { row[c] = vals[i]; });
          rows.push(row);
        }
        stmt.free();
        return rows;
      }
    };
  }

  /**
   * Run a function as a transaction.
   */
  transaction(fn) {
    return (...args) => {
      this._db.run('BEGIN TRANSACTION');
      try {
        const result = fn(...args);
        this._db.run('COMMIT');
        this.save();
        return result;
      } catch (err) {
        this._db.run('ROLLBACK');
        throw err;
      }
    };
  }

  pragma(cmd) {
    try {
      this._db.exec(`PRAGMA ${cmd}`);
    } catch (e) {
      // Some pragmas may not be supported in sql.js
    }
  }
}

/**
 * Initialize the database. Returns a promise that resolves to the wrapper.
 */
async function initDatabase() {
  if (_db) return _db;

  const SQL = await initSqlJs({
    // On Vercel (and other serverless envs) the WASM file must be explicitly located.
    // This resolves it from the bundled node_modules regardless of CWD.
    locateFile: file => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file)
  });

  let sqlDb;
  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    sqlDb = new SQL.Database(buffer);
  } else {
    sqlDb = new SQL.Database();
  }

  const wrapper = new DatabaseWrapper(sqlDb);

  // Enable foreign keys
  wrapper.pragma('foreign_keys = ON');

  // Create tables
  wrapper._db.exec(`
    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      roll_number TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      course TEXT NOT NULL,
      hostel TEXT NOT NULL,
      room_number TEXT NOT NULL,
      parent_mobile TEXT NOT NULL,
      photo_path TEXT DEFAULT '/uploads/default-avatar.svg',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT DEFAULT 'warden' CHECK(role IN ('warden', 'security', 'chief_warden')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      destination TEXT NOT NULL,
      leave_date TEXT NOT NULL,
      return_date TEXT NOT NULL,
      status TEXT DEFAULT 'pending_otp' CHECK(status IN ('pending_otp', 'pending_approval', 'approved', 'active', 'completed', 'rejected', 'expired')),
      otp_hash TEXT,
      otp_expires_at TEXT,
      otp_attempts INTEGER DEFAULT 0,
      otp_last_sent_at TEXT,
      manual_code TEXT,
      approved_by INTEGER,
      rejected_reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES students(id),
      FOREIGN KEY (approved_by) REFERENCES admins(id)
    );

    CREATE TABLE IF NOT EXISTS exit_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      leave_request_id INTEGER NOT NULL UNIQUE,
      token TEXT UNIQUE NOT NULL,
      manual_code TEXT NOT NULL,
      generated_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      used INTEGER DEFAULT 0,
      used_at TEXT,
      FOREIGN KEY (leave_request_id) REFERENCES leave_requests(id)
    );

    CREATE TABLE IF NOT EXISTS exit_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      leave_request_id INTEGER NOT NULL,
      exit_time TEXT,
      return_time TEXT,
      exit_scanned_by INTEGER,
      return_marked_by INTEGER,
      exit_method TEXT DEFAULT 'qr' CHECK(exit_method IN ('qr', 'manual_code')),
      return_method TEXT DEFAULT 'dashboard' CHECK(return_method IN ('id_card', 'dashboard')),
      notes TEXT,
      FOREIGN KEY (leave_request_id) REFERENCES leave_requests(id),
      FOREIGN KEY (exit_scanned_by) REFERENCES admins(id),
      FOREIGN KEY (return_marked_by) REFERENCES admins(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO settings (key, value) VALUES ('require_warden_approval', '1');
  `);

  wrapper.save();
  _db = wrapper;

  // Auto-seed default accounts if the admins table is empty.
  // On Vercel the /tmp DB is fresh on every cold start, so this ensures
  // the app is always usable without running seed.js manually.
  const adminCount = wrapper.prepare('SELECT COUNT(*) as c FROM admins').get();
  if (!adminCount || adminCount.c === 0) {
    const adminPassword = bcrypt.hashSync('admin123', 10);
    const studentPassword = bcrypt.hashSync('pass123', 10);

    wrapper.prepare(`INSERT OR IGNORE INTO admins (username, password_hash, name, role) VALUES (?, ?, ?, ?)`)
      .run('admin', adminPassword, 'Dr. Rajesh Kumar', 'chief_warden');
    wrapper.prepare(`INSERT OR IGNORE INTO admins (username, password_hash, name, role) VALUES (?, ?, ?, ?)`)
      .run('warden1', adminPassword, 'Mr. Suresh Verma', 'warden');
    wrapper.prepare(`INSERT OR IGNORE INTO admins (username, password_hash, name, role) VALUES (?, ?, ?, ?)`)
      .run('guard1', adminPassword, 'Ramesh', 'security');

    wrapper.prepare(`INSERT OR IGNORE INTO students (name, roll_number, password_hash, course, hostel, room_number, parent_mobile) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('Rahul Sharma', 'CS2024001', studentPassword, 'B.Tech CSE', 'Vardhaman Bhawan', '101', '9876543210');
    wrapper.prepare(`INSERT OR IGNORE INTO students (name, roll_number, password_hash, course, hostel, room_number, parent_mobile) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('Priya Patel', 'CS2024002', studentPassword, 'B.Tech CSE', 'Gayan Bhawan', '205', '9876543211');

    console.log('[DB] Auto-seeded default admin and student accounts.');
  }

  return wrapper;
}

function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Store the promise
_ready = initDatabase();

// Export both the promise and a getter
module.exports = { getDb: () => _ready, initDatabase, getLocalDateString };
