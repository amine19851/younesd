import security from 'eslint-plugin-security';
import noUnsanitized from 'eslint-plugin-no-unsanitized';
import tseslint from 'typescript-eslint';

export default [
  security.configs.recommended,
  noUnsanitized.configs.recommended,
  {
    files: ['**/*.{js,ts,jsx,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
    },
    plugins: {
      security,
      'no-unsanitized': noUnsanitized,
    },
    rules: {
      'security/detect-object-injection': 'warn',
    },
  },
];
