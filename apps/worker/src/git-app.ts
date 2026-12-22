import { gitRoutes } from "@bolt-issues/git";
import { application, auth } from "./application";
import { services } from "./services";

export { auth };
export const app = application(gitRoutes({ auth, services }), {
	issues: false,
	git: true,
});
export type GitApp = typeof app;
