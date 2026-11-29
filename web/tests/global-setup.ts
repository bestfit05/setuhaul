import { execSync } from "node:child_process";

export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/setuhaul_test";
  if (!/setuhaul_test|_test\b/.test(url))
    throw new Error("Refusing to run destructive tests against a non-test database");
  const env = {
    ...process.env,
    DATABASE_URL: url,
    SETUHAUL_ENV: "test",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0000",
  };
  execSync("npx tsx scripts/migrate.ts", { env, stdio: "inherit" });
}
