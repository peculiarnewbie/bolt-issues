import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	permissionsFor,
	type Authenticate,
	type Permission,
	type PermissionTable,
	type Refusal,
	type Role,
} from "@bolt-issues/api";
import { authenticate, fromAnotherSite } from "./authenticate";
import { signInMethods, type AuthConfig } from "./config";
import { eq } from "drizzle-orm";
import { users } from "@bolt-issues/core";
import { admitIdentity, subjectOf } from "./identity";
import type { PeopleConfig } from "./people";
import { safeReturn } from "./routes";

/** Still welcome, with their role if it's decided elsewhere; or refused. */
export type Recheck = { role?: Role } | Refusal;

/**
 * How a deployment finds out who is calling. The Worker picks one in
 * `apps/worker/src/sign-in.ts`. Roles, permissions and attribution work the
 * same whichever it is.
 */
export type SignInAdapter = {
	/** What `/api/v1/meta` lists, so the sign-in page knows what to show. */
	methods: readonly string[];
	/** The host's name, for "Continue with ACME". */
	name?: string;
	/** Answers a request before any route sees it, or lets it through. */
	gate?(
		request: Request,
		/** Checks one of our tokens, if the request carries one. */
		token?: () => ReturnType<Authenticate>,
	): Promise<Response | undefined>;
	authenticate: Authenticate;
	/** Who manages people: this deployment, or the host. */
	people: PeopleConfig;
	/**
	 * Asks whether the person behind a token may still come in, and for
	 * their role if it's decided elsewhere. Called every few minutes while
	 * a token is in use. Their account here is checked on every call.
	 */
	recheck?(person: { userId: string; email: string }): Promise<Recheck>;
	/** Why nobody can use tokens here, when they can't. */
	noTokens?: string;
};

/**
 * This deployment's own sign-in: GitHub, Google, email codes. The config is
 * read when it's needed, so a missing AUTH_SECRET stops signing in and
 * nothing else.
 */
export const builtInSignIn = (
	db: DrizzleD1Database,
	config: () => AuthConfig,
): SignInAdapter => ({
	get methods() {
		return signInMethods(config());
	},
	authenticate: async (request) => authenticate(db, config(), request),
	get people() {
		return config();
	},
});

/** Who a host says is calling. */
export type HostCaller = {
	/** The host's permanent id for the account. Never an email address. */
	subject: string;
	/** An address the host has verified. */
	email: string;
	name?: string;
	avatarUrl?: string | null;
	/** Required when the host manages roles; ignored when it doesn't. */
	role?: Role;
	/**
	 * What carried the call. Give an agent its own `token` credential even
	 * when it acts for a person: leases, attribution and reviews tell
	 * credentials apart. Defaults to one browser session per person.
	 */
	credential?: { kind: "session" | "token"; id: string };
	/** What a token may do, at most. Omit it for all its role allows. */
	scopes?: readonly Permission[];
	/** The client, recorded with writes. Defaults to `web`. */
	via?: string;
};

/** A host application's sign-in, used in place of our own. */
export type HostSignIn = {
	/** Shown to people, such as "Continue with ACME". */
	name: string;
	/**
	 * A permanent id for the host's accounts, such as its sign-in URL. With
	 * `subject` it makes the person's id here, so changing it makes everyone
	 * a new person.
	 */
	issuer: string;
	/** `host`: every caller comes with a role. `local`: admins set them here. */
	roles: "host" | "local";
	/** With `local` roles, the address that is always an admin. */
	ownerEmail?: string | null;
	/**
	 * Checks the request's cookie or header with the host. Return null when
	 * it carries nothing valid, including for accounts that are turned off.
	 */
	identify(request: Request): Promise<HostCaller | null>;
	/**
	 * The account behind a `subject` right now, or null once it's turned
	 * off. A token has no cookie for `identify` to check, so without this
	 * nobody can make one: it would outlive the account.
	 */
	lookUp?(subject: string): Promise<{ role?: Role } | null>;
	/** The host's sign-in page, told the address here to come back to. */
	signInUrl(returnTo: string): string;
	/** Where signing out goes. Without it, only this browser's copy is cleared. */
	signOutUrl?: string;
};

const NO_STORE = { "cache-control": "no-store" };
const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{
			status,
			headers: {
				...NO_STORE,
				"content-type": "application/problem+json",
			},
		},
	);
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const noRole = (host: HostSignIn): Refusal => ({
	refused: `${host.name} gave this account no role here. Ask an admin there.`,
});

export function hostSignIn(
	context: {
		db: DrizzleD1Database;
		permissions: PermissionTable;
		now?: () => Date;
	},
	host: HostSignIn,
): SignInAdapter {
	const now = context.now ?? (() => new Date());
	const ownerEmail = host.ownerEmail?.trim().toLowerCase() || null;
	return {
		methods: ["host"],
		name: host.name,
		people: {
			now,
			ownerEmail: host.roles === "local" ? ownerEmail : null,
			managedBy: { name: host.name, roles: host.roles === "host" },
		},
		...(host.lookUp
			? {
					recheck: async ({ userId, email }) => {
						const subject = await subjectOf(
							context.db,
							host.issuer,
							userId,
						);
						const account =
							subject !== null && (await host.lookUp!(subject));
						if (!account)
							return {
								refused: `The ${host.name} account for ${email} is turned off or unknown. Ask an admin there.`,
							};
						if (host.roles === "local") return {};
						if (!account.role) return noRole(host);
						await context.db
							.update(users)
							.set({ role: account.role })
							.where(eq(users.id, userId));
						return { role: account.role };
					},
				}
			: {
					noTokens: `Tokens are off here, because ${host.name} can't be asked whether their owner still has an account. The operator can add lookUp to the sign-in adapter.`,
				}),
		// The built-in sign-in routes must not make sessions here, so every
		// path under /api/auth is answered before they see it.
		async gate(request) {
			const url = new URL(request.url);
			if (!url.pathname.startsWith("/api/auth/")) return;
			if (
				url.pathname === "/api/auth/host/start" &&
				request.method === "GET"
			) {
				const back = safeReturn(url.searchParams.get("return"));
				return new Response(null, {
					status: 302,
					headers: {
						...NO_STORE,
						location: host.signInUrl(url.origin + back),
					},
				});
			}
			if (
				url.pathname === "/api/auth/sign-out" &&
				request.method === "POST"
			) {
				if (fromAnotherSite(request))
					return problem(403, "Sign out from this site's own pages.");
				return Response.json(
					{
						ok: true,
						...(host.signOutUrl && { url: host.signOutUrl }),
					},
					{ headers: NO_STORE },
				);
			}
			return problem(
				404,
				`This installation signs in with ${host.name}.`,
			);
		},
		async authenticate(request) {
			// A host's cookie may be sent from its other subdomains, and its
			// SameSite setting isn't ours to rely on.
			const socket =
				request.headers.get("upgrade")?.toLowerCase() === "websocket";
			if (
				(!SAFE.has(request.method) || socket) &&
				fromAnotherSite(request)
			)
				return null;
			const caller = await host.identify(request);
			if (!caller) return null;
			if (host.roles === "host" && !caller.role) return noRole(host);
			const who = await admitIdentity(
				context.db,
				{
					issuer: host.issuer,
					kind: "person",
					subject: caller.subject,
					email: caller.email,
					name: caller.name,
					avatarUrl: caller.avatarUrl,
					role: host.roles === "host" ? caller.role : undefined,
				},
				{ now, ownerEmail },
			);
			if ("refused" in who) return who;
			const credential = caller.credential ?? {
				kind: "session" as const,
				id: who.userId,
			};
			// Some permissions are never a token's to hold, scopes or not.
			const scopes =
				credential.kind === "token"
					? (caller.scopes ??
						(Object.keys(context.permissions) as Permission[]))
					: undefined;
			return {
				actor: {
					...who,
					via: caller.via ?? "web",
					credential,
					permissions: permissionsFor(
						context.permissions,
						who.role,
						scopes,
					),
				},
			};
		},
	};
}
