import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  { ignores: ["node_modules", "build", "logs", "coverage", ".nyc_output"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  { rules: { "no-console": "error", "no-shadow": "error", eqeqeq: ["error", "smart"] } },
  {
    files: ["test/**/*.ts", "src/test/**/*.ts", "**/*.test.ts", "**/*.itest.ts"],
    rules: { "no-console": "off", "@typescript-eslint/no-explicit-any": "off" }
  }
);