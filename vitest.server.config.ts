import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'server/**/*.test.{js,ts}',
      'src/modules/**/__tests__/server*.test.ts',
      'src/modules/**/__tests__/*server*.test.ts',
    ],
    environment: 'node',
    pool: 'forks',
    globals: true,
    setupFiles: ['./server/testUtils/setupServerTests.js'],
  },
});
