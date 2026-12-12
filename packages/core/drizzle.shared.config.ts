import { defineConfig } from "drizzle-kit";
export default defineConfig({
	dialect: "sqlite",
	schema: ["./src/people-sql.ts", "./src/events-sql.ts"],
	out: "./drizzle-shared",
});
