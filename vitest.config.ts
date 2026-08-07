import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    // The parity suite opens a real connection to local Postgres. Running the
    // files in one process keeps the pool count to one rather than one per
    // worker, and these tests are fast enough that parallelism buys nothing.
    fileParallelism: false,
    testTimeout: 30_000,
  },
})
