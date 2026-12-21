const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, 'portfolio.db');

/**
 * Translate SQLite-style SQL into PostgreSQL-compatible SQL:
 * - datetime('now') -> CURRENT_TIMESTAMP
 * - ? placeholders outside single-quoted string literals -> $1, $2, ...
 */
function toPgSql(sql) {
  let translated = sql.replace(/datetime\s*\(\s*'now'\s*\)/gi, 'CURRENT_TIMESTAMP');

  let out = '';
  let paramIndex = 0;
  let inSingleQuote = false;

  for (let i = 0; i < translated.length; i++) {
    const ch = translated[i];
    if (ch === "'") {
      // Handle escaped single quote ''
      if (inSingleQuote && translated[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      paramIndex++;
      out += `$${paramIndex}`;
    } else {
      out += ch;
    }
  }

  return out;
}

/**
 * Unified async Database adapter supporting:
 * - PostgreSQL (via `pg`) when DATABASE_URL is set (persistent across restarts/deploys on Render)
 * - Local SQLite (via `sql.js`) when DATABASE_URL is not set (zero-config local dev)
 */
class Database {
  constructor() {
    this.db = null;        // sql.js instance (local mode)
    this.pool = null;      // pg.Pool instance (postgres mode)
    this.isPostgres = false;
    this.ready = false;
  }

  async init() {
    if (this.ready) return this;

    const databaseUrl = process.env.DATABASE_URL ? process.env.DATABASE_URL.trim() : '';
    this.isPostgres = Boolean(databaseUrl);

    if (this.isPostgres) {
      const { Pool } = require('pg');
      const isLocalPg = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl);

      this.pool = new Pool({
        connectionString: databaseUrl,
        ssl: isLocalPg ? false : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 15000
      });

      // Verify connectivity and initialize schema
      const client = await this.pool.connect();
      try {
        await this._initPgSchema(client);
      } finally {
        client.release();
      }

      console.log('[DB] Connected to PostgreSQL (persistent cloud storage).');
    } else {
      const SQL = await initSqlJs();

      if (fs.existsSync(DB_PATH)) {
        const fileBuffer = fs.readFileSync(DB_PATH);
        this.db = new SQL.Database(fileBuffer);
      } else {
        this.db = new SQL.Database();
      }

      this._initSqliteSchema();
      this._save();
      console.log('[DB] Using local SQLite (sql.js) database.');
    }

    this.ready = true;
    return this;
  }

  _save() {
    if (!this.isPostgres && this.db) {
      const data = this.db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(DB_PATH, buffer);
    }
  }

  async _initPgSchema(client) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS profile (
        id SERIAL PRIMARY KEY,
        name TEXT,
        title TEXT,
        subtitle TEXT,
        intro TEXT,
        about_text TEXT,
        about_academic TEXT,
        about_interests TEXT,
        about_goals TEXT,
        about_areas TEXT,
        profile_image TEXT,
        github_url TEXT,
        linkedin_url TEXT,
        email TEXT,
        resume_path TEXT,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS skills (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        icon TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        image TEXT,
        technologies TEXT,
        features TEXT,
        github_url TEXT,
        demo_url TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS education (
        id SERIAL PRIMARY KEY,
        college TEXT NOT NULL,
        degree TEXT NOT NULL,
        branch TEXT,
        university TEXT,
        academic_year TEXT,
        semester TEXT,
        achievements TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS certificates (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        organization TEXT NOT NULL,
        issue_date TEXT,
        description TEXT,
        image TEXT,
        cert_url TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS contact_messages (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        subject TEXT,
        message TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        is_read INTEGER DEFAULT 0
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS uploaded_files (
        path TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data BYTEA NOT NULL,
        size INTEGER NOT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  _initSqliteSchema() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS profile (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        title TEXT,
        subtitle TEXT,
        intro TEXT,
        about_text TEXT,
        about_academic TEXT,
        about_interests TEXT,
        about_goals TEXT,
        about_areas TEXT,
        profile_image TEXT,
        github_url TEXT,
        linkedin_url TEXT,
        email TEXT,
        resume_path TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS skills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        icon TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT,
        image TEXT,
        technologies TEXT,
        features TEXT,
        github_url TEXT,
        demo_url TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS education (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        college TEXT NOT NULL,
        degree TEXT NOT NULL,
        branch TEXT,
        university TEXT,
        academic_year TEXT,
        semester TEXT,
        achievements TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS certificates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        organization TEXT NOT NULL,
        issue_date TEXT,
        description TEXT,
        image TEXT,
        cert_url TEXT,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS contact_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        subject TEXT,
        message TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        is_read INTEGER DEFAULT 0
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS admin_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    this.db.run(`
      CREATE TABLE IF NOT EXISTS uploaded_files (
        path TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data BLOB NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async get(sql, params = []) {
    if (this.isPostgres) {
      const result = await this.pool.query(toPgSql(sql), params);
      return result.rows[0] || undefined;
    }

    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    try {
      if (stmt.step()) {
        return stmt.getAsObject();
      }
      return undefined;
    } finally {
      stmt.free();
    }
  }

  async all(sql, params = []) {
    if (this.isPostgres) {
      const result = await this.pool.query(toPgSql(sql), params);
      return result.rows;
    }

    const results = [];
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    try {
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
      return results;
    } finally {
      stmt.free();
    }
  }

  async run(sql, params = []) {
    if (this.isPostgres) {
      let pgSql = toPgSql(sql).trim();
      const isInsert = /^\s*INSERT\s+INTO\s+(?!uploaded_files\b)/i.test(pgSql);
      const hasReturning = /\bRETURNING\b/i.test(pgSql);

      if (isInsert && !hasReturning) {
        pgSql = pgSql.replace(/;?\s*$/, ' RETURNING id');
      }

      const result = await this.pool.query(pgSql, params);
      return {
        lastInsertRowid: result.rows && result.rows[0] && result.rows[0].id !== undefined ? result.rows[0].id : 0,
        changes: result.rowCount || 0
      };
    }

    this.db.run(sql, params);
    this._save();
    const lastId = this.db.exec('SELECT last_insert_rowid() as id');
    const changes = this.db.exec('SELECT changes() as c');
    return {
      lastInsertRowid: lastId[0] ? lastId[0].values[0][0] : 0,
      changes: changes[0] ? changes[0].values[0][0] : 0
    };
  }

  // Persistent file storage helpers (used in PostgreSQL mode so uploads survive restarts)
  async saveUploadedFile(filePath, mimeType, buffer) {
    const normalizedPath = filePath.startsWith('/') ? filePath : '/' + filePath;
    const size = buffer.length;

    if (this.isPostgres) {
      await this.pool.query(
        `INSERT INTO uploaded_files (path, mime_type, data, size, created_at)
         VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
         ON CONFLICT (path) DO UPDATE SET
           mime_type = EXCLUDED.mime_type,
           data = EXCLUDED.data,
           size = EXCLUDED.size,
           created_at = CURRENT_TIMESTAMP`,
        [normalizedPath, mimeType, buffer, size]
      );
      return normalizedPath;
    }

    this.db.run(
      `INSERT OR REPLACE INTO uploaded_files (path, mime_type, data, size, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`,
      [normalizedPath, mimeType, new Uint8Array(buffer), size]
    );
    this._save();
    return normalizedPath;
  }

  async getUploadedFile(filePath) {
    const normalizedPath = filePath.startsWith('/') ? filePath : '/' + filePath;

    if (this.isPostgres) {
      const result = await this.pool.query(
        'SELECT path, mime_type, data, size FROM uploaded_files WHERE path = $1',
        [normalizedPath]
      );
      return result.rows[0] || null;
    }

    const row = await this.get(
      'SELECT path, mime_type, data, size FROM uploaded_files WHERE path = ?',
      [normalizedPath]
    );
    if (!row) return null;
    return {
      ...row,
      data: Buffer.from(row.data)
    };
  }

  async deleteUploadedFile(filePath) {
    if (!filePath) return;
    const normalizedPath = filePath.startsWith('/') ? filePath : '/' + filePath;

    if (this.isPostgres) {
      await this.pool.query('DELETE FROM uploaded_files WHERE path = $1', [normalizedPath]);
      return;
    }

    this.db.run('DELETE FROM uploaded_files WHERE path = ?', [normalizedPath]);
    this._save();
  }

  async close() {
    if (this.isPostgres && this.pool) {
      await this.pool.end();
      this.pool = null;
    } else if (this.db) {
      this._save();
      this.db.close();
      this.db = null;
    }
    this.ready = false;
  }
}

const database = new Database();

module.exports = database;
module.exports.DB_PATH = DB_PATH;
module.exports.toPgSql = toPgSql;
