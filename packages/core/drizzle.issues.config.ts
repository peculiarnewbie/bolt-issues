import { defineConfig } from "drizzle-kit";

// Separate history for hosts installing just Issues on a fresh binding.
// The existing Worker's combined migration history stays intact.
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/issues-sql.ts",
	out: "./drizzle-issues",
});
