import { defineConfig } from "drizzle-kit";
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/receipts-sql.ts",
	out: "./drizzle-receipts",
});
