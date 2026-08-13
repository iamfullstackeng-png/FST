import { fileURLToPath, URL } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/**
 * TWO LANES, BECAUSE THERE ARE TWO KINDS OF DEFECT.
 *
 * ---------------------------------------------------------------------------
 * WHY THE SECOND LANE EXISTS
 * ---------------------------------------------------------------------------
 *
 * This suite ran `environment: 'node'` and collected `.ts` only. It could
 * therefore never render a component, and a rule that is only true once React
 * has mounted something was outside what it could express.
 *
 * That is not hypothetical. 170 tests were green over a wall tablet that told
 * operators "Saved" while the server refused every row: the defect was React
 * STATE IDENTITY — six stages share one route, so moving between them
 * reconciled the screen instead of remounting it and the previous stage's lot
 * stayed in hand. No amount of node-environment testing reaches that, because
 * nothing in it ever navigates.
 *
 * So: the node lane keeps doing what it did — pure calculation, and the DB
 * parity and concurrency suites that need real Postgres. The jsdom lane is for
 * assertions about what an operator actually sees. Splitting them rather than
 * making everything jsdom keeps the fast suite fast and keeps a DOM out of
 * tests that have no business having one.
 *
 * The convention is the file extension, which is also the honest signal:
 *
 *   *.test.ts    node   — calculation, SQL, anything headless
 *   *.test.tsx   jsdom  — anything that renders
 */

const alias = {
  '@': fileURLToPath(new URL('./src', import.meta.url)),
}

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.{test,spec}.ts'],
          // The parity suite opens a real connection to local Postgres. Running
          // the files in one process keeps the pool count to one rather than one
          // per worker, and these tests are fast enough that parallelism buys
          // nothing.
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
      {
        // The React plugin is what gives .tsx the automatic JSX runtime here.
        // vite.config.ts has it for the app build; this config is separate and
        // does not inherit it.
        plugins: [react()],
        resolve: { alias },
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/**/*.{test,spec}.tsx'],
          setupFiles: ['./src/test/setup-dom.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
})
