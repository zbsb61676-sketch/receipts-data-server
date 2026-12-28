# Receipts & Data Server

Standalone microservice for:
- Archiving invoices, payments, and lifecycle events (`node:sqlite`)
- Generating sequential invoice/receipt numbers (`INV-YYYY-NNNNN`, `RCP-YYYY-NNNNN`)
- Serving printable Coterie HTML receipts & downloadable **PDF receipts** (`pdfkit`) protected by HMAC capability tokens
- Exporting formula-safe CSV ledgers & full JSON backups
- Receiving signed HMAC-SHA256 webhooks from `usdt-payment-verifier` (and optional forwarded events)

## Run locally
```powershell
npm.cmd install
npm.cmd start
```
Dashboard: `http://127.0.0.1:5000/admin` (keyless on loopback; protected by `HttpOnly` session cookie using `DATA_ADMIN_API_KEY` on remote hosts).

## Endpoints
- `GET /health` — Public health check
- `POST /webhooks/usdt-pay` — Signed HMAC-SHA256 webhook receiver
- `POST /webhooks/events` — Optional signed event feed receiver
- `GET /receipts/:receiptNo?token=...` — Public buyer printable HTML receipt (capability token required)
- `GET /receipts/:receiptNo/pdf?token=...` — Public buyer PDF receipt download (capability token required)
- `GET /admin` — Coterie Dashboard (business profile, manual receipts, ledger, audit log, CSV/JSON exports)
- `/admin/api/*` — Local/session-cookie/API-key protected dashboard API
- `/api/v1/*` — Strictly `DATA_ADMIN_API_KEY` protected external REST API
