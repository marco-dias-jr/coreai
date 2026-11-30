import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { globals: false, include: ['src/**/*.spec.ts'] }, plugins: [swc.vite()] });
