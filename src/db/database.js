import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPostgresAdapter, createSqliteAdapter } from './adapter.js';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS business_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  business_name TEXT NOT NULL DEFAULT 'InstaGrab',
  owner_name TEXT NOT NULL DEFAULT 'Guru Prasad Behera',
  support_email TEXT,
  address TEXT,
  tax_id TEXT,
  tax_rate_percent REAL NOT NULL DEFAULT 0,
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  receipt_prefix TEXT NOT NULL DEFAULT 'RCP',
  footer_note TEXT NOT NULL DEFAULT 'Thank you for your purchase. Keep this receipt for your records.',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT UNIQUE NOT NULL,
  receipt_number TEXT UNIQUE,
  invoice_number TEXT UNIQUE NOT NULL,
  external_order_id TEXT,
  source TEXT NOT NULL DEFAULT 'usdt-pay',
  product_slug TEXT,
  product_title TEXT NOT NULL DEFAULT 'InstaGrab PRO (Lifetime)',
  buyer_email TEXT,
  network TEXT,
  expected_amount TEXT,
  base_amount TEXT,
  fiat_currency TEXT,
  fiat_amount TEXT,
  exchange_rate TEXT,
  tax_rate_percent REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  tx_hash TEXT,
  sender_address TEXT,
  recipient_address TEXT,
  license_key_masked TEXT,
  notes TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_receipt_no ON invoices (receipt_number);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT UNIQUE,
  source TEXT NOT NULL,
  event_type TEXT NOT NULL,
  invoice_id TEXT,
  summary TEXT,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_received ON events (received_at DESC);
`;

export async function openDatabase(target) {
  const isConfigObj = target && typeof target === 'object';
  const databaseUrl = isConfigObj ? (target.databaseUrl || '').trim() : '';
  const schema = isConfigObj ? (target.databaseSchema || 'receipts') : 'receipts';
  const dbPath = isConfigObj ? target.databasePath : target;

  if (databaseUrl) {
    const db = await createPostgresAdapter(databaseUrl, schema);
    await db.run(
      `INSERT INTO ${db.t('business_profile')} (id, updated_at) VALUES (1, ?) ON CONFLICT (id) DO NOTHING`,
      new Date().toISOString()
    );
    return db;
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  sqliteDb.exec(SCHEMA_SQL);

  const db = createSqliteAdapter(sqliteDb, schema);
  await db.run(
    `INSERT INTO ${db.t('business_profile')} (id, updated_at) VALUES (1, ?) ON CONFLICT (id) DO NOTHING`,
    new Date().toISOString()
  );
  return db;
}
