import type { Permission, Role } from "./permissions";

/** Who is making a call, and what they may do. */
export type Actor = {
	/** The person the call acts for. An agent acts for whoever connected it. */
	userId: string;
	role: Role;
	/** The role's permissions, narrowed by the token's scopes. */
	permissions: ReadonlySet<Permission>;
	/**
	 * The client the call came through, recorded with every write: `web`,
	 * `token`, or an OAuth client's name such as `Executor`.
	 */
	via: string;
	/** The session or token, for the audit trail and for revoking it. */
	credential: { kind: "session" | "token"; id: string };
	/** The token's name, recorded with its writes. A lease's label wins. */
	label?: string;
};

/** A request's actor, and a refreshed session cookie to send back. */
export type Authenticated = { actor: Actor; setCookie?: string };

/** A known account this deployment won't let in, and what to do about it. */
export type Refusal = {
	actor?: undefined;
	refused: string;
	/** 401 for a dead token, 503 when it couldn't be checked, else 403. */
	status?: 401 | 403 | 503;
};

/**
 * Finds the actor for a request from its cookie or `Authorization`
 * header. Returns null when the request carries no valid credential.
 */
export type Authenticate = (
	request: Request,
) => Promise<Authenticated | Refusal | null>;
