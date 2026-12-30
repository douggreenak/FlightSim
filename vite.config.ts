import { defineConfig } from 'vitest/config';

// Relative base so the built files work from any folder on any static web host.
// The tests fly whole flights, which takes longer than the usual 5 seconds on a busy machine.
export default defineConfig({ base: './', test: { testTimeout: 60000, maxWorkers: 4 } });
