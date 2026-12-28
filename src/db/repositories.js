function normalizeInvoiceRow(row) {
  if (!row) return null;
  return {
    ...row,
    id: row.id != null ? Number(row.id) : row.id,
    tax_rate_percent: Number(row.tax_rate_percent ?? 0),
  };
}

function normalizeProfileRow(row) {
  if (!row) return null;
  return {
    ...row,
    tax_rate_percent: Number(row.tax_rate_percent ?? 0),
  };
}

export function createRepositories(db) {
  const t = db.t;
  const PROFILE = t('business_profile');
  const COUNTERS = t('counters');
  const INVOICES = t('invoices');
  const EVENTS = t('events');

  async function nextNumberOn(runner, prefix) {
    const clean = String(prefix || 'RCP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'RCP';
    const year = new Date().getUTCFullYear();
    const key = `${clean}-${year}`;
    await runner.run(
      `INSERT INTO ${COUNTERS} (name, value) VALUES (?, 1)
      ON CONFLICT(name) DO UPDATE SET value = ${COUNTERS}.value + 1`,
      key
    );
    const row = await runner.get(`SELECT value FROM ${COUNTERS} WHERE name = ?`, key);
    const val = Number(row?.value ?? 1);
    return `${clean}-${year}-${String(val).padStart(5, '0')}`;
  }

  return {
    profile: {
      get: async () => normalizeProfileRow(await db.get(`SELECT * FROM ${PROFILE} WHERE id = 1`)),
      update: async (p) => {
        await db.run(
          `UPDATE ${PROFILE}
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
          WHERE id = 1`,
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
        return normalizeProfileRow(await db.get(`SELECT * FROM ${PROFILE} WHERE id = 1`));
      },
    },
    invoices: {
      nextNumber: (prefix) => nextNumberOn(db, prefix),
      getByInvoiceId: async (id) =>
        normalizeInvoiceRow(await db.get(`SELECT * FROM ${INVOICES} WHERE invoice_id = ?`, id)),
      getByDocNumber: async (no) =>
        normalizeInvoiceRow(
          await db.get(
            `SELECT * FROM ${INVOICES} WHERE UPPER(receipt_number) = UPPER(?) OR UPPER(invoice_number) = UPPER(?) LIMIT 1`,
            no,
            no
          )
        ),
      upsertFromOrder: (data) =>
        db.transaction(async (tx) => {
          const nowIso = new Date().toISOString();
          const profile = normalizeProfileRow(await tx.get(`SELECT * FROM ${PROFILE} WHERE id = 1`));
          const isPaid = data.status === 'paid' || data.status === 'paid_late';
          const existing = normalizeInvoiceRow(
            await tx.get(`SELECT * FROM ${INVOICES} WHERE invoice_id = ?`, data.invoice_id)
          );

          if (!existing) {
            const invoiceNumber = data.invoice_number || (await nextNumberOn(tx, profile.invoice_prefix));
            const receiptNumber = isPaid
              ? data.receipt_number || (await nextNumberOn(tx, profile.receipt_prefix))
              : null;
            await tx.run(
              `INSERT INTO ${INVOICES} (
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
              )`,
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
            return normalizeInvoiceRow(
              await tx.get(`SELECT * FROM ${INVOICES} WHERE invoice_id = ?`, data.invoice_id)
            );
          }

          const nextReceiptNo =
            existing.receipt_number || (isPaid ? await nextNumberOn(tx, profile.receipt_prefix) : null);
          await tx.run(
            `UPDATE ${INVOICES}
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
            WHERE invoice_id = ?`,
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
          return normalizeInvoiceRow(
            await tx.get(`SELECT * FROM ${INVOICES} WHERE invoice_id = ?`, data.invoice_id)
          );
        }),
      list: async ({ status, search, limit = 100 } = {}) => {
        const where = [];
        const params = [];
        if (status) {
          where.push('status = ?');
          params.push(status);
        }
        if (search) {
          const like = `%${String(search).trim()}%`;
          const op = db.dialect === 'pg' ? 'ILIKE' : 'LIKE';
          where.push(
            `(invoice_id ${op} ? OR receipt_number ${op} ? OR invoice_number ${op} ? OR buyer_email ${op} ? OR tx_hash ${op} ? OR product_title ${op} ?)`
          );
          params.push(like, like, like, like, like, like);
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const rows = await db.all(
          `SELECT * FROM ${INVOICES} ${whereSql} ORDER BY id DESC LIMIT ?`,
          ...params,
          Math.min(500, Math.max(1, Number(limit) || 100))
        );
        return rows.map(normalizeInvoiceRow);
      },
      listAll: async () => {
        const rows = await db.all(`SELECT * FROM ${INVOICES} ORDER BY id DESC`);
        return rows.map(normalizeInvoiceRow);
      },
      delete: async (invoiceId) =>
        (await db.run(`DELETE FROM ${INVOICES} WHERE invoice_id = ?`, invoiceId)).changes > 0,
    },
    events: {
      hasDelivery: async (deliveryId) =>
        Boolean(deliveryId && (await db.get(`SELECT id FROM ${EVENTS} WHERE delivery_id = ?`, deliveryId))),
      record: (ev) =>
        db.run(
          `INSERT INTO ${EVENTS} (delivery_id, source, event_type, invoice_id, summary, payload_json, received_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ev.delivery_id ?? null,
          ev.source || 'usdt-pay',
          ev.event_type,
          ev.invoice_id ?? null,
          ev.summary ?? null,
          ev.payload_json,
          ev.received_at || new Date().toISOString()
        ),
      list: async (limit = 50) => {
        const rows = await db.all(
          `SELECT * FROM ${EVENTS} ORDER BY id DESC LIMIT ?`,
          Math.min(200, Math.max(1, Number(limit) || 50))
        );
        return rows.map((r) => ({ ...r, id: Number(r.id) }));
      },
      listAll: async () => {
        const rows = await db.all(`SELECT * FROM ${EVENTS} ORDER BY id DESC`);
        return rows.map((r) => ({ ...r, id: Number(r.id) }));
      },
    },
    stats: async () => {
      const s = await db.get(
        `SELECT
          (SELECT COUNT(*) FROM ${INVOICES}) AS total_invoices,
          (SELECT COUNT(*) FROM ${INVOICES} WHERE status IN ('paid', 'paid_late')) AS paid_receipts,
          (SELECT COUNT(*) FROM ${INVOICES} WHERE status IN ('pending', 'confirming')) AS open_invoices,
          (SELECT COUNT(*) FROM ${EVENTS}) AS total_events`
      );
      const paidRows = await db.all(
        `SELECT expected_amount, fiat_currency, fiat_amount
        FROM ${INVOICES}
        WHERE status IN ('paid', 'paid_late')`
      );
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
        totalInvoices: Number(s?.total_invoices ?? 0),
        paidReceipts: Number(s?.paid_receipts ?? 0),
        openInvoices: Number(s?.open_invoices ?? 0),
        totalEvents: Number(s?.total_events ?? 0),
        totalUsdtRevenue: totalUsdt.toFixed(4),
        fiatTotals,
      };
    },
  };
}
