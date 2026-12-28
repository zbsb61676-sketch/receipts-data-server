import PDFDocument from 'pdfkit';

function computeBreakdown(doc) {
  const totalNum = Number(doc.fiat_amount ?? doc.expected_amount ?? 0);
  const currency = doc.fiat_amount != null && doc.fiat_currency ? doc.fiat_currency : 'USDT';
  const taxRate = Number(doc.tax_rate_percent || 0);
  if (taxRate > 0 && Number.isFinite(totalNum)) {
    const subtotal = totalNum / (1 + taxRate / 100);
    const tax = totalNum - subtotal;
    return { currency, subtotal, tax, taxRate, total: totalNum };
  }
  return { currency, subtotal: totalNum, tax: 0, taxRate: 0, total: totalNum };
}

function fmtMoney(amount, currency) {
  const n = Number(amount || 0);
  if (currency === 'USDT') return `${n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '') || '0'} USDT`;
  return `${n.toFixed(currency === 'JPY' ? 0 : 2)} ${currency}`;
}

export function generateReceiptPdfBuffer(record, profile) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    pdf.on('data', (c) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const docNo = record.receipt_number || record.invoice_number;
    const isPaid = record.status === 'paid' || record.status === 'paid_late';
    const docLabel = isPaid ? 'PAYMENT RECEIPT' : 'INVOICE';
    const money = computeBreakdown(record);

    // Header brand block
    pdf.fillColor('#211c40').font('Helvetica-Bold').fontSize(22).text(profile.business_name || 'InstaGrab', 48, 48);
    pdf.fillColor('#5f6472').font('Helvetica').fontSize(10);
    let y = 76;
    if (profile.owner_name) { pdf.text(profile.owner_name, 48, y); y += 14; }
    if (profile.address) { pdf.text(profile.address, 48, y); y += 14; }
    if (profile.support_email) { pdf.text(profile.support_email, 48, y); y += 14; }
    if (profile.tax_id) { pdf.text(`Tax ID: ${profile.tax_id}`, 48, y); y += 14; }

    // Right side doc label + status pill
    pdf.fillColor('#5b47e0').font('Helvetica-Bold').fontSize(11).text(docLabel, 340, 48, { align: 'right', width: 207 });
    pdf.fillColor('#1b1b22').font('Helvetica-Bold').fontSize(16).text(docNo, 340, 64, { align: 'right', width: 207 });

    const pillBg = isPaid ? '#d9f1ea' : '#fef3c7';
    const pillInk = isPaid ? '#0a7256' : '#92400e';
    const statusText = record.status.replace('_', ' ').toUpperCase();
    pdf.roundedRect(447, 88, 100, 20, 10).fill(pillBg);
    pdf.fillColor(pillInk).font('Helvetica-Bold').fontSize(9).text(statusText, 447, 94, { width: 100, align: 'center' });

    // Divider
    const topDiv = Math.max(y + 12, 130);
    pdf.moveTo(48, topDiv).lineTo(547, topDiv).strokeColor('#e7e7ec').lineWidth(1).stroke();

    // Two-column metadata
    const metaY = topDiv + 18;
    pdf.fillColor('#8a909e').font('Helvetica-Bold').fontSize(8.5).text('BILLED TO', 48, metaY);
    pdf.fillColor('#1b1b22').font('Helvetica').fontSize(10.5).text(record.buyer_email || 'Customer', 48, metaY + 14);
    if (record.external_order_id) {
      pdf.fillColor('#5f6472').fontSize(9).text(`Order ID: ${record.external_order_id}`, 48, metaY + 30);
    }

    pdf.fillColor('#8a909e').font('Helvetica-Bold').fontSize(8.5).text('PAYMENT DETAILS', 310, metaY);
    pdf.fillColor('#1b1b22').font('Helvetica').fontSize(9.5);
    let my = metaY + 14;
    pdf.text(`Invoice Ref: ${record.invoice_id}`, 310, my); my += 14;
    pdf.text(`Issued: ${new Date(record.created_at).toISOString().slice(0, 19).replace('T', ' ')} UTC`, 310, my); my += 14;
    if (record.paid_at) {
      pdf.text(`Paid: ${new Date(record.paid_at).toISOString().slice(0, 19).replace('T', ' ')} UTC`, 310, my); my += 14;
    }
    if (record.network) {
      pdf.text(`Method: ${record.source} (${record.network})`, 310, my); my += 14;
    }

    // Line items table
    const tblY = Math.max(metaY + 72, my + 16);
    pdf.rect(48, tblY, 499, 28).fill('#f6f6f8');
    pdf.fillColor('#5f6472').font('Helvetica-Bold').fontSize(9);
    pdf.text('DESCRIPTION', 60, tblY + 10);
    pdf.text('QTY', 360, tblY + 10, { width: 40, align: 'center' });
    pdf.text('AMOUNT', 420, tblY + 10, { width: 115, align: 'right' });

    const rowY = tblY + 38;
    pdf.fillColor('#1b1b22').font('Helvetica-Bold').fontSize(10.5).text(record.product_title || 'Digital Product', 60, rowY, { width: 290 });
    pdf.fillColor('#5f6472').font('Helvetica').fontSize(9);
    const subParts = [];
    if (record.product_slug) subParts.push(`SKU: ${record.product_slug}`);
    if (record.license_key_masked) subParts.push(`Key: ${record.license_key_masked}`);
    if (subParts.length) pdf.text(subParts.join(' • '), 60, rowY + 16);

    pdf.fillColor('#1b1b22').font('Helvetica').fontSize(10).text('1', 360, rowY, { width: 40, align: 'center' });
    pdf.text(fmtMoney(money.subtotal, money.currency), 420, rowY, { width: 115, align: 'right' });

    const lineEnd = rowY + 42;
    pdf.moveTo(48, lineEnd).lineTo(547, lineEnd).strokeColor('#e7e7ec').stroke();

    // Totals
    let totY = lineEnd + 16;
    if (money.taxRate > 0) {
      pdf.fillColor('#5f6472').font('Helvetica').fontSize(10).text('Subtotal', 340, totY, { width: 80, align: 'right' });
      pdf.fillColor('#1b1b22').text(fmtMoney(money.subtotal, money.currency), 420, totY, { width: 115, align: 'right' });
      totY += 18;
      pdf.fillColor('#5f6472').text(`Tax (${money.taxRate}%)`, 340, totY, { width: 80, align: 'right' });
      pdf.fillColor('#1b1b22').text(fmtMoney(money.tax, money.currency), 420, totY, { width: 115, align: 'right' });
      totY += 20;
    }
    pdf.rect(320, totY - 4, 227, 30).fill('#211c40');
    pdf.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11).text(isPaid ? 'TOTAL PAID' : 'TOTAL DUE', 332, totY + 5);
    pdf.text(fmtMoney(money.total, money.currency), 420, totY + 5, { width: 115, align: 'right' });

    totY += 46;
    if (record.expected_amount && money.currency !== 'USDT') {
      pdf.fillColor('#5f6472').font('Helvetica').fontSize(9.5).text(
        `Settled on-chain: ${record.expected_amount} USDT${record.exchange_rate ? ` (1 USDT = ${record.exchange_rate} ${money.currency})` : ''}`,
        48, totY
      );
      totY += 16;
    }

    if (record.tx_hash) {
      pdf.fillColor('#8a909e').font('Helvetica-Bold').fontSize(8.5).text('BLOCKCHAIN VERIFICATION', 48, totY + 8);
      pdf.fillColor('#1b1b22').font('Courier').fontSize(8.5).text(`TxHash: ${record.tx_hash}`, 48, totY + 22, { width: 499 });
      if (record.recipient_address) {
        pdf.text(`To: ${record.recipient_address}`, 48, totY + 35, { width: 499 });
      }
      totY += 54;
    }

    if (record.notes) {
      pdf.fillColor('#5f6472').font('Helvetica').fontSize(9.5).text(`Notes: ${record.notes}`, 48, totY + 10, { width: 499 });
    }

    // Footer
    pdf.moveTo(48, 748).lineTo(547, 748).strokeColor('#e7e7ec').stroke();
    pdf.fillColor('#8a909e').font('Helvetica').fontSize(9).text(
      profile.footer_note || 'Thank you for your purchase.',
      48, 760, { width: 499, align: 'center' }
    );

    pdf.end();
  });
}
