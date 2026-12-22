import type { CodeStore } from "@kuau/core";
import { gitServiceFor } from "@kuau/git";
import type { Env } from "./env";
import { drizzle } from "drizzle-orm/d1";

/** Apps live in the repositories the Git module hosts. */
export const codeStore = (env: Env): CodeStore =>
	gitServiceFor(() => ({ env, db: drizzle(env.DB) })).codeStore();
