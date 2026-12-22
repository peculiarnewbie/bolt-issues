import { Elysia } from "elysia";
import { coreRoutes } from "@bolt-issues/api";
import { gitRoutes } from "@bolt-issues/git";
import { application, auth } from "./application";
import { services } from "./services";

export { auth };
export const app = application(
	new Elysia()
		.use(coreRoutes({ auth, services }))
		.use(gitRoutes({ auth, services })),
	{ issues: true, git: true },
);
export type FullApp = typeof app;
