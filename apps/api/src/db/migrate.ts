import { resolve } from 'node:path';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { createDb } from './client';

async function main() {
  const { db, pool } = createDb();
  try {
    // Resolve absolute path so it works regardless of whether cwd is monorepo root or apps/api
    const migrationsFolder = resolve(__dirname, '../../drizzle');
    await migrate(db, { migrationsFolder });
    console.log('Migrations applied.');
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
