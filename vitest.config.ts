import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // UI and integration tests have their own runners.
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
  },
});
