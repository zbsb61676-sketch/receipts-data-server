import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { createRepositories } from './db/repositories.js';

const config = loadConfig();

if (!config.adminApiKey || config.adminApiKey.startsWith('change-me')) {
  console.warn('[security] WARNING: Set a strong DATA_ADMIN_API_KEY in .env (run `npm run keygen`).');
}
if (!config.receiptLinkSecret || config.receiptLinkSecret.startsWith('change-me')) {
  console.warn('[security] WARNING: Set a strong RECEIPT_LINK_SECRET in .env (run `npm run keygen`).');
}

const db = await openDatabase(config);
const repos = createRepositories(db);
const app = createApp({ config, repos });

const server = app.listen(config.port, config.host, () => {
  console.log(`[receipts-data-server] listening on http://${config.host}:${config.port}`);
  if (db.dialect === 'pg') {
    console.log(`[db] PostgreSQL connected (schema: ${db.schema})`);
  } else {
    console.log(`[db] SQLite database: ${config.databasePath}`);
  }
});

function shutdown(sig) {
  console.log(`[receipts-data-server] ${sig} received, shutting down...`);
  server.close(async () => {
    try {
      await db.close();
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
