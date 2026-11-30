import { config } from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

config({ path: resolve(__dirname, '../../.env') }); // monorepo root
config({ path: resolve(__dirname, '.env') });       // apps/api local override

export default defineConfig({
  dialect: 'postgresql',
  schema: resolve(__dirname, './src/db/schema.ts'),
  out: resolve(__dirname, './drizzle'),
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
