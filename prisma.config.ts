import { defineConfig } from "prisma/config";

// Prisma 7 does not load .env on its own; Node's built-in loader avoids a dotenv dependency.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment (CI, production).
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env["DATABASE_URL"] ?? "" },
});
