import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Formatting is Prettier's job (npm run format); ESLint only looks for mistakes.
export default defineConfig(
    globalIgnores(['dist/', 'releases/', 'public/']),
    js.configs.recommended,
    tseslint.configs.recommended,
    {
        rules: {
            // A leading underscore marks a value that is left out on purpose, as in tsconfig's noUnused*.
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
            ],
        },
    },
    {
        files: ['scripts/**', '*.config.{js,ts}'],
        languageOptions: { globals: globals.node },
    },
);
