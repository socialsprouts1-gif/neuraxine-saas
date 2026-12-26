import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Gradle's own output and caches for the Android app.
    "android/**/build/**",
    "android/.gradle/**",
  ]),
  {
    // The film's build scripts. They run in plain Node, from the command
    // line, never in the browser and never in the bundle — so CommonJS is
    // what they are and `require` is how they say it. The rest of the
    // config is about app code and applies to them unchanged.
    files: ["tools/**/*.cjs", "android/tools/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    rules: {
      // A leading underscore is how this codebase already says "required by
      // the signature, deliberately unused" — a server action has to accept
      // FormData whether or not it reads any, and a callback has to accept
      // the arguments it is handed. Flagging those trained everybody to
      // ignore the warning, which is worse than not having it.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
]);

export default eslintConfig;
