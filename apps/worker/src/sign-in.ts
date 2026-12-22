import type { Authenticate, Services } from "@bolt-issues/api";
import { builtInSignIn, type SignInAdapter } from "@bolt-issues/auth";
import { accessSignIn } from "./access";
import { authConfig } from "./auth-config";
import type { Env } from "./env";

/**
 * How this deployment signs people in. To use your own application's
 * accounts, return `hostSignIn(...)` here (docs/sign-in.md). Everything else
 * in the Worker goes through this, so it's the only file to change.
 */
export function signIn(services: Services<Env>): SignInAdapter {
	const { ACCESS_POLICY } = services.env;
	if (ACCESS_POLICY !== undefined)
		return accessSignIn(services, ACCESS_POLICY);
	return builtInSignIn(services.db, () => authConfig(services));
}

/** Called before discovery, API and socket routes. A response ends the request. */
export async function checkSignIn(
	services: Services<Env>,
	request: Request,
): Promise<Response | undefined> {
	return signIn(services).gate?.(request);
}

/** The caller of a request, for the routes and the sockets outside them. */
export const authenticate = (
	services: Services<Env>,
	request: Request,
): ReturnType<Authenticate> => signIn(services).authenticate(request);
