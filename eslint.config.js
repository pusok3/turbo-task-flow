const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'node_modules/*', '.expo/*', '.toolchain/*'],
    rules: {
      'import/no-named-as-default': 'off',
      'react-hooks/set-state-in-effect': 'off',
    },
  },
]);
