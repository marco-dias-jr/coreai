import { config } from 'dotenv';
import { resolve } from 'node:path';

// Load .env deterministically based on file location (__dirname),
// making it completely invariant to whether the command is run from root or apps/api.
config({ path: resolve(__dirname, '../../../../.env') }); // monorepo root
config({ path: resolve(__dirname, '../../.env') });       // apps/api local override
