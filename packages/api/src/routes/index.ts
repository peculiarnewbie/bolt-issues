import { Elysia } from "elysia";
import type { ModuleContext } from "../module";
import { commentRoutes } from "./comments";
import { criterionRoutes } from "./criteria";
import { issueRoutes } from "./issues";
import { labelRoutes } from "./labels";
import { leaseRoutes } from "./leases";
import { linkRoutes } from "./links";
import { stateRoutes } from "./states";
import { syncRoutes } from "./sync";
import { teamRoutes } from "./teams";
import { viewRoutes } from "./views";

/** The core's routes, mounted under /api/v1 by the Worker. */
export const coreRoutes = <Env>(context: ModuleContext<Env>) =>
	new Elysia()
		.use(syncRoutes(context))
		.use(teamRoutes(context))
		.use(issueRoutes(context))
		.use(leaseRoutes(context))
		.use(commentRoutes(context))
		.use(criterionRoutes(context))
		.use(linkRoutes(context))
		.use(labelRoutes(context))
		.use(stateRoutes(context))
		.use(viewRoutes(context));
