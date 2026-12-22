import type { Authenticate, Services } from "@bolt-issues/api";
import {
	authenticateToken,
	builtInSignIn,
	tokenOf,
	type SignInAdapter,
	type TokenContext,
} from "@bolt-issues/auth";
import { accessSignIn } from "./access";
import { authConfig } from "./auth-config";
import type { Env } from "./env";
import { permissionTable } from "./grants";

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
	const adapter = signIn(services);
	return adapter.gate?.(request, () =>
		tokenCaller(services, adapter, request),
	);
}

/** What tokens need to know about this deployment. */
export const tokenContext = (
	services: Services<Env>,
	{ recheck, noTokens }: SignInAdapter = signIn(services),
): TokenContext => ({
	permissions: permissionTable(services.env),
	...(recheck && { recheck }),
	...(noTokens !== undefined && { noTokens }),
});

const callers = new WeakMap<Request, ReturnType<Authenticate>>();

/** Our own tokens work the same in front of every adapter. */
function tokenCaller(
	services: Services<Env>,
	adapter: SignInAdapter,
	request: Request,
): ReturnType<Authenticate> {
	const token = tokenOf(request);
	if (token === null) return Promise.resolve(null);
	let caller = callers.get(request);
	if (!caller) {
		caller = authenticateToken(
			services.db,
			tokenContext(services, adapter),
			token,
		);
		callers.set(request, caller);
	}
	return caller;
}

/** The caller of a request, for the routes and the sockets outside them. */
export async function authenticate(
	services: Services<Env>,
	request: Request,
): ReturnType<Authenticate> {
	const adapter = signIn(services);
	// A dead token is refused here, never swapped for the browser's session.
	return (
		(await tokenCaller(services, adapter, request)) ??
		adapter.authenticate(request)
	);
}
