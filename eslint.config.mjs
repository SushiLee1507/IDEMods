// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: [
            '**/node_modules/**',
            '**/lib/**',
            '**/src-gen/**',
            '**/gen-esbuild.*.mjs',
            'applications/*/esbuild.mjs',
            '.browser_modules/**',
            'plugins/**',
            '**/dist/**'
        ]
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['**/*.ts', '**/*.tsx'],
        rules: {
            '@typescript-eslint/no-explicit-any': 'warn',
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }]
        }
    },
    {
        files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
        languageOptions: {
            globals: {
                require: 'readonly', module: 'writable', __dirname: 'readonly', process: 'readonly', console: 'readonly',
                Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly'
            }
        },
        rules: {
            '@typescript-eslint/no-require-imports': 'off'
        }
    }
);
