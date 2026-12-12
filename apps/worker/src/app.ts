import { coreRoutes } from "@bolt-issues/api";
import { application, auth } from "./application";
import { services } from "./services";

export { auth };
export const app = application(coreRoutes({ auth, services }), true);
export type App = typeof app;
