export default [
  { ignores: ["**/dist/**", "**/release/**", "**/output/**", "**/coverage/**"] },
  {
    files: ["**/*.{js,mjs,jsx}"],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "no-unsafe-finally": "error",
      "valid-typeof": "error",
    },
  },
];
