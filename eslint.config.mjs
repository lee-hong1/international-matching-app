import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // 기존 코드에 any가 많아 빌드를 막지 않도록 경고로만 표시
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
];

export default eslintConfig;
