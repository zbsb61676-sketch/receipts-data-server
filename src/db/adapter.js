import pg from 'pg';

const { Pool } = pg;

export function convertPlaceholders(sql) {
  let out = '';
  let idx = 0;
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inSingleQuote) {
      out += ch;
      if (ch === "'") {
        if (next === "'") {
          out += next;
          i += 1;
        } else {
          inSingleQuote = false;
        }
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      inLineComment = true;
      out += ch + next;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      idx += 1;
      out += `$${idx}`;
      continue;
    }
    out += ch;
  }
  return out;
}

function shouldUseSsl(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/127\.0\.0\.1|localhost/i.test(connectionString)) return false;
  return /supabase|sslmode=require|pooler/i.test(connectionString);
}

function wrapSqlite(sqliteDb, schema) {
  const cache = new Map();
  const prepare = (sql) => {
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = sqliteDb.prepare(sql);
      cache.set(sql, stmt);
    }
    return stmt;
  };

  const adapter = {
    dialect: 'sqlite',
    schema,
    t: (name) => name,
    exec: async (sql) => {
      sqliteDb.exec(sql);
    },
    get: async (sql, ...params) => prepare(sql).get(...params) || null,
    all: async (sql, ...params) => prepare(sql).all(...params),
    run: async (sql, ...params) => {
      const info = prepare(sql).run(...params);
      return {
        changes: Number(info?.changes ?? 0),
        lastInsertRowid: info?.lastInsertRowid ?? null,
      };
    },
    transaction: async (fn) => {
      sqliteDb.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn(adapter);
        sqliteDb.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK;');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    close: async () => {
      cache.clear();
      sqliteDb.close();
    },
  };
  return adapter;
}

function wrapPgRunner(clientOrPool, schema, { isPool = false } = {}) {
  const adapter = {
    dialect: 'pg',
    schema,
    t: (name) => `${schema}.${name}`,
    exec: async (sql) => {
      await clientOrPool.query(sql);
    },
    get: async (sql, ...params) => {
      const res = await clientOrPool.query(convertPlaceholders(sql), params);
      return res.rows[0] || null;
    },
    all: async (sql, ...params) => {
      const res = await clientOrPool.query(convertPlaceholders(sql), params);
      return res.rows;
    },
    run: async (sql, ...params) => {
      const res = await clientOrPool.query(convertPlaceholders(sql), params);
      return {
        changes: Number(res.rowCount ?? 0),
        lastInsertRowid: null,
      };
    },
    transaction: async (fn) => {
      if (!isPool) {
        return fn(adapter);
      }
      const client = await clientOrPool.connect();
      const tx = wrapPgRunner(client, schema, { isPool: false });
      try {
        await client.query('BEGIN');
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    },
    close: async () => {
      if (isPool) {
        await clientOrPool.end();
      }
    },
  };
  return adapter;
}

export function createSqliteAdapter(sqliteDb, schema) {
  return wrapSqlite(sqliteDb, schema);
}

export async function createPostgresAdapter(connectionString, schema) {
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
  });
  await pool.query('SELECT 1');
  return wrapPgRunner(pool, schema, { isPool: true });
}
