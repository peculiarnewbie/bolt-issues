import { Elysia } from "elysia";
import { coreRoutes } from "@bolt-issues/api";
import { gitRoutes } from "@bolt-issues/git";
import { mediaRoutes } from "@bolt-issues/media";
import { application, auth } from "./application";
import { services } from "./services";

// Every tool's routes, for the web app's types and the tests. A deployment
// gets only the tools it selects, from the routes scripts/build.mjs writes.

export { auth };
export const app = application(
	new Elysia()
		.use(coreRoutes({ auth, services }))
		.use(gitRoutes({ auth, services }))
		.use(mediaRoutes({ auth, services })),
	["issues", "git", "media"],
);
export type App = typeof app;
