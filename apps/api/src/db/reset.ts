import { createInterface } from 'node:readline/promises';
import { createDb } from './client';

/** Dev-only: wipes the public schema and the drizzle migration journal. Migrate + seed run afterwards (see db:reset). */
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database.');
  const { pool } = createDb();
  try {
    const host = new URL(process.env.DATABASE_URL!).host;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`This will DROP ALL DATA on ${host}. Type RESET to continue: `);
    rl.close();
    if (answer.trim() !== 'RESET') throw new Error('Aborted.');
    await pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    console.log('Database wiped.');
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); });
