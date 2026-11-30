// ESLint flat config for the whole ensemble-plugins monorepo.
//
// This is deliberately syntactic-only (no type-checked `strictTypeChecked`
// rules): the repo has dozens of packages each with their own tsconfig.json,
// and wiring project-aware linting across all of them is a separate effort.
// reviewdog runs this in `filter_mode: added`, so only lines touched by a PR
// are ever reported -- pre-existing violations across 100+ TS files and the
// many example/template files under packages/*/skills are never flagged.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const nodeGlobals = {
  process: 'readonly',
  require: 'readonly',
  module: 'writable',
  exports: 'writable',
  __dirname: 'readonly',
  __filename: 'readonly',
  console: 'readonly',
  Buffer: 'readonly',
  global: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  fetch: 'readonly',
  TextEncoder: 'readonly',
  TextDecoder: 'readonly',
};

const jestGlobals = {
  describe: 'readonly',
  it: 'readonly',
  test: 'readonly',
  expect: 'readonly',
  jest: 'readonly',
  beforeEach: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  afterAll: 'readonly',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/lib/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '.beads/**',
      '.wiki-staging/**',
      '.refinement-review/**',
      '.session-backup/**',
      'marketplace.json',
      '**/*.min.js',
      '**/*.d.ts',
      '**/fixtures/**',
      '**/__snapshots__/**',
      // Playwright skill templates/examples are copy-paste scaffolds for
      // downstream repos (placeholder imports and fixtures), not repo code.
      'packages/e2e-testing/skills/writing-playwright-tests/templates/**',
      'packages/e2e-testing/skills/writing-playwright-tests/examples/**',
      // Generated runtime outputs (npm run generate:pi / generate:codex /
      // generate:opencode). The Generated Drift workflow regenerates all of
      // these (including pi/vendor, a byte copy of packages/*/lib, and
      // pi/skills) and fails on any diff, so a hand edit or stale copy cannot
      // land; lint the upstream sources instead.
      'packages/pi/skills/**',
      'packages/pi/vendor/**',
      'packages/pi/prompts/**',
      'packages/pi/agents/**',
      'packages/pi/commands/**',
      // Generated Copilot output (npm run generate:copilot): skills and their
      // scripts are byte copies of packages/*/skills, checked by
      // generate:copilot --check in generate:validate; lint the sources.
      'packages/copilot/.github/skills/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [...tseslint.configs.recommended],
  },
  {
    languageOptions: {
      globals: { ...nodeGlobals, ...jestGlobals },
    },
    rules: {
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
  {
    // Generator/scaffold scripts intentionally leave unused destructured
    // args in template literals and handler signatures. Base `no-unused-vars`
    // is disabled here so it doesn't double-report alongside the TS rule.
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.jsx'],
    rules: {
      'no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Committed bun bundle of packages/lifecycle-claude/src (scripts/build.mjs).
    // It is NOT rebuilt in CI, so it stays linted (syntax, other rules) rather
    // than ignored; only the rules that fire on bundler output are disabled.
    files: ['packages/lifecycle-claude/bundle/**'],
    rules: {
      'no-cond-assign': 'off',
      'no-control-regex': 'off',
      'no-useless-escape': 'off',
      'no-useless-assignment': 'off',
      'no-undef': 'off',
    },
  },
);
