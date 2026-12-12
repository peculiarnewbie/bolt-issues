import type { Permission, Role } from "@bolt-issues/api";
import { Keys } from "./crypto";

export type OAuthProviderId = "github" | "google";
export type SignInMethod = OAuthProviderId | "email" | "local";

export type OAuthClient = { clientId: string; clientSecret: string };

export type EmailMessage = { to: string; subject: string; text: string };

/** The part of `fetch` sign-in uses; tests pass a fake. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** How this deployment lets people in. Built once per isolate. */
export type AuthConfig = {
	keys: Keys;
	/**
	 * The deployment's owner. Always an admin and never turned off, so it
	 * is also how to get back in when nobody else can.
	 */
	ownerEmail: string | null;
	/** Anyone with a verified address at these domains joins as a member. */
	allowedDomains: readonly string[];
	oauth: Partial<Record<OAuthProviderId, OAuthClient>>;
	/** Sends sign-in codes. Null turns email sign-in off. */
	sendEmail: ((message: EmailMessage) => Promise<void>) | null;
	/**
	 * A form that signs in as any address, for local development. Only
	 * honoured on localhost.
	 */
	local: boolean;
	/** The public origin for OAuth redirects; else the request's own. */
	publicUrl: string | null;
	/** A role's permissions, modules' included. */
	permissions(role: Role): ReadonlySet<Permission>;
	fetch: Fetch;
	now(): Date;
};

/** The variables `configFromEnv` reads. All but AUTH_SECRET are optional. */
export type AuthEnv = {
	AUTH_SECRET?: string;
	OWNER_EMAIL?: string;
	ALLOWED_DOMAINS?: string;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	PUBLIC_URL?: string;
	LOCAL_SIGN_IN?: string;
};

/**
 * The config from the Worker's variables. A sign-in method is on when its
 * variables are set: GitHub and Google need a client id and secret, email
 * codes need `sendEmail`.
 */
export function configFromEnv(
	env: AuthEnv,
	options: Pick<AuthConfig, "permissions" | "sendEmail"> &
		Partial<Pick<AuthConfig, "fetch" | "now">>,
): AuthConfig {
	if (!env.AUTH_SECRET) {
		throw new Error(
			"Set AUTH_SECRET: a random value of at least 32 characters " +
				"(`openssl rand -base64 32`). It signs sessions and hashes codes.",
		);
	}
	const client = (id?: string, secret?: string) =>
		id && secret ? { clientId: id, clientSecret: secret } : undefined;
	const github = client(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
	const google = client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
	return {
		keys: new Keys(env.AUTH_SECRET),
		ownerEmail: env.OWNER_EMAIL ? normalEmail(env.OWNER_EMAIL) : null,
		allowedDomains: (env.ALLOWED_DOMAINS ?? "")
			.split(",")
			.map((domain) => domain.trim().toLowerCase().replace(/^@/, ""))
			.filter(Boolean),
		oauth: { ...(github && { github }), ...(google && { google }) },
		sendEmail: options.sendEmail,
		local: env.LOCAL_SIGN_IN === "true",
		publicUrl: env.PUBLIC_URL?.replace(/\/$/, "") || null,
		permissions: options.permissions,
		fetch: options.fetch ?? ((url, init) => fetch(url, init)),
		now: options.now ?? (() => new Date()),
	};
}

/** The sign-in methods that are on, for the sign-in page. */
export function signInMethods(config: AuthConfig): SignInMethod[] {
	const methods: SignInMethod[] = [];
	if (config.oauth.github) methods.push("github");
	if (config.oauth.google) methods.push("google");
	if (config.sendEmail) methods.push("email");
	if (config.local) methods.push("local");
	return methods;
}

export const normalEmail = (email: string) => email.trim().toLowerCase();

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True for requests to this machine: local sign-in's second condition. */
export const isLocalRequest = (request: Request) =>
	LOCAL_HOSTS.has(new URL(request.url).hostname);
