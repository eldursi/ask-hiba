import { defineConfig } from 'vitest/config';

// esbuild's automatic JSX transform removes the need for @vitejs/plugin-react.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
  },
});
