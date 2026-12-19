// Aturan lint buat cek sebelum commit (lihat AGENTS.md bagian 6):
//   npx -y eslint@9 -c eslint.config.cjs bot.js
// no-undef = error (fungsi/variabel yang gak kedefinisi bikin bot error pas dipakai).
module.exports = [{
    files: ['**/*.js'],
    languageOptions: {
        ecmaVersion: 2024,
        sourceType: 'commonjs',
        globals: {
            require: 'readonly', module: 'writable', process: 'readonly', console: 'readonly',
            Buffer: 'readonly', __dirname: 'readonly', __filename: 'readonly', global: 'writable',
            setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
            setImmediate: 'readonly', queueMicrotask: 'readonly', structuredClone: 'readonly', performance: 'readonly',
            URL: 'readonly', URLSearchParams: 'readonly', TextDecoder: 'readonly', TextEncoder: 'readonly',
            AbortController: 'readonly', AbortSignal: 'readonly', fetch: 'readonly',
        },
    },
    rules: {
        'no-undef': 'error',
        'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
    },
}];
