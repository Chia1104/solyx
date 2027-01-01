import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/external-schema.ts",
  out: "./migrations/external",
});
