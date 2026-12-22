// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      "dist/**",
      "credentials/**",
      "dist-android-check/**",
      "builds/**",
      "android/**",
    ],
  },
  {
    files: ["src/db/upgrade.test.ts"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "import/first": "off",
    },
  },
  {
    // Jest factories must resolve Node helpers after module mocks are hoisted.
    files: [
      "src/features/banking/*.test.ts",
      "src/db/test-database.ts",
      "src/features/banking/forge.d.ts",
      "src/features/banking/register-widget.ts",
    ],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
]);
