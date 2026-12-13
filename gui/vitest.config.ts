import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: { include: ['packages/**/*.test.ts', 'apps/web/**/*.test.tsx', 'apps/web/**/*.test.ts'] },
})
