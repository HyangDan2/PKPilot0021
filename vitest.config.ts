import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { host: '127.0.0.1', port: 5177 },
  test: {
    environment: 'happy-dom',
    include: ['tests/unit/**/*.test.ts'],
    reporters: ['default'],
  },
});
