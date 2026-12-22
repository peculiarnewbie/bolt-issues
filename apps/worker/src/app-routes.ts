import type { ModuleContext } from "@kuau/api";
import { appRoutes as routes } from "@kuau/apps";
import { codeStore } from "./app-code";
import type { Env } from "./env";

/** The apps module's routes, given the repositories apps live in. */
export const appRoutes = (context: ModuleContext<Env>) =>
	routes({ ...context, code: () => codeStore(context.services().env) });
