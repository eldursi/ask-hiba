// Flat ESLint config with 1 rule: no AWS import in src/core, src/modules and ingestion/core (rule 3,
// ADR-0025). The architecture test tests/architecture/no-aws-in-core.architecture.test.ts is the
// authoritative guard.
import tseslint from 'typescript-eslint';

const AWS_IMPORT_PATTERNS = ['@aws-sdk/*', 'aws-cdk-lib', 'aws-cdk-lib/*', '@aws-cdk/*', 'aws-cdk'];

export default [
  // `frontend/**` has its own workspace and lint (frontend/eslint.config.mjs). `.claude/**` holds agent
  // worktrees inside the repo; `frontend/**` is root-anchored and would not skip their frontend/.
  { ignores: ['cdk.out/**', 'node_modules/**', 'dist/**', 'site/**', '.venv/**', '.venv-docs/**', 'frontend/**', '.claude/**'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
  },
  {
    // No AWS SDK or CDK import in core or modules: AWS only in implementations (ingestion: ingestion/aws).
    // The tests next to that code may import the SDK (its error classes and types).
    files: ['src/core/**/*.ts', 'src/modules/**/*.ts', 'ingestion/core/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: AWS_IMPORT_PATTERNS }],
    },
  },
];
