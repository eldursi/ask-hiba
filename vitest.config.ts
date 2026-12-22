// Unit tests sit next to their code in src/, contracts/, infra/ and ingestion/; opt-in live suites are in ingestion/tests/live/;
// repo and architecture tests live in tests/.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'src/**/*.test.ts',
      'contracts/**/*.test.ts',
      'ingestion/**/*.test.ts',
      'infra/**/*.test.ts',
      'tests/**/*.test.ts',
      'eval/**/*.test.ts',
    ],
    // Synth-backed tests build a CDK stack each and can pass 5 s under load; 20 s still shows a hang.
    testTimeout: 20_000,
    // Off by default; `pnpm run test:coverage:ingestion` turns it on for the ingestion code only.
    coverage: {
      provider: 'v8',
      include: ['ingestion/core/**', 'ingestion/sources/**', 'ingestion/aws/**', 'ingestion/handlers/**'],
      reporter: ['text'],
    },
  },
});
