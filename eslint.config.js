import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default defineConfig(
  {
    ignores: [
      'dist',
      'dist-bench',
      'plugins/figma/dist',
      'node_modules',
      'playwright-report',
      'test-results',
      'src-tauri/target',
    ],
  },
  {
    extends: [js.configs.recommended, tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // eslint-plugin-react-hooks 7 folds the React Compiler rules into
      // `recommended`. The app does not use the compiler and predates these
      // rules (57 findings at upgrade time), so they are deferred rather than
      // fixed inside a dependency bump. Classic hooks rules stay enforced.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // Honour the `_`-prefix convention for intentionally unused args/vars.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    // Illustrator runs ECMAScript 3, and gets chained conditions wrong.
    extends: [js.configs.recommended],
    files: ['plugins/illustrator/**/*.jsx'],
    languageOptions: {
      ecmaVersion: 3,
      sourceType: 'script',
      parserOptions: { ecmaFeatures: { jsx: false } },
      globals: Object.fromEntries(
        [
          'app',
          'alert',
          'confirm',
          'calqoTest',
          'File',
          'Folder',
          'Window',
          'RGBColor',
          'GradientColor',
          'ImageCaptureOptions',
          'BlendModes',
          'ColorConvertPurpose',
          'CoordinateSystem',
          'DocumentColorSpace',
          'ElementPlacement',
          'FirstBaselineType',
          'FontCapsOption',
          'GradientType',
          'ImageColorSpace',
          'Justification',
          'PointType',
          'SaveOptions',
          'StrokeCap',
          'StrokeJoin',
          'TextOrientation',
          'TextType',
          'Transformation',
        ].map((name) => [name, 'readonly']),
      ),
    },
    rules: {
      'comma-dangle': ['error', 'never'],
      'no-control-regex': 'off',
      'no-nested-ternary': 'error',
      'no-empty': 'off',
      // A catch has to name its error.
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
    },
  },
  prettier,
);
