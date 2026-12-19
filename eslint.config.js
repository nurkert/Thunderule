import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-test/**',
      'dist-dev/**',
      'web-ext-artifacts/**',
      'node_modules/**',
      'test/ui/failures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'test/**/*.ts', 'dev/**/*.ts'],
    languageOptions: { globals: globals.browser },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // The integration self-test reports through the console on purpose.
    files: ['test/integration/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['scripts/**/*.mjs', 'test/ui/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // The privileged experiment script runs in Thunderbird's own scope: a
    // classic script with Mozilla's globals, loaded by name.
    files: ['src/experiment/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ExtensionCommon: 'readonly',
        Services: 'readonly',
        Cc: 'readonly',
        Ci: 'readonly',
        Cu: 'readonly',
        Components: 'readonly',
        ChromeUtils: 'readonly',
        IOUtils: 'readonly',
        PathUtils: 'readonly',
        console: 'readonly',
        Intl: 'readonly',
      },
    },
    rules: {
      'no-var': 'off',
      'no-unused-vars': ['error', { varsIgnorePattern: '^thunderule$', caughtErrors: 'none' }],
      '@typescript-eslint/no-unused-vars': 'off',
    },
  }
);
