import { runInTransaction } from './database.js';

export function createRepositories(db) {
  const stmts = {
    getProfile: db.prepare('SELECT * FROM business_profile WHERE id = 1'),
    updateProfile: db.prepare(`
      UPDATE business_profile
      SET business_name = ?,
          owner_name = ?,
          support_email = ?,
          address = ?,
          tax_id = ?,
          tax_rate_percent = ?,
          invoice_prefix = ?,
          receipt_prefix = ?,
          footer_note = ?,
          updated_at = ?
      WHERE id = 1
    `),
    getCounter: db.prepare('SELECT value FROM counters WHERE name = ?'),
    upsertCounter: db.prepare(`
      INSERT INTO counters (name, value) VALUES (?, 1)
      ON CONFLICT(name) DO UPDATE SET value = counters.value + 1
    `),
    getInvoiceByInvoiceId: db.prepare('SELECT * FROM invoices WHERE invoice_id = ?'),
    getInvoiceByReceiptOrNumber: db.prepare(
      'SELECT * FROM invoices WHERE UPPER(receipt_number) = UPPER(?) OR UPPER(invoice_number) = UPPER(?) LIMIT 1'
    ),
    insertInvoice: db.prepare(`
      INSERT INTO invoices (
        invoice_id, receipt_number, invoice_number, external_order_id, source,
        product_slug, product_title, buyer_email, network, expected_amount,
        base_amount, fiat_currency, fiat_amount, exchange_rate, tax_rate_percent,
        status, tx_hash, sender_address, recipient_address, license_key_masked,
        notes, paid_at, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )
    `),
    updateInvoice: db.prepare(`
      UPDATE invoices
      SET receipt_number = COALESCE(?, receipt_number),
          external_order_id = COALESCE(?, external_order_id),
          product_slug = COALESCE(?, product_slug),
          product_title = COALESCE(?, product_title),
          buyer_email = COALESCE(?, buyer_email),
          network = COALESCE(?, network),
          expected_amount = COALESCE(?, expected_amount),
          base_amount = COALESCE(?, base_amount),
          fiat_currency = COALESCE(?, fiat_currency),
          fiat_amount = COALESCE(?, fiat_amount),
          exchange_rate = COALESCE(?, exchange_rate),
          status = ?,
          tx_hash = COALESCE(?, tx_hash),
          sender_address = COALESCE(?, sender_address),
          recipient_address = COALESCE(?, recipient_address),
          license_key_masked = COALESCE(?, license_key_masked),
          notes = COALESCE(?, notes),
          paid_at = COALESCE(?, paid_at),
          updated_at = ?
      WHERE invoice_id = ?
    `),
    deleteInvoiceByInvoiceId: db.prepare('DELETE FROM invoices WHERE invoice_id = ?'),
    getEventByDeliveryId: db.prepare('SELECT id FROM events WHERE delivery_id = ?'),
    insertEvent: db.prepare(`
      INSERT INTO events (delivery_id, source, event_type, invoice_id, summary, payload_json, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    listEvents: db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?'),
    stats: db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM invoices) AS total_invoices,
        (SELECT COUNT(*) FROM invoices WHERE status IN ('paid', 'paid_late')) AS paid_receipts,
        (SELECT COUNT(*) FROM invoices WHERE status IN ('pending', 'confirming')) AS open_invoices,
        (SELECT COUNT(*) FROM events) AS total_events
    `),
    paidAmounts: db.prepare(`
      SELECT expected_amount, fiat_currency, fiat_amount
      FROM invoices
      WHERE status IN ('paid', 'paid_late')
    `),
  };

  function nextNumber(prefix) {
    const clean = String(prefix || 'RCP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'RCP';
    const year = new Date().getUTCFullYear();
    const key = `${clean}-${year}`;
    stmts.upsertCounter.run(key);
    const val = stmts.getCounter.get(key)?.value || 1;
    return `${clean}-${year}-${String(val).padStart(5, '0')}`;
  }

  return {
    profile: {
      get: () => stmts.getProfile.get(),
      update: (p) => {
        stmts.updateProfile.run(
          p.business_name,
          p.owner_name,
          p.support_email ?? null,
          p.address ?? null,
          p.tax_id ?? null,
          Number(p.tax_rate_percent || 0),
          p.invoice_prefix,
          p.receipt_prefix,
          p.footer_note,
          p.updated_at
        );
        return stmts.getProfile.get();
      },
    },
    invoices: {
      nextNumber,
      getByInvoiceId: (id) => stmts.getInvoiceByInvoiceId.get(id) || null,
      getByDocNumber: (no) => stmts.getInvoiceByReceiptOrNumber.get(no, no) || null,
      upsertFromOrder: (data) =>
        runInTransaction(db, () => {
          const nowIso = new Date().toISOString();
          const profile = stmts.getProfile.get();
          const isPaid = data.status === 'paid' || data.status === 'paid_late';
          const existing = stmts.getInvoiceByInvoiceId.get(data.invoice_id);

          if (!existing) {
            const invoiceNumber = data.invoice_number || nextNumber(profile.invoice_prefix);
            const receiptNumber = isPaid ? (data.receipt_number || nextNumber(profile.receipt_prefix)) : null;
            stmts.insertInvoice.run(
              data.invoice_id,
              receiptNumber,
              invoiceNumber,
              data.external_order_id ?? null,
              data.source || 'usdt-pay',
              data.product_slug ?? null,
              data.product_title || 'InstaGrab PRO (Lifetime)',
              data.buyer_email ?? null,
              data.network ?? null,
              data.expected_amount ?? null,
              data.base_amount ?? null,
              data.fiat_currency ?? null,
              data.fiat_amount ?? null,
              data.exchange_rate ?? null,
              Number(data.tax_rate_percent ?? profile.tax_rate_percent ?? 0),
              data.status || 'pending',
              data.tx_hash ?? null,
              data.sender_address ?? null,
              data.recipient_address ?? null,
              data.license_key_masked ?? null,
              data.notes ?? null,
              data.paid_at ?? (isPaid ? nowIso : null),
              data.created_at || nowIso,
              nowIso
            );
            return stmts.getInvoiceByInvoiceId.get(data.invoice_id);
          }

          const nextReceiptNo = existing.receipt_number || (isPaid ? nextNumber(profile.receipt_prefix) : null);
          stmts.updateInvoice.run(
            nextReceiptNo,
            data.external_order_id ?? null,
            data.product_slug ?? null,
            data.product_title ?? null,
            data.buyer_email ?? null,
            data.network ?? null,
            data.expected_amount ?? null,
            data.base_amount ?? null,
            data.fiat_currency ?? null,
            data.fiat_amount ?? null,
            data.exchange_rate ?? null,
            data.status || existing.status,
            data.tx_hash ?? null,
            data.sender_address ?? null,
            data.recipient_address ?? null,
            data.license_key_masked ?? null,
            data.notes ?? null,
            data.paid_at ?? (isPaid ? existing.paid_at || nowIso : null),
            nowIso,
            data.invoice_id
          );
          return stmts.getInvoiceByInvoiceId.get(data.invoice_id);
        }),
      list: ({ status, search, limit = 100 } = {}) => {
        const where = [];
        const params = [];
        if (status) {
          where.push('status = ?');
          params.push(status);
        }
        if (search) {
          const like = `%${String(search).trim()}%`;
          where.push(
            '(invoice_id LIKE ? OR receipt_number LIKE ? OR invoice_number LIKE ? OR buyer_email LIKE ? OR tx_hash LIKE ? OR product_title LIKE ?)'
          );
          params.push(like, like, like, like, like, like);
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        return db
          .prepare(`SELECT * FROM invoices ${whereSql} ORDER BY id DESC LIMIT ?`)
          .all(...params, Math.min(500, Math.max(1, Number(limit) || 100)));
      },
      listAll: () => db.prepare('SELECT * FROM invoices ORDER BY id DESC').all(),
      delete: (invoiceId) => stmts.deleteInvoiceByInvoiceId.run(invoiceId).changes > 0,
    },
    events: {
      hasDelivery: (deliveryId) => Boolean(deliveryId && stmts.getEventByDeliveryId.get(deliveryId)),
      record: (ev) => {
        stmts.insertEvent.run(
          ev.delivery_id ?? null,
          ev.source || 'usdt-pay',
          ev.event_type,
          ev.invoice_id ?? null,
          ev.summary ?? null,
          ev.payload_json,
          ev.received_at || new Date().toISOString()
        );
      },
      list: (limit = 50) => stmts.listEvents.all(Math.min(200, Math.max(1, Number(limit) || 50))),
      listAll: () => db.prepare('SELECT * FROM events ORDER BY id DESC').all(),
    },
    stats: () => {
      const s = stmts.stats.get();
      const paidRows = stmts.paidAmounts.all();
      let totalUsdt = 0;
      const fiatTotals = {};
      for (const r of paidRows) {
        const u = Number(r.expected_amount);
        if (Number.isFinite(u)) totalUsdt += u;
        if (r.fiat_currency && r.fiat_amount != null) {
          const f = Number(r.fiat_amount);
          if (Number.isFinite(f)) {
            fiatTotals[r.fiat_currency] = Number(((fiatTotals[r.fiat_currency] || 0) + f).toFixed(2));
          }
        }
      }
      return {
        totalInvoices: s?.total_invoices || 0,
        paidReceipts: s?.paid_receipts || 0,
        openInvoices: s?.open_invoices || 0,
        totalEvents: s?.total_events || 0,
        totalUsdtRevenue: totalUsdt.toFixed(4),
        fiatTotals,
      };
    },
  };
}
